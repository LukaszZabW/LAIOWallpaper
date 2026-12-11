using System.Runtime.InteropServices;
using Microsoft.Win32;
using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// Decides, once a second, which wallpapers should be suspended:
/// all of them while the session is locked or the user paused from the tray, and a single monitor while the
/// foreground window covers that whole monitor (a fullscreen game or video). Maximized windows count only when
/// "pauseWhenMaximized" is on: Wallpaper Engine's default is "maximized: keep running", "fullscreen: pause".
/// With "pauseWhenOtherAppFocused", every monitor pauses while any app (not the desktop or the shell) has the focus.
/// WebView2 does no occlusion throttling for a window under Progman (spike 1), so without this a wallpaper keeps
/// rendering behind a game.
/// While nobody uses the PC ("idle": minutes without mouse or keyboard input) wallpapers can dim or pause (a paused
/// wallpaper shows black), and OLED monitors always go black. OLED monitors' wallpapers also move by a few pixels every
/// few minutes. The control API can pause one monitor or all of them.
/// </summary>
internal sealed class PauseWatcher : IDisposable
{
    static readonly HashSet<string> ShellClasses = new()
    {
        "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "XamlExplorerHostIslandWindow",
        "MultitaskingViewFrame", "ForegroundStaging", "Windows.UI.Core.CoreWindow",
    };

    readonly Func<IReadOnlyList<WallpaperWindow>> walls;
    readonly Action changed;
    readonly Func<bool> fullscreenRule, maximizedRule, focusRule;
    readonly Func<IdleConfig?> idleRule;
    readonly Func<Display, bool> oledRule;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 1000 };
    bool locked, busy;
    public bool Manual { get; set; }
    /// <summary>Monitors paused by the control API, by device name; "*" pauses all of them.</summary>
    public HashSet<string> ApiPaused { get; } = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Nobody has used the PC for the "idle" minutes.</summary>
    public bool Away { get; private set; }
    public const string AllMonitors = "*";

    /// <summary>Where OLED monitors' wallpapers sit now: one of 8 points on a circle of 3 px, a step every 3 minutes.</summary>
    public static (int X, int Y) OledShift(DateTime utc)
    {
        var i = utc.Ticks / TimeSpan.FromMinutes(3).Ticks % 8;
        return ((int)Math.Round(3 * Math.Cos(i * Math.PI / 4)), (int)Math.Round(3 * Math.Sin(i * Math.PI / 4)));
    }

    public PauseWatcher(Func<IReadOnlyList<WallpaperWindow>> walls, Func<bool> fullscreenRule, Func<bool> maximizedRule, Func<bool> focusRule,
        Func<IdleConfig?> idleRule, Func<Display, bool> oledRule, Action changed)
    {
        this.walls = walls; this.fullscreenRule = fullscreenRule; this.maximizedRule = maximizedRule; this.focusRule = focusRule;
        this.idleRule = idleRule; this.oledRule = oledRule; this.changed = changed;
        timer.Tick += async (_, _) => await EvaluateAsync();
        SystemEvents.SessionSwitch += OnSessionSwitch;
    }

    public void Start() => timer.Start();

    void OnSessionSwitch(object? s, SessionSwitchEventArgs e)
    {
        if (e.Reason is SessionSwitchReason.SessionLock or SessionSwitchReason.ConsoleDisconnect or SessionSwitchReason.RemoteDisconnect) locked = true;
        else if (e.Reason is SessionSwitchReason.SessionUnlock or SessionSwitchReason.ConsoleConnect or SessionSwitchReason.RemoteConnect) locked = false;
        Log.Write($"session: {e.Reason}");
        _ = EvaluateAsync();
    }

    public async Task EvaluateAsync()
    {
        if (busy) return;
        busy = true;
        try
        {
            string who = "";
            bool full = fullscreenRule(), max = maximizedRule();
            Rectangle? cover = full || max ? CoveringForeground(full, max, out who) : null;
            string? focused = focusRule() && ForegroundApp() is { } app ? $"app in focus: {Cls(app)}" : null;
            var idle = idleRule();
            int minutes = idle?.Minutes ?? 10;
            string action = idle?.Action ?? "keep";
            bool away = IdleMilliseconds() >= minutes * 60_000L;
            if (away != Away) { Away = away; Log.Write(away ? $"away: no input for {minutes} min" : $"back: input within the last {minutes} min"); }
            var shift = OledShift(DateTime.UtcNow);
            bool any = false;
            foreach (var w in walls().ToList())
            {
                bool oled = oledRule(w.Display);
                string? why = locked ? "session locked" : Manual ? "paused from tray"
                    : ApiPaused.Contains(AllMonitors) || ApiPaused.Contains(w.Display.DeviceName) ? "paused by the control API"
                    : away && (action == "pause" || oled) ? $"away: no input for {minutes} min{(oled && action != "pause" ? ", OLED" : "")}"
                    : focused;
                if (why == null && cover is { } r && r.Contains(w.Display.Bounds)) why = $"window in front: {who}";
                if ((why != null) != w.Paused) { await w.SetPausedAsync(why != null, why ?? "nothing covers it"); any = true; }
                w.SetShift(oled ? shift : (0, 0));
                await w.SetDimAsync(away && action == "dim" && why == null);
            }
            if (any) changed();
        }
        finally { busy = false; }
    }

    /// <summary>The area the foreground window hides: its own rectangle (fullscreen), or for a maximized window the
    /// whole monitor it is maximized on (its rectangle is only the work area, without the taskbar).</summary>
    static Rectangle? CoveringForeground(bool fullscreen, bool maximized, out string who)
    {
        who = "";
        if (ForegroundApp() is not { } fg) return null;
        var cls = Cls(fg);
        if (IsZoomed(fg))
        {
            if (!maximized) return null;
            var mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONULL);
            var mi = new MONITORINFOEX { cbSize = Marshal.SizeOf<MONITORINFOEX>() };
            if (mon == IntPtr.Zero || !GetMonitorInfo(mon, ref mi)) return null;
            who = cls + " (maximized)";
            return mi.rcMonitor.ToRectangle();
        }
        if (!fullscreen) return null;
        // See-through or click-through windows (capture and game overlays) don't hide the wallpaper.
        var ex = Ex(fg);
        if ((ex & WS_EX_TRANSPARENT) != 0 || ((ex & WS_EX_LAYERED) != 0 && (ex & WS_EX_TOOLWINDOW) != 0)) return null;
        if (!GetWindowRect(fg, out var r)) return null;
        who = cls;
        return r.ToRectangle();
    }

    /// <summary>The foreground window's top-level window when it belongs to an app: not ours, not the desktop or the
    /// shell (taskbar, Start, Task View), and visible. Null otherwise, also for the moment between two windows.</summary>
    static IntPtr? ForegroundApp()
    {
        var fg = GetForegroundWindow();
        if (fg == IntPtr.Zero || Pid(fg) == Environment.ProcessId) return null;
        var root = GetAncestor(fg, GA_ROOT);
        if (root != IntPtr.Zero) fg = root;
        if (ShellClasses.Contains(Cls(fg)) || !IsWindowVisible(fg) || IsIconic(fg) || IsCloaked(fg)) return null;
        return fg;
    }

    public void Dispose()
    {
        timer.Stop(); timer.Dispose();
        SystemEvents.SessionSwitch -= OnSessionSwitch;
    }
}
