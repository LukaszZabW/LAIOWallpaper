using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// Hidden top-level window that owns the wallpapers. It receives TaskbarCreated, display changes and raw input,
/// runs the Explorer watchdog, and carries the tray icon.
/// </summary>
internal sealed class HostController : Form
{
    HostConfig config;
    readonly string configPath, dataDir;
    readonly uint taskbarCreated = RegisterWindowMessage("TaskbarCreated");
    readonly List<WallpaperWindow> walls = new();
    readonly IconHitTester icons = new();
    readonly InputForwarder input;
    readonly PauseWatcher pause;
    readonly AudioSpectrum audio = new();
    readonly System.Windows.Forms.Timer audioTimer = new() { Interval = 30 }; // rounds up to 2 system ticks (31.25 ms): ~32 Hz. 33 would round to 3 ticks, ~21 Hz.
    bool audioSilentSent;
    readonly System.Windows.Forms.Timer watchdog = new() { Interval = 500 };
    readonly System.Windows.Forms.Timer displayDebounce = new() { Interval = 750 };
    readonly NotifyIcon tray = new();
    CoreWebView2Environment? env;
    Desktop.Layout? layout;
    uint explorerPid;
    bool rebuilding, closing;

    public HostController(HostConfig config, string configPath, string dataDir)
    {
        this.config = config; this.configPath = configPath; this.dataDir = dataDir;
        ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; Opacity = 0; Size = new Size(1, 1);
        StartPosition = FormStartPosition.Manual; Location = new Point(-32000, -32000);
        Text = "LAIOWallpaper controller";
        input = new InputForwarder(() => walls, () => layout, icons);
        pause = new PauseWatcher(() => walls, () => config.PauseWhenFullscreen, UpdateInputRegistration);
        displayDebounce.Tick += (_, _) => { displayDebounce.Stop(); _ = OnDisplaysChangedAsync(); };
        audioTimer.Tick += (_, _) => PushAudio();
        BuildTray();
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Hide();
        if (Process.GetProcessesByName("wallpaper32").Length > 0)
            Log.Write("warning: Wallpaper Engine (wallpaper32.exe) is running; both will draw behind the icons. Quit it, or use monitors it leaves empty.");
        await BuildAsync("startup");
        watchdog.Tick += (_, _) => Check();
        watchdog.Start();
        pause.Start();
    }

    // ---------------------------------------------------------------- build / recovery

    async Task BuildAsync(string reason)
    {
        if (rebuilding || closing) return;
        rebuilding = true;
        var t0 = Environment.TickCount64;
        try
        {
            DisposeWalls();
            env ??= await CoreWebView2Environment.CreateAsync(null, dataDir);
            layout = Desktop.Discover();
            icons.Reset(layout.ListView);
            explorerPid = Pid(FindWindow("Shell_TrayWnd", null));
            var displays = Displays.Enumerate();
            Log.Write($"[{reason}] WebView2 {env.BrowserVersionString}; {layout.Mode}; explorer pid {explorerPid}; displays: {string.Join(" | ", displays)}");
            foreach (var (cfg, d) in Displays.Assign(config.Monitors, displays))
            {
                var w = new WallpaperWindow(cfg, d, config);
                w.BrowserProcessDied += _ => BeginInvoke(async () => { Log.Write("browser process died; new environment"); env = null; await BuildAsync("browser process died"); });
                w.Show();
                Desktop.Attach(w.Handle, layout, d.Bounds); // attach first, so the window never shows over the desktop
                walls.Add(w);
                await w.InitAsync(env);
                GetWindowRect(w.Handle, out var r);
                Log.Write($"  {d} <- {cfg.Type} {(cfg.Type == "web" ? cfg.Url : cfg.Path)}; parent={GetParent(w.Handle)} rect={r}");
            }
            Log.Write($"[{reason}] {walls.Count} wallpaper(s) attached in {Environment.TickCount64 - t0} ms");
        }
        catch (Exception ex) { Log.Write($"[{reason}] build failed: {ex}"); }
        finally { rebuilding = false; }
        UpdateInputRegistration();
        await pause.EvaluateAsync();
    }

    void DisposeWalls()
    {
        foreach (var w in walls) { try { w.Dispose(); } catch { } }
        walls.Clear();
    }

    void Check()
    {
        if (closing || rebuilding || layout == null) return;
        bool progmanGone = !IsWindow(layout.Progman);
        bool orphaned = walls.Any(w => !w.IsAlive() || !IsWindow(w.Handle) || GetParent(w.Handle) != layout.Parent);
        if (progmanGone || orphaned)
        {
            Log.Write($"watchdog: progmanGone={progmanGone} orphaned={orphaned}; waiting for the desktop");
            _ = WaitForDesktopThenRebuildAsync("watchdog");
            return;
        }
        Desktop.EnsureWorkerWAtBottom(layout);
    }

    async Task WaitForDesktopThenRebuildAsync(string reason)
    {
        if (rebuilding) return;
        rebuilding = true;
        var t0 = Environment.TickCount64;
        while (!Desktop.IsReady() && !closing) await Task.Delay(100);
        Log.Write($"[{reason}] desktop ready after {Environment.TickCount64 - t0} ms");
        rebuilding = false;
        await BuildAsync(reason);
    }

    /// <summary>Same monitors, new geometry: move the windows. Different monitors: rebuild.</summary>
    async Task OnDisplaysChangedAsync()
    {
        if (closing || rebuilding || layout == null) return;
        var assigned = Displays.Assign(config.Monitors, Displays.Enumerate());
        bool same = assigned.Count == walls.Count && assigned.All(a => walls.Any(w => w.Config == a.Config && w.Display.DevicePath == a.Display.DevicePath));
        if (!same) { await BuildAsync("monitors changed"); return; }
        foreach (var (cfg, d) in assigned)
        {
            var w = walls.First(x => x.Config == cfg);
            if (w.Display.Bounds != d.Bounds) { Log.Write($"display moved: {w.Display} -> {d}"); w.UpdateDisplay(d, layout); }
        }
    }

    /// <summary>Mouse capture and audio capture run only while some unpaused wallpaper uses them.</summary>
    void UpdateInputRegistration()
    {
        input.SetActive(Handle, walls.Any(w => w.ForwardsInput && !w.Paused));
        bool needAudio = walls.Any(w => w.NeedsAudio && !w.Paused);
        audio.SetActive(needAudio);
        if (needAudio) audioTimer.Start(); else audioTimer.Stop();
    }

    /// <summary>~30 Hz: send the spectrum to every scene that wants it (window.chrome.webview message, read by the
    /// page's WebWallGL audio source). Repeated silence is sent once, not 30 times a second.</summary>
    void PushAudio()
    {
        var (l, r) = audio.Update();
        bool silent = l.All(v => v < 0.002f) && r.All(v => v < 0.002f);
        if (silent && audioSilentSent) return;
        audioSilentSent = silent;
        var sb = new System.Text.StringBuilder("{\"t\":\"audio\",\"l\":[", 1200);
        void Append(float[] a) { for (int i = 0; i < a.Length; i++) { if (i > 0) sb.Append(','); sb.Append(a[i].ToString("0.###", System.Globalization.CultureInfo.InvariantCulture)); } }
        Append(l); sb.Append("],\"r\":["); Append(r); sb.Append("]}");
        var json = sb.ToString();
        foreach (var w in walls)
        {
            if (!w.NeedsAudio || w.Paused || !w.IsAlive() || w.View.CoreWebView2 == null) continue;
            try { w.View.CoreWebView2.PostWebMessageAsJson(json); } catch { }
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == (int)taskbarCreated && taskbarCreated != 0)
        {
            var pid = Pid(FindWindow("Shell_TrayWnd", null));
            Log.Write($"TaskbarCreated: explorer pid {explorerPid} -> {pid}");
            if (pid != explorerPid) _ = WaitForDesktopThenRebuildAsync("Explorer restarted");
            tray.Visible = false; tray.Visible = true; // re-add the tray icon to the new taskbar
        }
        else if (m.Msg is WM_DISPLAYCHANGE or WM_DPICHANGED || (m.Msg == WM_SETTINGCHANGE && m.WParam == (IntPtr)0x2F /* SPI_SETWORKAREA */))
        {
            displayDebounce.Stop(); displayDebounce.Start();
        }
        else if (m.Msg == WM_INPUT) input.OnRawInput(m.LParam);
        base.WndProc(ref m);
    }

    // ---------------------------------------------------------------- tray

    void BuildTray()
    {
        tray.Text = "LAIOWallpaper";
        tray.Icon = MakeIcon();
        var menu = new ContextMenuStrip();
        menu.Items.Add(new ToolStripMenuItem("LAIOWallpaper") { Enabled = false });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Reload wallpapers", null, (_, _) => { foreach (var w in walls) w.ReloadContent("tray"); });
        var pauseItem = new ToolStripMenuItem("Pause");
        pauseItem.Click += async (_, _) => { pause.Manual = !pause.Manual; pauseItem.Checked = pause.Manual; await pause.EvaluateAsync(); };
        menu.Items.Add(pauseItem);
        menu.Items.Add("Rebuild (re-attach to desktop)", null, async (_, _) => await BuildAsync("tray"));
        menu.Items.Add("Reload config", null, async (_, _) =>
        {
            try { config = HostConfig.Load(configPath); }
            catch (Exception ex)
            {
                Log.Write($"config error: {ex.Message}");
                MessageBox.Show($"Config error in\n{configPath}\n\n{ex.Message}\n\nKeeping the current wallpapers.", "LAIOWallpaper", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            Log.Write($"config reloaded: {config.Monitors.Count} monitor entr{(config.Monitors.Count == 1 ? "y" : "ies")}");
            await BuildAsync("config reloaded");
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Open config", null, (_, _) => Shell(configPath));
        menu.Items.Add("Open log", null, (_, _) => Shell(Log.File));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => Close());
        tray.ContextMenuStrip = menu;
        tray.Visible = true;
    }

    static void Shell(string path)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); } catch (Exception ex) { Log.Write($"open {path}: {ex.Message}"); }
    }

    static Icon MakeIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using var bg = new SolidBrush(Color.FromArgb(255, 220, 38, 38));
            g.FillEllipse(bg, 1, 1, 30, 30);
            using var f = new Font("Segoe UI", 15, FontStyle.Bold, GraphicsUnit.Pixel);
            TextRenderer.DrawText(g, "L", f, new Rectangle(0, 0, 32, 32), Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    // ---------------------------------------------------------------- shutdown

    // Stop the watchdog before the wallpapers are torn down, or it sees them "orphaned" and rebuilds during exit.
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true; watchdog.Stop(); displayDebounce.Stop();
        Log.Write($"exit; input stats: moves={input.Moves} clicks={input.Clicks} iconClicks={input.IconClicks} wheels={input.Wheels}");
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        input.SetActive(Handle, false);
        pause.Dispose();
        audioTimer.Stop();
        audio.Dispose();
        DisposeWalls();
        icons.Dispose();
        tray.Visible = false; tray.Dispose();
        base.OnFormClosed(e);
    }
}
