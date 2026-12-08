using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using static DeskHost.Native;

namespace DeskHost;

// Spike 1 host: one WebView2 per monitor, attached behind the desktop icons; Explorer-restart recovery;
// Raw Input mouse forwarding. Args:
//   --url <url>            page to show; "{m}" is replaced with the monitor index
//   --monitors all|primary|0,2
//   --seconds N            exit after N seconds (0 = run until killed)
//   --log <file>           append log lines
//   --diag                 print the desktop window layout and exit
//   --noinput              disable mouse forwarding
static class Program
{
    public static string LogFile = "";
    public static readonly Stopwatch Clock = Stopwatch.StartNew();
    public static void Log(string s)
    {
        var line = $"{DateTime.Now:HH:mm:ss.fff} +{Clock.ElapsedMilliseconds,7}ms {s}";
        Console.WriteLine(line);
        if (LogFile != "") try { File.AppendAllText(LogFile, line + Environment.NewLine); } catch { }
    }

    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        string Arg(string k, string d) { var i = Array.IndexOf(args, k); return i >= 0 && i + 1 < args.Length ? args[i + 1] : d; }
        LogFile = Arg("--log", "");
        if (args.Contains("--diag")) { Log(Desktop.Describe(Desktop.Discover())); return; }
        var controller = new Controller(Arg("--url", "about:blank"), Arg("--monitors", "all"), int.Parse(Arg("--seconds", "0")), !args.Contains("--noinput"));
        Application.Run(controller);
    }
}

/// <summary>A borderless form hosting one WebView2; gets re-parented behind the icons.</summary>
sealed class WallpaperWindow : Form
{
    public readonly int Index; public readonly Rectangle Bounds0; public readonly WebView2 View;
    public IntPtr RenderHwnd;
    public WallpaperWindow(int index, Rectangle bounds)
    {
        Index = index; Bounds0 = bounds;
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        Bounds = bounds; BackColor = Color.Black; Text = $"LAIOWallpaper spike1 #{index}";
        View = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
        Controls.Add(View);
    }
    protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE); return cp; } }
    protected override bool ShowWithoutActivation => true;

    public IntPtr FindRenderHwnd()
    {
        if (RenderHwnd != IntPtr.Zero && IsWindow(RenderHwnd)) return RenderHwnd;
        IntPtr best = IntPtr.Zero, fallback = IntPtr.Zero;
        EnumChildWindows(View.Handle, (h, _) =>
        {
            var c = Cls(h);
            if (c == "Chrome_RenderWidgetHostHWND") { best = h; return false; }
            if (c == "Chrome_WidgetWin_1" && fallback == IntPtr.Zero) fallback = h;
            return true;
        }, IntPtr.Zero);
        RenderHwnd = best != IntPtr.Zero ? best : fallback;
        return RenderHwnd;
    }
}

/// <summary>Hidden top-level window: owns the wallpapers, receives TaskbarCreated and raw input, runs the watchdog.</summary>
sealed class Controller : Form
{
    readonly string url, monitorSpec; readonly int seconds; readonly bool input;
    readonly uint taskbarCreated = RegisterWindowMessage("TaskbarCreated");
    readonly List<WallpaperWindow> walls = new();
    CoreWebView2Environment? env;
    Desktop.Layout? layout;
    uint explorerPid;
    bool rebuilding, closing;
    readonly System.Windows.Forms.Timer watchdog = new() { Interval = 500 };
    long moves, clicks, wheels, skipped;

    public Controller(string url, string monitorSpec, int seconds, bool input)
    {
        this.url = url; this.monitorSpec = monitorSpec; this.seconds = seconds; this.input = input;
        ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; Opacity = 0; Size = new Size(1, 1); StartPosition = FormStartPosition.Manual; Location = new Point(-32000, -32000);
        Text = "LAIOWallpaper spike1 controller";
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Hide();
        var udf = Path.Combine(AppContext.BaseDirectory, "udf");
        env = await CoreWebView2Environment.CreateAsync(null, udf);
        Program.Log($"WebView2 runtime {env.BrowserVersionString}");
        if (input)
        {
            var dev = new[] { new RAWINPUTDEVICE { UsagePage = 0x01, Usage = 0x02, Flags = RIDEV_INPUTSINK, Target = Handle } };
            Program.Log($"raw input registered: {RegisterRawInputDevices(dev, 1, (uint)Marshal.SizeOf<RAWINPUTDEVICE>())}");
        }
        await BuildAsync("startup");
        watchdog.Tick += (_, _) => Check();
        watchdog.Start();
        if (seconds > 0) { await Task.Delay(seconds * 1000); Program.Log($"input stats: moves={moves} clicks={clicks} wheels={wheels} skipped(not desktop)={skipped}"); Program.Log("exit (timer)"); Close(); }
    }

    List<(int idx, Screen s)> Monitors()
    {
        var all = Screen.AllScreens.Select((s, i) => (i, s)).ToList();
        if (monitorSpec == "all") return all;
        if (monitorSpec == "primary") return all.Where(x => x.s.Primary).ToList();
        var want = monitorSpec.Split(',').Select(int.Parse).ToHashSet();
        return all.Where(x => want.Contains(x.i)).ToList();
    }

    async Task BuildAsync(string reason)
    {
        if (rebuilding) return; rebuilding = true;
        var t0 = Program.Clock.ElapsedMilliseconds;
        try
        {
            foreach (var w in walls) { try { w.Dispose(); } catch { } }
            walls.Clear();
            layout = Desktop.Discover();
            explorerPid = Pid(FindWindow("Shell_TrayWnd", null));
            Program.Log($"[{reason}] {Desktop.Describe(layout).Split(Environment.NewLine)[0]} explorerPid={explorerPid}");
            var navTasks = new List<Task>();
            foreach (var (idx, s) in Monitors())
            {
                var w = new WallpaperWindow(idx, s.Bounds);
                w.Show();
                await w.View.EnsureCoreWebView2Async(env);
                var tcs = new TaskCompletionSource();
                var start = Program.Clock.ElapsedMilliseconds;
                w.View.CoreWebView2.NavigationCompleted += (_, a) => { Program.Log($"  monitor {idx} navigation completed ok={a.IsSuccess} in {Program.Clock.ElapsedMilliseconds - start} ms"); tcs.TrySetResult(); };
                w.View.CoreWebView2.Navigate(url.Replace("{m}", idx.ToString()));
                Desktop.Attach(w.Handle, layout, s.Bounds);
                GetWindowRect(w.Handle, out var r);
                Program.Log($"  monitor {idx} {s.DeviceName} bounds={s.Bounds} primary={s.Primary} -> hwnd={w.Handle} parent={GetParent(w.Handle)} rect={r}");
                walls.Add(w);
                navTasks.Add(tcs.Task);
            }
            await Task.WhenAll(navTasks);
            Program.Log($"[{reason}] all wallpapers attached and loaded in {Program.Clock.ElapsedMilliseconds - t0} ms");
            Program.Log(Desktop.Describe(layout));
        }
        catch (Exception ex) { Program.Log($"[{reason}] build failed: {ex}"); }
        finally { rebuilding = false; }
    }

    void Check()
    {
        if (closing || rebuilding || layout == null) return;
        bool progmanGone = !IsWindow(layout.Progman);
        bool orphaned = walls.Any(w => !IsWindow(w.Handle) || GetParent(w.Handle) != layout.Parent);
        if (progmanGone || orphaned)
        {
            Program.Log($"watchdog: progmanGone={progmanGone} orphaned={orphaned} -> waiting for new desktop");
            WaitForDesktopThenRebuild("watchdog");
            return;
        }
        Desktop.EnsureWorkerWAtBottom(layout);
    }

    async void WaitForDesktopThenRebuild(string reason)
    {
        if (rebuilding) return;
        rebuilding = true;
        var t0 = Program.Clock.ElapsedMilliseconds;
        // Wait until a new Progman with a DefView exists (Explorer is back).
        while (true)
        {
            var pm = FindWindow("Progman", null);
            if (pm != IntPtr.Zero && FindWindowEx(pm, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) break;
            if (pm != IntPtr.Zero && (Ex(pm) & WS_EX_NOREDIRECTIONBITMAP) == 0) { /* legacy layout: DefView lives elsewhere */ break; }
            await Task.Delay(100);
        }
        Program.Log($"[{reason}] new desktop ready after {Program.Clock.ElapsedMilliseconds - t0} ms");
        rebuilding = false;
        await BuildAsync(reason);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == (int)taskbarCreated && taskbarCreated != 0)
        {
            var pid = Pid(FindWindow("Shell_TrayWnd", null));
            Program.Log($"TaskbarCreated: explorer pid {explorerPid} -> {pid} ({(pid != explorerPid ? "Explorer restarted" : "same Explorer, e.g. DPI change")})");
            if (pid != explorerPid) WaitForDesktopThenRebuild("TaskbarCreated");
        }
        else if (m.Msg == WM_DISPLAYCHANGE) { Program.Log("WM_DISPLAYCHANGE -> rebuild"); _ = BuildAsync("displaychange"); }
        else if (m.Msg == WM_INPUT && input && layout != null) HandleRawInput(m.LParam);
        base.WndProc(ref m);
    }

    // Spike instrumentation: what did the wheel do to the page, and did the wallpaper take the foreground?
    async Task LogWheelEffectAsync(CoreWebView2 core)
    {
        await Task.Delay(400);
        var r = await core.ExecuteScriptAsync("JSON.stringify({y:scrollY,docH:document.documentElement.scrollHeight,vh:innerHeight,scrolledEls:[...document.querySelectorAll('*')].filter(e=>e.scrollTop>0).map(e=>e.tagName+'.'+e.className+':'+Math.round(e.scrollTop)).slice(0,5),scrollable:[...document.querySelectorAll('*')].filter(e=>{const s=getComputedStyle(e).overflowY;return (s=='auto'||s=='scroll')&&e.scrollHeight>e.clientHeight+1}).map(e=>{const r=e.getBoundingClientRect();return e.tagName+'.'+String(e.className).slice(0,40)+' @'+Math.round(r.left)+','+Math.round(r.top)+' '+Math.round(r.width)+'x'+Math.round(r.height)+' top='+Math.round(e.scrollTop)}).slice(0,8),hasFocus:document.hasFocus()})");
        var fg = GetForegroundWindow();
        Program.Log($"wheel effect: {r} foreground={Cls(fg)} pid={Pid(fg)} ownPid={Environment.ProcessId}");
    }

    unsafe void HandleRawInput(IntPtr hRaw)
    {
        uint size = 0; int hdr = IntPtr.Size == 8 ? 24 : 16;
        GetRawInputData(hRaw, RID_INPUT, IntPtr.Zero, ref size, (uint)hdr);
        if (size == 0 || size > 256) return;
        byte* buf = stackalloc byte[(int)size];
        if (GetRawInputData(hRaw, RID_INPUT, (IntPtr)buf, ref size, (uint)hdr) != size) return;
        if (*(uint*)buf != RIM_TYPEMOUSE) return;
        ushort flags = *(ushort*)(buf + hdr + 4); short wheelDelta = *(short*)(buf + hdr + 6);
        GetCursorPos(out var pt);
        if (!Desktop.IsDesktopAt(pt, layout!, out _)) { skipped++; return; }
        var w = walls.FirstOrDefault(x => x.Bounds0.Contains(pt.X, pt.Y));
        if (w == null) return;
        var target = w.FindRenderHwnd();
        if (target == IntPtr.Zero) return;
        var cp = pt; ScreenToClient(target, ref cp);
        var lp = MakeLParam(cp.X, cp.Y);
        int keys = 0;
        if (flags == 0) { PostMessage(target, WM_MOUSEMOVE, IntPtr.Zero, lp); moves++; return; }
        if ((flags & RI_MOUSE_LEFT_DOWN) != 0) { PostMessage(target, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lp); clicks++; }
        if ((flags & RI_MOUSE_LEFT_UP) != 0) PostMessage(target, WM_LBUTTONUP, (IntPtr)keys, lp);
        if ((flags & RI_MOUSE_RIGHT_DOWN) != 0) PostMessage(target, WM_RBUTTONDOWN, (IntPtr)MK_RBUTTON, lp);
        if ((flags & RI_MOUSE_RIGHT_UP) != 0) PostMessage(target, WM_RBUTTONUP, IntPtr.Zero, lp);
        if ((flags & RI_MOUSE_WHEEL) != 0)
        {
            // Measured: a posted WM_MOUSEWHEEL produced no page wheel events (likely cause, untested: Chromium
            // reroutes wheel messages to the window under the cursor, i.e. Explorer's icon list).
            // The DevTools protocol delivers it as trusted input, and the page scrolls natively.
            var core = w.View.CoreWebView2;
            if (core != null)
            {
                double scale = w.View.DeviceDpi / 96.0;
                var json = string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{{\"type\":\"mouseWheel\",\"x\":{cp.X / scale:0.##},\"y\":{cp.Y / scale:0.##},\"deltaX\":0,\"deltaY\":{-wheelDelta}}}");
                _ = core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", json);
                wheels++;
                _ = LogWheelEffectAsync(core);
            }
        }
    }

    // Stop the watchdog before the wallpapers are torn down, or it sees them "orphaned" and rebuilds during exit.
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true; watchdog.Stop();
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        watchdog.Stop();
        foreach (var w in walls) { try { w.Dispose(); } catch { } }
        base.OnFormClosed(e);
    }
}
