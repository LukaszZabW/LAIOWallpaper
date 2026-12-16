using Microsoft.Win32;

namespace LAIOWallpaper.Host;

// LAIOWallpaper host. Arguments (all optional):
//   --config <file>        default %APPDATA%\LAIOWallpaper\config.json
//   --log <file>           default %LOCALAPPDATA%\LAIOWallpaper\logs\host.log
//   --data <dir>           WebView2 user data, default %LOCALAPPDATA%\LAIOWallpaper\WebView2
//   --devtools             allow DevTools (F12 is not reachable behind the icons; use edge://inspect)
//   --menu                 open the Wallpapers menu at start
//   --diag                 log the desktop window layout and connected displays, then exit
//   --install-startup      start with Windows (HKCU Run key), keeping --config, --log and --data
//   --uninstall-startup    remove that entry (both also in the menu: Program settings, "Start with Windows")
//   --startup-key <key>    tests only: an HKCU key to use instead of the Run key
//   --watchdog <pid> ...   internal: the crash-recovery helper for the host with that pid (see Watchdog)
//   --watched <pid>        internal: this host was started by the watchdog with that pid
//   --update-feed <url>    tests only: another latest.json for updates (see Updater); any copy may then update itself
//   --apply-update ...     internal: install this (downloaded) version over the program (see Updater)
//   --updated-from <ver>   internal: this host was just updated from that version
static class Program
{
    public static bool DevTools, OpenMenu;
    /// <summary>This run's instance (see Instance).</summary>
    public static string InstanceId { get; private set; } = "";
    /// <summary>Set by a second start of the same instance: the running one opens its menu.</summary>
    public static string ShowMenuEvent(string instance) => $@"Local\LAIOWallpaper.ShowMenu.{instance}";
    /// <summary>The program's version (the project's &lt;Version&gt;), as people read it: "1.0.0".</summary>
    public static string Version => typeof(Program).Assembly.GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "?";
    const string RunValue = "LAIOWallpaper";
    static string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    public static string[] Args { get; private set; } = [];
    /// <summary>--update-feed (tests), and the version this run was updated from (--updated-from), if any.</summary>
    public static string? UpdateFeed { get; private set; }
    public static string? UpdatedFrom { get; private set; }

    static string ArgOf(string[] args, string k, string d) { var i = Array.IndexOf(args, k); return i >= 0 && i + 1 < args.Length ? args[i + 1] : d; }
    static string LocalData => Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static string LogPath(string[] args) => Path.GetFullPath(ArgOf(args, "--log", Path.Combine(LocalData, "LAIOWallpaper", "logs", "host.log")));
    static string DataDir(string[] args) => Path.GetFullPath(ArgOf(args, "--data", Path.Combine(LocalData, "LAIOWallpaper", "WebView2")));
    /// <summary>One instance per WebView2 data folder: the installed host (default folder) and a test run with its own
    /// --data folder can run side by side, but two hosts never share a profile.</summary>
    static string Instance(string dataDir) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(dataDir.ToLowerInvariant())))[..12];

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == Watchdog.Arg) return Watchdog.Run(args, a => (LogPath(a), Instance(DataDir(a))));
        if (args.Length > 0 && args[0] == Updater.ApplyArg) return Updater.Apply(args, LogPath);
        ApplicationConfiguration.Initialize();
        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string Arg(string k, string d) => ArgOf(args, k, d);
        var configPath = Path.GetFullPath(Arg("--config", Path.Combine(appData, "LAIOWallpaper", "config.json")));
        Log.Init(LogPath(args));
        var dataDir = DataDir(args);
        Args = Updater.WithoutInternal(args).ToArray();
        UpdateFeed = Arg(Updater.FeedArg, "") is { Length: > 0 } feed ? feed : null;
        UpdatedFrom = Arg(Updater.UpdatedFromArg, "") is { Length: > 0 } from ? from : null;
        if (int.TryParse(Arg(Watchdog.WatchedArg, ""), out var watchdogPid)) Watchdog.Adopt(watchdogPid);
        if (Arg("--startup-key", "") is { Length: > 0 } sk) RunKey = sk;
        DevTools = args.Contains("--devtools");
        OpenMenu = args.Contains("--menu");
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => Log.Write($"unhandled UI exception: {e.Exception}");
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Write($"fatal: {e.ExceptionObject}");
        TaskScheduler.UnobservedTaskException += (_, e) => { Log.Write($"unobserved task exception: {e.Exception}"); e.SetObserved(); };

        if (args.Contains("--diag"))
        {
            var layout = Desktop.Discover();
            Log.Write(Desktop.Describe(layout));
            foreach (var d in Displays.Enumerate()) Log.Write($"display {d} path={d.DevicePath}");
            // Icon hit-test self-check: sample a 32 px grid over every monitor and count the distinct icons found.
            using var icons = new IconHitTester();
            icons.Reset(layout.ListView);
            var found = new SortedSet<int>(); int probes = 0;
            foreach (var d in Displays.Enumerate())
                for (int y = d.Bounds.Top + 16; y < d.Bounds.Bottom; y += 32)
                    for (int x = d.Bounds.Left + 16; x < d.Bounds.Right; x += 32)
                    { probes++; var i = icons.IconAt(new Native.POINT { X = x, Y = y }); if (i >= 0) found.Add(i); }
            Log.Write($"icon hit-test: {found.Count} distinct icon(s) under {probes} grid points: [{string.Join(",", found)}]");
            return 0;
        }
        if (args.Contains("--install-startup") || args.Contains("--uninstall-startup"))
        {
            SetStartup(args.Contains("--install-startup"));
            return 0;
        }

        var instance = Instance(dataDir);
        using var single = new Mutex(true, $@"Local\LAIOWallpaper.Host.{instance}", out bool first);
        if (!first)
        {
            // Started again (the Start menu, a double-click): the running copy opens its Wallpapers menu.
            try { using var show = EventWaitHandle.OpenExisting(ShowMenuEvent(instance)); show.Set(); } catch { }
            Log.Write("another instance is running; asked it to open the menu, exiting");
            return 1;
        }
        InstanceId = instance;
        // Set on every normal way out (also a config error), so the watchdog knows not to start the host again.
        using var cleanExit = new EventWaitHandle(false, EventResetMode.ManualReset, Watchdog.CleanExitEvent(instance));
        cleanExit.Reset();
        try { return Run(configPath, dataDir); }
        finally { cleanExit.Set(); }
    }

    static int Run(string configPath, string dataDir)
    {

        HostConfig config;
        try
        {
            if (!File.Exists(configPath))
            {
                // First run: nothing set yet. Start empty (every monitor keeps the Windows wallpaper) with the menu open, to
                // pick wallpapers from.
                Directory.CreateDirectory(Path.GetDirectoryName(configPath)!);
                File.WriteAllText(configPath, "{\n  \"monitors\": []\n}\n");
                OpenMenu = true;
                Log.Write($"first run: made {configPath}");
            }
            config = HostConfig.Load(configPath);
        }
        catch (Exception ex)
        {
            Log.Write($"config error: {ex.Message}");
            MessageBox.Show($"Config error in\n{configPath}\n\n{ex.Message}", "LAIOWallpaper", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
        Log.Write($"start; config {configPath}; {config.Monitors.Count} monitor entr{(config.Monitors.Count == 1 ? "y" : "ies")}");
        Application.Run(new HostController(config, configPath, dataDir));
        return 0;
    }

    /// <summary>Start with Windows: the HKCU Run entry, set to this copy of the program with this run's --config, --log
    /// and --data (so a test copy registers itself with its own files).</summary>
    public static void SetStartup(bool on)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (!on) { key.DeleteValue(RunValue, false); Log.Write("startup entry removed"); return; }
        var keep = new List<string>();
        for (int i = 0; i < Args.Length; i++)
            if (Args[i] is "--config" or "--log" or "--data" && i + 1 < Args.Length) { keep.Add(Args[i]); keep.Add(Args[++i]); }
        var cmd = $"\"{Environment.ProcessPath}\"" + string.Concat(keep.Select(a => " " + (a.Contains(' ') ? $"\"{a}\"" : a)));
        key.SetValue(RunValue, cmd);
        Log.Write($"startup entry set: {cmd}");
    }

    /// <summary>Whether Windows starts this copy (On), or another copy (Other: that program's path), or nothing.</summary>
    public static (bool On, string? Other) StartupState()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey);
        if (key?.GetValue(RunValue) is not string cmd || cmd.Trim().Length == 0) return (false, null);
        var c = cmd.Trim();
        var exe = c.StartsWith('"') ? c[1..Math.Max(1, c.IndexOf('"', 1))] : c.Split(' ')[0];
        return string.Equals(exe, Environment.ProcessPath, StringComparison.OrdinalIgnoreCase) ? (true, null) : (false, exe);
    }
}
