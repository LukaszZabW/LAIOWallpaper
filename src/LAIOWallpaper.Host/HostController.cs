using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// Hidden top-level window that owns the wallpapers. It receives TaskbarCreated, display changes and raw input,
/// runs the Explorer watchdog, and carries the tray icon.
/// </summary>
internal sealed partial class HostController : Form
{
    /// <summary>The hidden window's title: the watchdog finds the host's UI thread by it, and so do the test scripts.</summary>
    public const string WindowTitle = "LAIOWallpaper controller";
    HostConfig config;
    readonly string configPath, dataDir;
    int watchdogTicks;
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
    /// <summary>Settings changes from the menu are saved once they stop for a moment (a slider sends many).</summary>
    readonly System.Windows.Forms.Timer settingsSave = new() { Interval = 800 };
    readonly NotifyIcon tray = new();
    readonly Library library;
    readonly NowPlaying nowPlaying;
    EventWaitHandle? showMenu;
    readonly SongFeed songFeed;
    readonly OtherSound otherSound;
    MenuWindow? menu;
    CoreWebView2Environment? env;
    Desktop.Layout? layout;
    uint explorerPid;
    bool rebuilding, closing;

    public HostController(HostConfig config, string configPath, string dataDir)
    {
        this.config = config; this.configPath = configPath; this.dataDir = dataDir;
        ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; Opacity = 0; Size = new Size(1, 1);
        StartPosition = FormStartPosition.Manual; Location = new Point(-32000, -32000);
        Text = WindowTitle;
        input = new InputForwarder(() => walls, () => layout, icons);
        // this.config: the field, which "Reload config" and the menu replace or change, not the constructor argument.
        pause = new PauseWatcher(() => walls, () => this.config.PauseWhenFullscreen, () => this.config.PauseWhenMaximized, () => this.config.PauseWhenOtherAppFocused,
            () => this.config.Idle, d => this.config.IsOled(d), UpdateInputRegistration);
        nowPlaying = new NowPlaying(BroadcastMedia);
        songFeed = new SongFeed(json => { foreach (var w in walls) if (TakesSong(w) && !w.Paused) w.Post(json); });
        otherSound = new OtherSound(OnOtherSound);
        audio.SetDevice(config.Audio?.Device, config.Audio?.Hear ?? AudioSpectrum.Source.Auto);
        displayDebounce.Tick += (_, _) => { displayDebounce.Stop(); _ = OnDisplaysChangedAsync(); };
        settingsSave.Tick += (_, _) => FlushSettings();
        audioTimer.Tick += (_, _) => PushAudio();
        playlistTimer.Tick += async (_, _) => { await ScheduleTickAsync(); await PlaylistTickAsync(); };
        library = new Library(config.LibraryFolders ?? Library.DefaultRoots(config.WallpaperEngineDir));
        library.Changed += () => { if (IsHandleCreated && !closing) BeginInvoke(() => menu?.Push("library", LibraryDto())); };
        BuildTray();
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Hide();
        if (Process.GetProcessesByName("wallpaper32").Length > 0)
            Log.Write("warning: Wallpaper Engine (wallpaper32.exe) is running; both will draw behind the icons. Quit it, or use monitors it leaves empty.");
        _ = Task.Run(library.Start); // first scan in the background; the menu gets the list when it's done
        await BuildAsync("startup");
        playlistTimer.Start();
        if (config.NowPlaying) await nowPlaying.StartAsync();
        ConfigureSong();
        if (Program.OpenMenu) OpenMenu();
        // A second start of the program (the Start menu entry) asks this one to open the menu.
        showMenu = new EventWaitHandle(false, EventResetMode.AutoReset, Program.ShowMenuEvent(Program.InstanceId));
        ThreadPool.RegisterWaitForSingleObject(showMenu, (_, _) => { if (IsHandleCreated && !closing) BeginInvoke(OpenMenu); }, null, Timeout.Infinite, executeOnlyOnce: false);
        watchdog.Tick += (_, _) =>
        {
            Check(); UpdateOtherSound();
            if (++watchdogTicks % 20 == 0) Watchdog.Ensure(config.RestartAfterCrash, Program.Args); // every 10 s
        };
        Watchdog.Ensure(config.RestartAfterCrash, Program.Args);
        watchdog.Start();
        pause.Start();
        UpdateApi();
        StartUpdates();
        StartSpicetifyWatch();
    }

    // ---------------------------------------------------------------- build / recovery

    /// <summary>
    /// A wallpaper nobody clicks never gets a "user gesture", so Chromium's autoplay policy would pause any video or
    /// scene sound the moment its volume goes above 0. Lift that policy. And keep wallpapers out of Windows' media
    /// sessions (HardwareMediaKeyHandling): a scene's looping rain would otherwise show up as "now playing", take over
    /// the media keys, and be what Now Playing reports instead of the user's music. And send colours to the screen as they
    /// are (--force-color-profile=srgb), as Wallpaper Engine and the Windows desktop do: on a wide-gamut monitor Chromium
    /// otherwise converts every colour into the monitor's profile, and a scene's pure red (Demon Core, Razer Vortex)
    /// comes out orange next to the same scene in WE. WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS (used
    /// for DevTools in tests) takes precedence over the options, so its value is merged in once and the variable
    /// cleared; the result is kept for later environments (a rebuild after the browser process dies).
    /// </summary>
    static CoreWebView2EnvironmentOptions BrowserOptions()
    {
        if (browserArgs == null)
        {
            const string var = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
            browserArgs = ("--autoplay-policy=no-user-gesture-required --disable-features=HardwareMediaKeyHandling --force-color-profile=srgb " + Environment.GetEnvironmentVariable(var)).Trim();
            Environment.SetEnvironmentVariable(var, null);
        }
        return new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = browserArgs };
    }
    static string? browserArgs;

    async Task BuildAsync(string reason)
    {
        if (rebuilding || closing) return;
        rebuilding = true;
        var t0 = Environment.TickCount64;
        try
        {
            DisposeWalls();
            env ??= await CoreWebView2Environment.CreateAsync(null, dataDir, BrowserOptions());
            layout = Desktop.Discover();
            icons.Reset(layout.ListView);
            explorerPid = Pid(FindWindow("Shell_TrayWnd", null));
            var displays = Displays.Enumerate();
            Log.Write($"[{reason}] WebView2 {env.BrowserVersionString}; {layout.Mode}; explorer pid {explorerPid}; displays: {string.Join(" | ", displays)}");
            foreach (var (cfg, d) in Displays.Assign(config.Monitors, displays))
                await AddWallAsync(cfg, d);
            Log.Write($"[{reason}] {walls.Count} wallpaper(s) attached in {Environment.TickCount64 - t0} ms");
        }
        catch (Exception ex) { Log.Write($"[{reason}] build failed: {ex}"); }
        finally { rebuilding = false; }
        UpdateInputRegistration();
        await pause.EvaluateAsync();
    }

    async Task<WallpaperWindow> AddWallAsync(MonitorConfig cfg, Display d, bool fadeIn = false, WallpaperWindow? below = null)
    {
        var w = new WallpaperWindow(cfg, d, config) { FadeIn = fadeIn };
        w.MediaRequest += OnMediaRequest;
        w.SongRequest += w =>
        {
            if (!TakesSong(w)) return;
            w.Post(SongSceneMessage());
            w.Post(PersonalityMessage());
            w.Post(LyricKeywords.Message(editorKeywords.TryGetValue(w, out var ek) ? ek : LyricKeywords.For(config)));
            songFeed.SendTo(w);
            // A scene loaded with the text editor's draft is up: it gets the editor's last state (outlines, preview).
            if (draftLoading.Remove(w) && editorLast.TryGetValue(w, out var last)) w.Post(last);
        };
        w.GlossRequest += async (w, words) =>
        {
            try
            {
                var m = await songFeed.GlossAsync(words);
                if (m != null && !w.IsDisposed) w.Post(m);
            }
            catch (Exception ex) { Log.Write($"song feed: word translation: {ex.GetType().Name}"); } // (an async void handler: nothing may get out)
        };
        w.BrowserProcessDied += _ => BeginInvoke(async () => { Log.Write("browser process died; new environment"); env = null; menu?.Close(); await BuildAsync("browser process died"); });
        w.Show();
        Desktop.Attach(w.Handle, layout!, d.Bounds); // attach first, so the window never shows over the desktop
        if (below != null && below.IsHandleCreated) // under the window it replaces, which hides it until it has drawn
            SetWindowPos(w.Handle, below.Handle, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        walls.Add(w);
        await w.InitAsync(env!);
        GetWindowRect(w.Handle, out var r);
        Log.Write($"  {d} <- {cfg.Type} {(cfg.Type == "web" ? cfg.Url : cfg.Path)}{(cfg.Background is { } b ? $" + background {b.Type} {b.Path}" : "")}; parent={GetParent(w.Handle)} rect={r}");
        return w;
    }

    /// <summary>Rebuilds one monitor's wallpaper from the current config (the menu changed it). The others keep running.
    /// With <paramref name="fade"/> (a playlist change), the old page fades to black and its window stays until the new
    /// one is built, which then fades in: the Windows wallpaper never shows in between.</summary>
    async Task SwapWallAsync(Display d, bool fade = false)
    {
        if (rebuilding || closing || env == null || layout == null) throw new InvalidOperationException("The host is rebuilding; try again in a moment.");
        rebuilding = true; // keeps the watchdog from treating the removed window as orphaned
        var t0 = Environment.TickCount64;
        try
        {
            var old = walls.FirstOrDefault(w => w.Display.DeviceName == d.DeviceName);
            if (old != null) walls.Remove(old); // out of the list at once: one window per display for pause, input and audio
            fade = fade && old is { Paused: false }; // a suspended page can't fade, and a new one behind it wouldn't draw
            try
            {
                if (fade && old != null) await old.FadeOutAsync(FadeMs);
                else if (old != null) { try { old.Dispose(); } catch { } old = null; }
                var pair = Displays.Assign(config.Monitors, Displays.Enumerate(), log: false).FirstOrDefault(p => p.Display.DeviceName == d.DeviceName);
                WallpaperWindow? neu = pair.Config != null ? await AddWallAsync(pair.Config, pair.Display, fade && old != null, fade ? old : null) : null;
                if (neu != null && neu.FadeIn)
                {
                    // The new window comes in behind the old (black) one: drop that once the new page has drawn.
                    var late = await Task.WhenAny(neu.Ready, Task.Delay(30000)) != neu.Ready;
                    try { old!.Dispose(); } catch { }
                    old = null;
                    await neu.FadeInAsync(FadeMs);
                    if (late) Log.Write($"[playlist] {d.Model}: the new wallpaper didn't report its first frame in 30 s");
                }
                Log.Write($"[{(fade ? "playlist" : "menu")}] {d.Model} switched in {Environment.TickCount64 - t0} ms{(pair.Config == null ? " (Windows wallpaper)" : "")}");
            }
            finally { if (old != null) { try { old.Dispose(); } catch { } } }
        }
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

    // ---------------------------------------------------------------- Now Playing

    /// <summary>What is playing changed: tell every running page with a scene. Paused pages are skipped; they ask
    /// again ("hello") when they are shown, and get the full state, cover included.</summary>
    void BroadcastMedia(string json)
    {
        if (!config.NowPlaying) return;
        foreach (var w in walls) if (w.NeedsAudio && !w.Paused) w.Post(json);
    }

    void OnMediaRequest(WallpaperWindow w, string cmd)
    {
        if (!config.NowPlaying) return;
        if (cmd == "hello") w.Post(nowPlaying.Current);
        else _ = nowPlaying.ControlAsync(cmd);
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
    string? heard0;
    void PushAudio()
    {
        var (l, r) = audio.Update();
        // "s": where the sound comes from (AudioSpectrum.Heard): "spotify" or "mixed"; left out: the output, as chosen.
        var heard = audio.Heard;
        bool silent = l.All(v => v < 0.002f) && r.All(v => v < 0.002f);
        if (silent && audioSilentSent && heard0 == heard) return;
        audioSilentSent = silent; heard0 = heard;
        var sb = new System.Text.StringBuilder(heard == null ? "{\"t\":\"audio\",\"l\":[" : $"{{\"t\":\"audio\",\"s\":\"{heard}\",\"l\":[", 1200);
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
        tray.Icon = AppIcon(SystemInformation.SmallIconSize);
        var menu = new ContextMenuStrip();
        menu.Items.Add(new ToolStripMenuItem($"LAIOWallpaper {Program.Version}") { Enabled = false });
        AddUpdateTrayItem(menu);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(new ToolStripMenuItem("Wallpapers…", null, (_, _) => OpenMenu()) { Font = new Font(menu.Font, FontStyle.Bold) });
        tray.DoubleClick += (_, _) => OpenMenu();
        var nextItem = new ToolStripMenuItem("Next wallpaper (playlists)");
        nextItem.Click += async (_, _) => await NextAllAsync();
        menu.Items.Add(nextItem);
        menu.Opening += (_, _) => nextItem.Visible = config.Monitors.Any(m => m.Playlist != null);
        var pauseItem = new ToolStripMenuItem("Pause");
        pauseItem.Click += async (_, _) => { pause.Manual = !pause.Manual; pauseItem.Checked = pause.Manual; await pause.EvaluateAsync(); };
        menu.Items.Add(pauseItem);
        // For when something looks wrong: most people never need these.
        var fix = new ToolStripMenuItem("Troubleshooting");
        fix.DropDownItems.Add("Reload wallpapers", null, (_, _) => { foreach (var w in walls) w.ReloadContent("tray"); });
        fix.DropDownItems.Add("Re-attach to the desktop", null, async (_, _) => await BuildAsync("tray"));
        fix.DropDownItems.Add("Reload the config file", null, async (_, _) =>
        {
            FlushSettings();
            try { config = HostConfig.Load(configPath); }
            catch (Exception ex)
            {
                Log.Write($"config error: {ex.Message}");
                MessageBox.Show($"Config error in\n{configPath}\n\n{ex.Message}\n\nKeeping the current wallpapers.", "LAIOWallpaper", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            Log.Write($"config reloaded: {config.Monitors.Count} monitor entr{(config.Monitors.Count == 1 ? "y" : "ies")}");
            audio.SetDevice(config.Audio?.Device, config.Audio?.Hear ?? AudioSpectrum.Source.Auto);
            if (config.NowPlaying) await nowPlaying.StartAsync(); else if (nowPlaying.Running) nowPlaying.Stop();
            ConfigureSong();
            config.OtherSoundPlaying = otherSound.Playing != null; // the watcher follows the new config on the next tick
            var roots = (config.LibraryFolders ?? Library.DefaultRoots(config.WallpaperEngineDir)).Select(Path.GetFullPath).ToList();
            if (!roots.SequenceEqual(library.Roots, StringComparer.OrdinalIgnoreCase)) _ = Task.Run(() => library.SetRoots(roots));
            await BuildAsync("config reloaded");
            UpdateApi();
        });
        fix.DropDownItems.Add(new ToolStripSeparator());
        fix.DropDownItems.Add("Open the config file", null, (_, _) => Shell(configPath));
        fix.DropDownItems.Add("Open the log", null, (_, _) => Shell(Log.File));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(fix);
        menu.Items.Add("About LAIOWallpaper", null, (_, _) => About());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => Close());
        tray.ContextMenuStrip = menu;
        tray.Visible = true;
    }

    void About() =>
        MessageBox.Show($"LAIOWallpaper {Program.Version}\n\nAnimated wallpapers from Wallpaper Engine, drawn by its own renderer, with lyrics from Spotify.\n\n" +
            "Scenes are drawn with WebWallGL (MIT licence); its notice is in the program folder (web\\vendor\\webwallgl\\LICENSE). " +
            "Word timing comes from LRCLIB (lrclib.net) when that is switched on.\n\n" +
            $"Settings: {configPath}\nLog: {Log.File}",
            "About LAIOWallpaper", MessageBoxButtons.OK, MessageBoxIcon.Information);

    // ---------------------------------------------------------------- Wallpapers menu

    async void OpenMenu()
    {
        if (menu is { IsDisposed: false })
        {
            if (menu.WindowState == FormWindowState.Minimized) menu.WindowState = FormWindowState.Normal;
            menu.Activate();
            return;
        }
        if (env == null || closing) return;
        var m = new MenuWindow(HandleMenuAsync, library, windowIcon);
        menu = m;
        m.FormClosed += (_, _) => { if (menu == m) menu = null; FlushSettings(); _ = CloseEditorsAsync(); };
        m.Show();
        try { await m.InitAsync(env); }
        catch (Exception ex) { Log.Write($"menu: cannot open: {ex.Message}"); m.Close(); }
    }

    async Task<object?> HandleMenuAsync(string cmd, JsonElement args)
    {
        string Arg(string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var v) ? v.GetString() ?? "" : "";
        switch (cmd)
        {
            case "state": return State();
            case "assign": return await AssignAsync(Arg("device"), Arg("key"));
            case "clear": return await ClearAsync(Arg("device"), Arg("what"));
            case "settings": return SettingsFor(Arg("device"));
            case "set": return await SetAsync(Arg("device"), Arg("path"), args);
            case "reset": return await ResetAsync(Arg("device"), Arg("path"));
            case "importwe": return await ImportWeAsync(Arg("device"), Arg("path"));
            case "pickimage": return PickImage(Arg("current"));
            case "pickfolder": return PickFolder();
            case "playlistplay": return await PlayPlaylistAsync(Arg("device"), Arg("name"), args.TryGetProperty("index", out var ix) && ix.TryGetInt32(out var at) ? at : -1);
            case "playlistnext": return await NextAsync(Arg("device"));
            case "playliststop": return StopPlaylist(Arg("device"));
            case "playlistadd": return AddToPlaylist(args);
            case "playlistset": return SetPlaylist(args);
            case "playlistdelete": return DeletePlaylist(Arg("name"));
            case "playlistimportwe": return ImportWePlaylists();
            case "playlistswe": return WePlaylistsDto();
            case "textzones": return await TextZonesAsync(Arg("device"));
            case "textzonesapply": return await TextZonesApplyAsync(Arg("device"), args);
            case "textzonessave": return await TextZonesSaveAsync(Arg("device"), args);
            case "textzonesclose": return await TextZonesCloseAsync(Arg("device"));
            case "program": return ProgramDto();
            case "lyricprofile": return await LyricProfileAsync(Arg("forget"));
            case "setpage": return await SetPageAsync(Arg("device"), Arg("url"));
            case "setprogram": return await SetProgramAsync(args);
            case "updatecheck": return await CheckUpdateNowAsync();
            case "updateinstall": return await InstallUpdateAsync(fromTray: false);
            case "updatepage": Shell(Updater.ReleasesPage); return null;
            case "spicetifyfix": return await FixSpicetifyAsync();
            default: throw new InvalidOperationException($"unknown command {cmd}");
        }
    }

    object State() => new { monitors = MonitorsDto(), library = LibraryDto(), playlists = PlaylistsDto(), libraryScanned = library.Scanned, weFound = config.WeFound };

    object LibraryDto() => library.Items.Select(i => new
    {
        key = i.Key, title = i.Title, type = i.Type, source = i.Source, added = i.AddedMs, tags = i.Tags,
        note = i.Note, supported = i.Supported, preview = i.PreviewFile != null,
    }).ToList();

    object MonitorsDto()
    {
        var displays = Displays.Enumerate();
        var pairs = Displays.Assign(config.Monitors, displays, log: false);
        object Ref(string? path, JsonElement? props) { var it = library.FindByPath(path, props); return new { key = it?.Key, title = it?.Title ?? Path.GetFileName(path ?? "") }; }
        return displays.Select(d =>
        {
            var e = pairs.FirstOrDefault(p => p.Display.DeviceName == d.DeviceName).Config;
            var w = walls.FirstOrDefault(x => x.Display.DeviceName == d.DeviceName);
            return new
            {
                device = d.DeviceName, model = d.Model, primary = d.Primary,
                x = d.Bounds.X, y = d.Bounds.Y, width = d.Bounds.Width, height = d.Bounds.Height,
                paused = w is { Paused: true },
                entry = e == null ? null : new
                {
                    type = e.Type, url = e.Url,
                    item = e.Type == "web" ? null : Ref(e.Path, e.Properties),
                    background = e.Background is { } b ? new { type = b.Type, item = Ref(b.Path, b.Properties) } : null,
                    playlist = PlayingDto(e, w),
                },
            };
        }).ToList();
    }

    /// <summary>The config entry (in <paramref name="cfg"/>) that shows on this display, if any.</summary>
    static MonitorConfig? EntryFor(HostConfig cfg, Display d) =>
        Displays.Assign(cfg.Monitors, Displays.Enumerate(), log: false).FirstOrDefault(p => p.Display.DeviceName == d.DeviceName).Config;

    static Display FindDisplay(string device) =>
        Displays.Enumerate().FirstOrDefault(x => x.DeviceName == device) ?? throw new InvalidOperationException("That monitor isn't connected any more.");

    /// <summary>
    /// Shows a library item on a monitor. A web monitor (the Trakt page) keeps its page and gets the item as its
    /// background; any other monitor shows the item itself. The config is saved first, then only that monitor is rebuilt.
    /// </summary>
    async Task<object?> AssignAsync(string device, string key)
    {
        var item = library.Find(key) ?? throw new InvalidOperationException("That wallpaper is no longer in the library.");
        if (item.Apply is not { } a) throw new InvalidOperationException(item.Note ?? "This wallpaper can't be shown.");
        var d = FindDisplay(device);
        SyncPlaylists();
        // A preset can carry Wallpaper Engine's picture adjustments too (e.g. a black-and-white version of a scene).
        var pic = item.PresetJson is { ValueKind: JsonValueKind.Object } pj ? Settings.PictureFromWe(JsonNode.Parse(pj.GetRawText()) as JsonObject) : null;
        var next = config.Clone(); // a failed save leaves the running config untouched
        var e = EntryFor(next, d);
        if (e is { Type: "web" }) { e.Background = new MonitorConfig { Type = a.Type, Path = a.Path, Properties = a.Properties, Picture = pic }; e.Playlist = null; }
        else if (e != null) { e.Type = a.Type; e.Path = a.Path; e.Properties = a.Properties; e.Fps = null; e.Volume = null; e.Picture = pic; e.Url = null; e.HealthUrl = null; e.Background = null; e.Playlist = null; }
        else
        {
            var displays = Displays.Enumerate();
            var match = d.Model.Length > 0 && displays.Count(x => x.Model == d.Model) == 1 ? d.Model : d.DeviceName.TrimStart('\\', '.');
            next.Monitors.Add(new MonitorConfig { Match = match, Type = a.Type, Path = a.Path, Properties = a.Properties, Picture = pic });
        }
        settingsSave.Stop(); // the clone carries any unsaved settings changes
        next.Save(configPath);
        config = next;
        Log.Write($"menu: {d.Model} <- \"{item.Title}\" ({a.Type}{(e is { Type: "web" } ? ", as the page's background" : "")})");
        await SwapWallAsync(d);
        return State();
    }

    /// <summary>what = "background" (a web monitor goes back to its page's own background) or "monitor"
    /// (a scene or video monitor goes back to the Windows wallpaper). A web monitor's entry is never removed here.</summary>
    async Task<object?> ClearAsync(string device, string what)
    {
        var d = FindDisplay(device);
        SyncPlaylists();
        var next = config.Clone();
        var e = EntryFor(next, d) ?? throw new InvalidOperationException("Nothing is set on that monitor.");
        if (what == "background" && e.Type == "web") { e.Background = null; e.Playlist = null; }
        else if (what == "monitor" && e.Type != "web") next.Monitors.Remove(e);
        else throw new InvalidOperationException("Not possible on this monitor.");
        settingsSave.Stop();
        next.Save(configPath);
        config = next;
        Log.Write($"menu: {d.Model} cleared ({what})");
        await SwapWallAsync(d);
        return State();
    }

    // ---------------------------------------------------------------- per-wallpaper settings

    /// <summary>What the settings panel edits on a monitor: a web monitor's background, or the monitor's own scene/video.
    /// The entry object is the one the running window holds, so changes reach its reloads too.</summary>
    (Display D, MonitorConfig Target, WallpaperWindow? Wall, string Folder, List<PropDef> Schema) SettingsTarget(string device, string? expectPath)
    {
        if (rebuilding) throw new InvalidOperationException("The host is rebuilding; try again in a moment.");
        var d = FindDisplay(device);
        var e = EntryFor(config, d) ?? throw new InvalidOperationException("Nothing is set on that monitor.");
        var t = e.Type == "web" ? e.Background ?? throw new InvalidOperationException("This page has no background to set up.") : e;
        if (expectPath != null && !string.Equals(t.Path, expectPath, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("That monitor shows a different wallpaper now; the settings were not changed.");
        var folder = WeProject.Resolve(t.Path!).Folder;
        var wall = walls.FirstOrDefault(w => w.Display.DeviceName == d.DeviceName);
        return (d, t, wall, folder, t.Type == "scene" ? Settings.ReadSchema(folder) : new List<PropDef>());
    }

    object SettingsFor(string device)
    {
        var (d, t, _, folder, schema) = SettingsTarget(device, null);
        JsonObject? cur = t.Properties is { ValueKind: JsonValueKind.Object } p ? JsonNode.Parse(p.GetRawText()) as JsonObject : null;
        var item = library.FindByPath(t.Path, t.Properties);
        return new
        {
            path = t.Path, type = t.Type, title = item?.Title ?? Path.GetFileName(folder),
            props = schema.Select(dd => new
            {
                key = dd.Key, type = dd.Type, text = dd.Text, @default = dd.Default, value = cur?[dd.Key] ?? dd.Default,
                min = dd.Min, max = dd.Max, step = dd.Step, precision = dd.Precision, fraction = dd.Fraction,
                options = dd.Options, condition = dd.Condition, editable = dd.Editable,
            }),
            fps = t.Type == "scene" ? config.FpsFor(t) : (int?)null,
            volume = t.Volume ?? 0,
            picture = new { brightness = t.Picture?.Brightness ?? 50, contrast = t.Picture?.Contrast ?? 50, saturation = t.Picture?.Saturation ?? 50, hue = t.Picture?.Hue ?? 50 },
            weAvailable = Settings.FromWallpaperEngine(config.WallpaperEngineDir, folder, schema) != null,
            textZones = t.Type is "scene" or "video" && EntryFor(config, d)?.Type == t.Type, // the text editor (a scene or video set on the monitor itself)
            textAreas = t.Path is { } tp && t.Type is "scene" or "video" ? AreasOf(config.SceneWidgetsFor(WeProject.Key(tp))) : null,
        };
    }

    // What each saved text area shows ("lyrics", "title"...), in order, for the drawer's summary (none: no areas yet).
    static List<string> AreasOf(string? raw)
    {
        var shows = new List<string>();
        try
        {
            if (raw != null && JsonNode.Parse(raw) is JsonArray a)
                foreach (var x in a)
                    if (x is JsonObject o && (string?)o["widget"] == "zone" && o["show"]?.GetValueKind() == JsonValueKind.String) shows.Add((string)o["show"]!);
        }
        catch (JsonException) { }
        return shows;
    }

    /// <summary>args: {device, path, props?: {key: value}, fps?, volume?, picture?: {brightness, contrast, saturation, hue}}.</summary>
    async Task<object?> SetAsync(string device, string path, JsonElement args)
    {
        var (d, t, wall, folder, schema) = SettingsTarget(device, path);
        var msg = new JsonObject { ["t"] = "settings" };
        if (args.TryGetProperty("props", out var pe) && pe.ValueKind == JsonValueKind.Object && schema.Count > 0)
        {
            var (stored, live) = Settings.Merge(schema, t.Properties, (JsonObject)JsonNode.Parse(pe.GetRawText())!);
            t.Properties = stored;
            msg["props"] = UserImages.ForPage(live, UserImages.Keys(schema));
        }
        if (args.TryGetProperty("fps", out var fe) && fe.TryGetInt32(out var fps) && t.Type == "scene")
        {
            fps = Math.Clamp(fps, 5, 240);
            t.Fps = fps == config.DefaultFps ? null : fps;
            msg["fps"] = fps;
        }
        if (args.TryGetProperty("volume", out var ve) && ve.TryGetInt32(out var vol))
        {
            vol = Math.Clamp(vol, 0, 100);
            t.Volume = vol == 0 ? null : vol;
            msg["volume"] = config.VolumeFor(t); // scaled by the master volume, 0 while everything is muted
        }
        if (args.TryGetProperty("picture", out var pice) && pice.ValueKind == JsonValueKind.Object)
        {
            int? P(string n) => pice.TryGetProperty(n, out var x) && x.TryGetInt32(out var i) ? i : null;
            t.Picture = Settings.CleanPicture(new PictureConfig { Brightness = P("brightness"), Contrast = P("contrast"), Saturation = P("saturation"), Hue = P("hue") });
            msg["picture"] = JsonNode.Parse(JsonSerializer.Serialize(new { brightness = t.Picture?.Brightness ?? 50, contrast = t.Picture?.Contrast ?? 50, saturation = t.Picture?.Saturation ?? 50, hue = t.Picture?.Hue ?? 50 }));
        }
        if (wall != null) await wall.ApplySettingsAsync(msg.ToJsonString());
        settingsSave.Stop(); settingsSave.Start();
        return SettingsFor(device);
    }

    /// <summary>An image option's "Choose…": Windows' file dialog over the menu, starting where the current picture is.
    /// The path it returns is checked again when the menu sets it.</summary>
    string? PickImage(string current)
    {
        using var dlg = new OpenFileDialog { Title = "Choose a picture or video", Filter = UserImages.DialogFilter, CheckFileExists = true, RestoreDirectory = true };
        var dir = Path.GetDirectoryName(UserImages.LocalPath(current) ?? "");
        dlg.InitialDirectory = !string.IsNullOrEmpty(dir) && Directory.Exists(dir) ? dir : Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        return dlg.ShowDialog(menu) == DialogResult.OK ? dlg.FileName : null;
    }

    /// <summary>Windows' folder dialog, for a library folder.</summary>
    string? PickFolder()
    {
        using var dlg = new FolderBrowserDialog { Description = "Choose a folder of wallpapers (each in a subfolder with a project.json, as Wallpaper Engine keeps them)", UseDescriptionForTitle = true, ShowNewFolderButton = false };
        return dlg.ShowDialog(menu) == DialogResult.OK ? dlg.SelectedPath : null;
    }

    async Task<object?> ResetAsync(string device, string path)
    {
        var (d, t, wall, folder, schema) = SettingsTarget(device, path);
        t.Properties = null; t.Fps = null; t.Volume = null; t.Picture = null;
        var msg = new JsonObject { ["t"] = "settings", ["props"] = Settings.Defaults(schema), ["volume"] = 0, ["picture"] = null };
        if (t.Type == "scene") msg["fps"] = config.DefaultFps;
        if (wall != null) await wall.ApplySettingsAsync(msg.ToJsonString());
        settingsSave.Stop(); settingsSave.Start();
        Log.Write($"menu: {d.Model} settings reset");
        return SettingsFor(device);
    }

    /// <summary>Copies what Wallpaper Engine saved for this wallpaper (its own properties, brightness, saturation).</summary>
    async Task<object?> ImportWeAsync(string device, string path)
    {
        var (d, t, _, folder, schema) = SettingsTarget(device, path);
        var we = Settings.FromWallpaperEngine(config.WallpaperEngineDir, folder, schema) ?? throw new InvalidOperationException("Wallpaper Engine has no saved settings for this wallpaper.");
        var args = new JsonObject { ["props"] = we.Props, ["picture"] = JsonNode.Parse(JsonSerializer.Serialize(new { brightness = we.Picture?.Brightness ?? 50, saturation = we.Picture?.Saturation ?? 50, contrast = t.Picture?.Contrast ?? 50, hue = t.Picture?.Hue ?? 50 })) };
        Log.Write($"menu: {d.Model} settings copied from Wallpaper Engine ({we.Props.Count} value(s))");
        return await SetAsync(device, path, JsonSerializer.Deserialize<JsonElement>(args.ToJsonString()));
    }

    // ---------------------------------------------------------------- text zones (web/scenezones.js)

    /// <summary>The scene a monitor shows itself (not as a web page's background), for the text editor.</summary>
    (Display D, MonitorConfig Entry, WallpaperWindow Wall, string Folder) TextTarget(string device)
    {
        if (rebuilding) throw new InvalidOperationException("The host is rebuilding; try again in a moment.");
        var d = FindDisplay(device);
        var e = EntryFor(config, d) ?? throw new InvalidOperationException("Nothing is set on that monitor.");
        if (e.Type is not ("scene" or "video")) throw new InvalidOperationException("Text areas work on scenes and videos set on a monitor (not as a page's background).");
        var wall = walls.FirstOrDefault(w => w.Display.DeviceName == d.DeviceName && w.Config.Type == e.Type)
            ?? throw new InvalidOperationException($"That monitor isn't showing its {e.Type} right now.");
        return (d, e, wall, WeProject.Key(e.Path!));
    }

    static JsonNode Answer(string json)
    {
        var n = JsonNode.Parse(json) as JsonObject ?? throw new InvalidOperationException("The scene gave no answer.");
        if (n["error"] is JsonNode err) throw new InvalidOperationException(err.ToString());
        n.Remove("t"); n.Remove("id");
        return n;
    }

    /// <summary>What the editor starts from: the scene's info and picture (from the page), the wallpaper's saved
    /// widget list, and whether a song server is set.</summary>
    async Task<object?> TextZonesAsync(string device)
    {
        var (_, e, wall, folder) = TextTarget(device);
        var info = Answer(await wall.EditorAsync(new JsonObject { ["t"] = "editor", ["cmd"] = "info" }));
        var item = library.FindByPath(e.Path, e.Properties);
        return new
        {
            title = item?.Title ?? folder, folder, path = e.Path, info,
            list = config.SceneWidgetsFor(folder) is { } raw ? JsonNode.Parse(raw) : new JsonArray(),
            song = SongDto(),
            keywords = LyricKeywords.For(config), defaultKeywords = LyricKeywords.Default,
        };
    }

    static JsonArray ZoneList(JsonElement args)
    {
        var list = new JsonArray();
        if (args.TryGetProperty("zones", out var z) && z.ValueKind == JsonValueKind.Array)
            foreach (var x in z.EnumerateArray().Take(12))
                if (x.ValueKind == JsonValueKind.Object && x.TryGetProperty("widget", out var w) && w.GetString() == "zone") list.Add(JsonNode.Parse(x.GetRawText()));
        return list;
    }

    // The text editor's last {t:"zones"} per wallpaper, and the wallpapers loading a draft (since when).
    readonly Dictionary<WallpaperWindow, string> editorLast = new();
    readonly Dictionary<WallpaperWindow, DateTime> draftLoading = new();
    readonly Dictionary<WallpaperWindow, JsonArray> editorKeywords = new(); // the editor's unsaved keywords per wallpaper

    /// <summary>Shows zones on the wallpaper while editing (not saved). When the running scene can't show them (no layer
    /// at that depth yet, a new font file, or only older widget entries), it is loaded again with them as a draft;
    /// meanwhile changes wait, and the scene gets the latest once it is up. Answers {reloading}.</summary>
    async Task<object?> TextZonesApplyAsync(string device, JsonElement args)
    {
        var (_, _, wall, folder) = TextTarget(device);
        var zones = ZoneList(args);
        var msg = new JsonObject { ["t"] = "zones", ["zones"] = zones };
        foreach (var k in new[] { "editing", "demo" })
            if (args.TryGetProperty(k, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False) msg[k] = v.GetBoolean();
        editorLast[wall] = msg.ToJsonString();
        if (args.TryGetProperty("keywords", out var kw))
        {
            var list = LyricKeywords.Clean(kw);
            if (!editorKeywords.TryGetValue(wall, out var had) || had.ToJsonString() != list.ToJsonString())
            { editorKeywords[wall] = list; wall.Post(LyricKeywords.Message(list)); }
        }
        if (draftLoading.TryGetValue(wall, out var since) && DateTime.UtcNow - since < TimeSpan.FromSeconds(30)) return new { reloading = true };
        draftLoading.Remove(wall);
        var r = Answer(await wall.EditorAsync((JsonObject)msg.DeepClone()));
        if (r["reload"]?.GetValue<bool>() != true) return new { reloading = false };
        wall.DraftWidgets = (WeProject.Key(wall.Config.Path!), zones.ToJsonString());
        draftLoading[wall] = DateTime.UtcNow;
        wall.ReloadContent("text editor draft");
        UpdateInputRegistration(); // a video with text areas takes the sound too
        return new { reloading = true };
    }

    /// <summary>Saves the zones as the wallpaper's widget list (replacing older widget entries; the first time, the
    /// config is copied to config.json.before-text-zones), and loads the scene again when they need it.</summary>
    async Task<object?> TextZonesSaveAsync(string device, JsonElement args)
    {
        var (d, _, wall, folder) = TextTarget(device);
        var zones = ZoneList(args);
        var before = config.SceneWidgetsFor(folder);
        bool hadOld = before != null && JsonNode.Parse(before) is JsonArray old && old.Any(x => x?["widget"]?.ToString() != "zone");
        var backup = configPath + ".before-text-zones";
        if (hadOld && !File.Exists(backup) && File.Exists(configPath)) File.Copy(configPath, backup);
        var map = config.SceneWidgets != null ? new Dictionary<string, JsonElement>(config.SceneWidgets, StringComparer.OrdinalIgnoreCase) : new(StringComparer.OrdinalIgnoreCase);
        if (zones.Count > 0) map[folder] = JsonSerializer.Deserialize<JsonElement>(zones.ToJsonString()); else map.Remove(folder);
        config.SceneWidgets = map.Count > 0 ? map : null;
        editorKeywords.Remove(wall);
        if (args.TryGetProperty("keywords", out var kw))
        {
            // The starter set unchanged stays "left out", so a later version's starter set applies.
            var list = LyricKeywords.Clean(kw);
            config.LyricKeywords = list.ToJsonString() == LyricKeywords.DefaultCleaned ? null : JsonSerializer.Deserialize<JsonElement>(list.ToJsonString());
        }
        var kwMsg = LyricKeywords.Message(LyricKeywords.For(config));
        foreach (var w in walls) if (w.HasSceneWidgets) w.Post(kwMsg);
        settingsSave.Stop();
        config.Save(configPath);
        ConfigureSong();
        // Running a draft: it has the zones' layers already, unless it was loaded with others.
        bool draft = wall.DraftWidgets != null;
        wall.DraftWidgets = null; editorLast.Remove(wall); draftLoading.Remove(wall);
        bool reload = (!draft && hadOld) || !wall.HasSceneWidgets || zones.Count == 0;
        if (!reload)
        {
            var r = Answer(await wall.EditorAsync(new JsonObject { ["t"] = "zones", ["zones"] = zones.DeepClone(), ["editing"] = false, ["demo"] = false }));
            reload = r["reload"]?.GetValue<bool>() == true;
        }
        if (reload) { wall.ReloadContent("text zones"); UpdateInputRegistration(); }
        Log.Write($"menu: {d.Model} text zones saved ({zones.Count}){(reload ? ", scene reloaded" : "")}");
        return new { saved = zones.Count, reloaded = reload };
    }

    /// <summary>The menu closed with the text editor still open (its window shut, not Cancel): each wallpaper it was
    /// showing unsaved areas on (outlines, made-up lyrics, a draft load, its keywords) shows its saved ones again.</summary>
    async Task CloseEditorsAsync()
    {
        var open = editorLast.Keys.Concat(draftLoading.Keys).Concat(editorKeywords.Keys)
            .Concat(walls.Where(w => w.DraftWidgets != null)).Distinct().ToList();
        foreach (var w in open)
        {
            try { await TextZonesCloseAsync(w.Display.DeviceName); }
            catch (Exception ex) { Log.Write($"menu: closing the text editor on {w.Display.DeviceName}: {ex.Message}"); }
        }
    }

    /// <summary>Leaving the editor without saving: the wallpaper shows its saved zones again.</summary>
    async Task<object?> TextZonesCloseAsync(string device)
    {
        var (_, _, wall, folder) = TextTarget(device);
        var saved = config.SceneWidgetsFor(folder) is { } raw && JsonNode.Parse(raw) is JsonArray a ? a : new JsonArray();
        var zones = new JsonArray(saved.Where(x => x?["widget"]?.ToString() == "zone").Select(x => x!.DeepClone()).ToArray());
        editorLast.Remove(wall); draftLoading.Remove(wall);
        if (editorKeywords.Remove(wall)) wall.Post(LyricKeywords.Message(LyricKeywords.For(config)));
        if (wall.DraftWidgets != null) { wall.DraftWidgets = null; wall.ReloadContent("text editor closed"); UpdateInputRegistration(); return null; }
        try { await wall.EditorAsync(new JsonObject { ["t"] = "zones", ["zones"] = zones, ["editing"] = false, ["demo"] = false }, 5000); } catch (Exception ex) { Log.Write($"menu: text zones close: {ex.Message}"); }
        return null;
    }

    // ---------------------------------------------------------------- program settings

    object ProgramDto()
    {
        string? title = null, artist = null; int state = 0;
        try
        {
            using var doc = JsonDocument.Parse(nowPlaying.Current);
            var r = doc.RootElement;
            title = r.GetProperty("title").GetString(); artist = r.GetProperty("artist").GetString(); state = r.GetProperty("state").GetInt32();
        }
        catch { }
        return new
        {
            defaultFps = config.DefaultFps,
            quality = new
            {
                antiAliasing = config.Quality?.AntiAliasing ?? "off", particles = config.Quality?.Particles ?? "high", postProcessing = config.Quality?.PostProcessing ?? "high",
            },
            pauseWhenFullscreen = config.PauseWhenFullscreen,
            pauseWhenMaximized = config.PauseWhenMaximized,
            pauseWhenOtherAppFocused = config.PauseWhenOtherAppFocused,
            audio = new
            {
                muted = config.Audio?.Muted ?? false, volume = config.Audio?.Volume ?? 100, device = config.Audio?.Device,
                source = config.Audio?.Source, spotifyOnlyWorks = ProcessLoopback.Supported,
                devices = AudioSpectrum.Outputs().Select(o => new { id = o.Id, name = o.Name }),
            },
            nowPlaying = config.NowPlaying,
            muteWhenOtherSound = config.MuteWhenOtherSound,
            otherSound = config.MuteWhenOtherSound ? otherSound.Playing : null,
            otherSoundWatching = otherSound.Running,
            library = new
            {
                custom = config.LibraryFolders != null,
                folders = library.Roots.Select((r, i) => new { path = r, name = Library.SourceName(r), exists = Directory.Exists(r), count = library.CountIn(i) }),
            },
            startup = Program.StartupState() is var st ? new { on = st.On, other = st.Other } : null,
            restartAfterCrash = config.RestartAfterCrash,
            update = UpdateDto(),
            playing = config.NowPlaying && nowPlaying.Running && !string.IsNullOrEmpty(title) ? new { title, artist, state } : null,
            idle = new { minutes = config.Idle?.Minutes ?? 10, action = config.Idle?.Action ?? "keep", away = pause.Away },
            oled = Displays.Enumerate() is var ds ? ds.Select(d => new { match = Displays.MatchFor(d, ds), label = MonitorLabel(d), on = config.IsOled(d) }).ToList() : null,
            schedule = ScheduleDto(),
            api = new { on = config.Api is { Enabled: true }, port = config.Api?.Port ?? 7650, key = config.Api?.Key, error = apiError, listening = apiListeners.Count > 0 },
            song = SongDto(),
            pages = PagesDto(),
        };
    }

    /// <summary>Lets songs in as the config says: the extension's port and a song server, whether or not any scene has
    /// text areas yet (so the first song is there when one is added); LRCLIB lookups on or off.</summary>
    void ConfigureSong()
    {
        songFeed.Lookups = config.LyricsLookups;
        songFeed.Configure(config.SongServer, config.SongPort);
        songFeed.SetTranslation(config.TranslateLyrics ? config.TranslateTo : null, config.DeepLKey, config.TranslateAs);
    }

    object PersonalityDto() => new { mode = config.LyricPersonality, influence = config.LyricInfluence, learning = config.LyricLearning };
    string PersonalityMessage() => JsonSerializer.Serialize(new { t = "personality", settings = PersonalityDto() });

    /// <summary>It gets the song playing: for its text areas, or for a song's own scene.</summary>
    bool TakesSong(WallpaperWindow w) => w.HasSceneWidgets || (config.SongScenes && w.CanShowSongScene);
    string SongSceneMessage() => JsonSerializer.Serialize(new { t = "songscene", on = config.SongScenes, soft = config.SongScenesSoft });

    // Only the wallpaper knows the song's local memory. Ask while the drawer is open, using the
    // same request and reply path as the text editor. No song title or lyrics need to travel back.
    async Task<JsonNode?> LyricProfileAsync(string forget)
    {
        var targets = walls.Where(w => w.HasSceneWidgets && w.Config.Type is "scene" or "video").ToArray();
        var replies = await Task.WhenAll(targets.Select(async wall =>
        {
            var message = new JsonObject { ["t"] = "editor", ["cmd"] = "lyricprofile", ["forget"] = forget };
            try { return Answer(await wall.EditorAsync(message, 1500)); }
            catch (Exception ex) when (ex is TimeoutException or InvalidOperationException) { return null; }
        }));
        return replies.FirstOrDefault(r => r?["listening"]?.GetValue<bool>() == true)
            ?? replies.FirstOrDefault(r => r?["key"] != null) ?? replies.FirstOrDefault(r => r != null);
    }

    object SongDto() => new
    {
        personality = PersonalityDto(),
        on = config.SongPort > 0, port = config.SongPort, listening = songFeed.Listening > 0,
        heardSecondsAgo = songFeed.LastHeard is { } t ? (int?)Math.Max(0, (DateTime.UtcNow - t).TotalSeconds) : null,
        lookups = config.LyricsLookups, server = config.SongServer, scenes = config.SongScenes, scenesSoft = config.SongScenesSoft,
        spicetify = SpicetifyDto(),
        // (the DeepL key itself never goes out: only whether there is one)
        translate = new
        {
            on = config.TranslateLyrics, to = config.TranslateTo, how = config.TranslateAs, deepl = config.DeepLKey != null, note = songFeed.TranslateNote, songs = songFeed.Translated,
            languages = Translator.Targets.Select(t => new { code = t.Code, name = t.Name }),
        },
    };

    /// <summary>Each monitor with the web page it shows, if any (a page drawn over the monitor's wallpaper).</summary>
    object PagesDto()
    {
        var displays = Displays.Enumerate();
        var pairs = Displays.Assign(config.Monitors, displays, log: false);
        return displays.Select(d => new
        {
            device = d.DeviceName, label = MonitorLabel(d),
            url = pairs.FirstOrDefault(p => p.Display.DeviceName == d.DeviceName).Config is { Type: "web" } e ? e.Url : null,
        }).ToList();
    }

    /// <summary>
    /// Shows a web page on a monitor (url), or takes it away (empty). The wallpaper the monitor shows goes behind the
    /// page as its background, and comes back as the monitor's own when the page goes; a playlist keeps playing either
    /// way. The config is saved first, then only that monitor is rebuilt.
    /// </summary>
    async Task<object?> SetPageAsync(string device, string url)
    {
        url = url.Trim();
        if (url.Length > 0 && !(Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https"))
            throw new InvalidOperationException("That isn't a web address (it should start with http:// or https://).");
        var d = FindDisplay(device);
        SyncPlaylists();
        var next = config.Clone();
        var e = EntryFor(next, d);
        if (url.Length > 0)
        {
            if (e == null)
            {
                var displays = Displays.Enumerate();
                var match = d.Model.Length > 0 && displays.Count(x => x.Model == d.Model) == 1 ? d.Model : d.DeviceName.TrimStart('\\', '.');
                next.Monitors.Add(new MonitorConfig { Match = match, Type = "web", Url = url });
            }
            else if (e.Type == "web") { e.Url = url; e.HealthUrl = null; }
            else
            {
                e.Background = new MonitorConfig { Type = e.Type, Path = e.Path, Properties = e.Properties, Fps = e.Fps, Volume = e.Volume, Picture = e.Picture };
                e.Type = "web"; e.Url = url; e.HealthUrl = null; e.Path = null; e.Properties = null; e.Fps = null; e.Volume = null; e.Picture = null;
            }
        }
        else if (e is { Type: "web" })
        {
            if (e.Background is { } b)
            {
                e.Type = b.Type; e.Path = b.Path; e.Properties = b.Properties; e.Fps = b.Fps; e.Volume = b.Volume; e.Picture = b.Picture;
                e.Url = null; e.HealthUrl = null; e.Background = null;
            }
            else next.Monitors.Remove(e);
        }
        else return PagesDto();
        settingsSave.Stop();
        next.Save(configPath);
        config = next;
        Log.Write($"menu: {d.Model} {(url.Length > 0 ? "shows a web page" : "web page removed")}");
        await SwapWallAsync(d);
        menu?.Push("state", State()); // the monitors at the top of the menu show the page too
        return PagesDto();
    }

    /// <summary>The scene or video a wall shows (a web page's background), for program-wide changes.</summary>
    static MonitorConfig? SoundTarget(WallpaperWindow w) => w.Config.Type == "web" ? w.Config.Background : w.Config;

    /// <summary>
    /// args: any of {defaultFps, quality: {antiAliasing, particles, postProcessing}, pauseWhenFullscreen,
    /// pauseWhenMaximized, pauseWhenOtherAppFocused, audio: {muted, volume, device ("" = default output)}, nowPlaying}. Each is checked, written
    /// into the running config and applied to the running wallpapers; the file is saved shortly after.
    /// </summary>
    async Task<object?> SetProgramAsync(JsonElement a)
    {
        if (rebuilding) throw new InvalidOperationException("The host is rebuilding; try again in a moment.");
        bool Has(string n, JsonValueKind k) => a.TryGetProperty(n, out var v) && (v.ValueKind == k || (k == JsonValueKind.True && v.ValueKind == JsonValueKind.False));
        var changes = new List<string>();

        if (a.TryGetProperty("defaultFps", out var fe) && fe.TryGetInt32(out var fps))
        {
            config.DefaultFps = Math.Clamp(fps, 5, 240);
            foreach (var w in walls)
                if (SoundTarget(w) is { Type: "scene", Fps: null }) await w.ApplySettingsAsync(new JsonObject { ["t"] = "settings", ["fps"] = config.DefaultFps }.ToJsonString());
            changes.Add($"default fps {config.DefaultFps}");
        }
        if (a.TryGetProperty("quality", out var qe) && qe.ValueKind == JsonValueKind.Object)
        {
            string? Q(string n, string? cur) => qe.TryGetProperty(n, out var x) && x.ValueKind == JsonValueKind.String ? x.GetString() : cur;
            var q = config.Quality;
            var next = new QualityConfig { AntiAliasing = Q("antiAliasing", q?.AntiAliasing), Particles = Q("particles", q?.Particles), PostProcessing = Q("postProcessing", q?.PostProcessing) };
            bool ok(string? v, string[] allowed) => v == null || allowed.Contains(v);
            if (!ok(next.AntiAliasing, QualityConfig.AntiAliasingValues) || !ok(next.Particles, QualityConfig.LevelValues) || !ok(next.PostProcessing, QualityConfig.LevelValues))
                throw new InvalidOperationException("That quality setting isn't one of the choices.");
            config.Quality = QualityConfig.Clean(next);
            var full = new JsonObject
            {
                ["antiAliasing"] = config.Quality?.AntiAliasing ?? "off", ["particles"] = config.Quality?.Particles ?? "high", ["postProcessing"] = config.Quality?.PostProcessing ?? "high",
            };
            foreach (var w in walls)
                if (SoundTarget(w) is { Type: "scene" }) await w.ApplySettingsAsync(new JsonObject { ["t"] = "settings", ["quality"] = full.DeepClone() }.ToJsonString());
            changes.Add($"quality {full.ToJsonString()}");
        }
        if (Has("startup", JsonValueKind.True))
        {
            bool on = a.GetProperty("startup").GetBoolean();
            Program.SetStartup(on);
            changes.Add($"start with Windows {(on ? "on" : "off")}");
        }
        if (Has("restartAfterCrash", JsonValueKind.True))
        {
            config.RestartAfterCrash = a.GetProperty("restartAfterCrash").GetBoolean();
            Watchdog.Ensure(config.RestartAfterCrash, Program.Args);
            changes.Add($"restart after a crash {(config.RestartAfterCrash ? "on" : "off")}");
        }
        if (Has("checkForUpdates", JsonValueKind.True))
        {
            config.CheckForUpdates = a.GetProperty("checkForUpdates").GetBoolean();
            changes.Add($"check for updates {(config.CheckForUpdates ? "on" : "off")}");
        }
        if (Has("autoUpdate", JsonValueKind.True))
        {
            config.AutoUpdate = a.GetProperty("autoUpdate").GetBoolean();
            changes.Add($"update by itself at start {(config.AutoUpdate ? "on" : "off")}");
        }
        bool pauseChanged = false;
        if (Has("pauseWhenFullscreen", JsonValueKind.True)) { config.PauseWhenFullscreen = a.GetProperty("pauseWhenFullscreen").GetBoolean(); pauseChanged = true; }
        if (Has("pauseWhenMaximized", JsonValueKind.True)) { config.PauseWhenMaximized = a.GetProperty("pauseWhenMaximized").GetBoolean(); pauseChanged = true; }
        if (Has("pauseWhenOtherAppFocused", JsonValueKind.True)) { config.PauseWhenOtherAppFocused = a.GetProperty("pauseWhenOtherAppFocused").GetBoolean(); pauseChanged = true; }
        if (pauseChanged) { changes.Add($"pause fullscreen={config.PauseWhenFullscreen} maximized={config.PauseWhenMaximized} focus={config.PauseWhenOtherAppFocused}"); await pause.EvaluateAsync(); }

        if (a.TryGetProperty("audio", out var ae) && ae.ValueKind == JsonValueKind.Object)
        {
            var cur = config.Audio ?? new AudioConfig();
            var next = new AudioConfig { Muted = cur.Muted, Volume = cur.Volume, Device = cur.Device, Source = cur.Source };
            if (ae.TryGetProperty("muted", out var m) && m.ValueKind is JsonValueKind.True or JsonValueKind.False) next.Muted = m.GetBoolean();
            if (ae.TryGetProperty("volume", out var v) && v.TryGetInt32(out var vol)) next.Volume = Math.Clamp(vol, 0, 100);
            bool deviceChanged = false;
            if (ae.TryGetProperty("device", out var de) && de.ValueKind is JsonValueKind.String or JsonValueKind.Null)
            {
                var id = de.ValueKind == JsonValueKind.Null ? null : de.GetString();
                if (string.IsNullOrEmpty(id)) id = null;
                else if (!AudioSpectrum.Outputs().Any(o => o.Id == id)) throw new InvalidOperationException("That sound device isn't connected.");
                deviceChanged = id != cur.Device;
                next.Device = id;
            }
            if (ae.TryGetProperty("source", out var so) && so.ValueKind is JsonValueKind.String or JsonValueKind.Null)
            {
                var src = so.ValueKind == JsonValueKind.Null ? null : so.GetString();
                if (!string.IsNullOrEmpty(src) && src is not ("spotify" or "output")) throw new InvalidOperationException("Unknown sound source.");
                next.Source = string.IsNullOrEmpty(src) ? null : src;
                deviceChanged |= next.Source != cur.Source;
            }
            config.Audio = AudioConfig.Clean(next);
            if (deviceChanged) audio.SetDevice(config.Audio?.Device, config.Audio?.Hear ?? AudioSpectrum.Source.Auto);
            await ApplyVolumesAsync();
            changes.Add($"audio muted={config.Audio?.Muted ?? false} volume={config.Audio?.Volume ?? 100} device={(config.Audio?.Device == null ? "default" : "chosen")} source={config.Audio?.Source ?? "auto"}");
        }
        if (Has("muteWhenOtherSound", JsonValueKind.True) && a.GetProperty("muteWhenOtherSound").GetBoolean() != config.MuteWhenOtherSound)
        {
            config.MuteWhenOtherSound = a.GetProperty("muteWhenOtherSound").GetBoolean();
            UpdateOtherSound();
            config.OtherSoundPlaying = otherSound.Playing != null;
            await ApplyVolumesAsync();
            changes.Add($"mute when other sound {(config.MuteWhenOtherSound ? "on" : "off")}");
        }
        if (Has("nowPlaying", JsonValueKind.True) && a.GetProperty("nowPlaying").GetBoolean() != config.NowPlaying)
        {
            config.NowPlaying = a.GetProperty("nowPlaying").GetBoolean();
            if (config.NowPlaying) await nowPlaying.StartAsync(); else nowPlaying.Stop();
            // Scenes take their media source when they load: reload the ones that have a scene.
            foreach (var w in walls.Where(w => w.NeedsAudio).ToList()) { await w.RefreshBridgeAsync(); w.ReloadContent("Now Playing switched"); }
            changes.Add($"now playing {(config.NowPlaying ? "on" : "off")}");
        }
        if (a.TryGetProperty("libraryFolders", out var lf) && lf.ValueKind is JsonValueKind.Array or JsonValueKind.Null)
        {
            // null: Wallpaper Engine's folders. A list: those folders, in that order; a new one must exist (one already
            // listed may be missing, e.g. an unplugged drive, and stays until removed).
            var defaults = Library.DefaultRoots(config.WallpaperEngineDir).Select(Path.GetFullPath).ToList();
            List<string> next;
            if (lf.ValueKind == JsonValueKind.Null) next = defaults;
            else
            {
                next = new();
                foreach (var e in lf.EnumerateArray())
                {
                    var p = e.ValueKind == JsonValueKind.String ? e.GetString() : null;
                    if (string.IsNullOrWhiteSpace(p) || !Path.IsPathFullyQualified(p)) throw new InvalidOperationException("That isn't a full folder path.");
                    var full = Path.GetFullPath(p).TrimEnd('\\');
                    if (full.Length == 2) full += "\\"; // "D:" -> "D:\"
                    if (!Directory.Exists(full) && !library.Roots.Contains(full, StringComparer.OrdinalIgnoreCase))
                        throw new InvalidOperationException($"There's no folder at {full}.");
                    if (!next.Contains(full, StringComparer.OrdinalIgnoreCase)) next.Add(full);
                }
            }
            config.LibraryFolders = next.SequenceEqual(defaults, StringComparer.OrdinalIgnoreCase) ? null : next;
            await Task.Run(() => library.SetRoots(next));
            changes.Add($"library folders {(config.LibraryFolders == null ? "Wallpaper Engine's" : string.Join(" | ", next))}");
        }
        if (a.TryGetProperty("idle", out var ie) && ie.ValueKind == JsonValueKind.Object)
        {
            var next = new IdleConfig { Minutes = config.Idle?.Minutes ?? 10, Action = config.Idle?.Action ?? "keep" };
            if (ie.TryGetProperty("minutes", out var mi) && mi.TryGetInt32(out var mins)) next.Minutes = mins;
            if (ie.TryGetProperty("action", out var ac) && ac.GetString() is { } act)
                next.Action = IdleConfig.Actions.Contains(act) ? act : throw new InvalidOperationException("That isn't one of the choices.");
            config.Idle = IdleConfig.Clean(next);
            changes.Add($"away after {config.Idle?.Minutes ?? 10} min: {config.Idle?.Action ?? "keep"}");
            await pause.EvaluateAsync();
        }
        if (a.TryGetProperty("oled", out var oe) && oe.ValueKind == JsonValueKind.Object && oe.TryGetProperty("match", out var om) && om.GetString() is { Length: > 0 } match
            && oe.TryGetProperty("on", out var oo) && oo.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            var list = (config.Oled ?? new()).Where(k => !k.Equals(match, StringComparison.OrdinalIgnoreCase)).ToList();
            if (oo.GetBoolean()) list.Add(match);
            config.Oled = list.Count == 0 ? null : list;
            changes.Add($"OLED {match} {(oo.GetBoolean() ? "on" : "off")}");
            await pause.EvaluateAsync();
        }
        if (a.TryGetProperty("schedule", out var se) && se.ValueKind == JsonValueKind.Array)
        {
            SetSchedule(se);
            changes.Add($"schedule: {(config.Schedule == null ? "none" : string.Join(", ", config.Schedule.Select(r => $"{r.At} {r.Days} {r.Monitor} {(r.Off ? "off" : r.Playlist)}")))}");
        }
        if (a.TryGetProperty("api", out var ape) && ape.ValueKind is JsonValueKind.True or JsonValueKind.False or JsonValueKind.String)
        {
            if (ape.ValueKind == JsonValueKind.String && ape.GetString() == "newkey")
            {
                if (config.Api is not { Enabled: true }) throw new InvalidOperationException("The control API is off.");
                config.Api.Key = ApiConfig.NewKey();
                changes.Add("api: new key");
            }
            else if (ape.ValueKind != JsonValueKind.String)
            {
                config.Api ??= ApiConfig.Clean(new ApiConfig())!;
                config.Api.Enabled = ape.GetBoolean();
                UpdateApi();
                changes.Add($"api {(config.Api.Enabled ? "on" : "off")}");
            }
        }
        if (a.TryGetProperty("personality", out var visual) && visual.ValueKind == JsonValueKind.Object)
        {
            if (visual.TryGetProperty("mode", out var mode) && mode.ValueKind == JsonValueKind.String)
                config.LyricPersonality = HostConfig.PersonalityMode(mode.GetString());
            if (visual.TryGetProperty("influence", out var strength) && strength.ValueKind == JsonValueKind.Number && strength.TryGetInt32(out int percent))
                config.LyricInfluence = Math.Clamp(percent, 0, 100);
            if (visual.TryGetProperty("learning", out var learning) && learning.ValueKind is JsonValueKind.True or JsonValueKind.False)
                config.LyricLearning = learning.GetBoolean();
            var message = PersonalityMessage();
            foreach (var wall in walls) if (wall.HasSceneWidgets) wall.Post(message);
        }
        if (a.TryGetProperty("song", out var sg) && sg.ValueKind == JsonValueKind.Object)
        {
            // on: the extension's port (the default one when switched on); lookups: LRCLIB; server: a URL, "" = none.
            if (sg.TryGetProperty("on", out var on) && on.ValueKind is JsonValueKind.True or JsonValueKind.False)
                config.SongPort = on.GetBoolean() ? (config.SongPort > 0 ? config.SongPort : 7651) : 0;
            if (sg.TryGetProperty("lookups", out var lk) && lk.ValueKind is JsonValueKind.True or JsonValueKind.False)
                config.LyricsLookups = lk.GetBoolean();
            // scenes: songs with a scene of their own show it; scenesSoft: with softer flashes
            bool scenes = false;
            if (sg.TryGetProperty("scenes", out var sc) && sc.ValueKind is JsonValueKind.True or JsonValueKind.False) { config.SongScenes = sc.GetBoolean(); scenes = true; }
            if (sg.TryGetProperty("scenesSoft", out var ss) && ss.ValueKind is JsonValueKind.True or JsonValueKind.False) { config.SongScenesSoft = ss.GetBoolean(); scenes = true; }
            if (scenes)
                foreach (var wall in walls.Where(x => x.CanShowSongScene)) { wall.Post(SongSceneMessage()); if (config.SongScenes && !wall.Paused) songFeed.SendTo(wall); }
            // translate: subtitles on or off; translateTo: their language; deeplKey: a DeepL key, "" = none (Google)
            if (sg.TryGetProperty("translate", out var tr) && tr.ValueKind is JsonValueKind.True or JsonValueKind.False)
                config.TranslateLyrics = tr.GetBoolean();
            if (sg.TryGetProperty("translateAs", out var ta) && ta.ValueKind == JsonValueKind.String)
                config.TranslateAs = ta.GetString() is "words" or "line" ? ta.GetString()! : throw new InvalidOperationException("translateAs is \"words\" or \"line\".");
            if (sg.TryGetProperty("translateTo", out var tt) && tt.ValueKind == JsonValueKind.String)
                config.TranslateTo = Translator.IsTarget(tt.GetString()) ? tt.GetString()! : throw new InvalidOperationException("That language isn't offered.");
            if (sg.TryGetProperty("deeplKey", out var dk) && dk.ValueKind is JsonValueKind.String or JsonValueKind.Null)
            {
                var k = (dk.ValueKind == JsonValueKind.Null ? "" : dk.GetString() ?? "").Trim();
                if (k.Length > 0 && !System.Text.RegularExpressions.Regex.IsMatch(k, @"^[A-Za-z0-9-]{20,}(:fx)?$"))
                    throw new InvalidOperationException("That doesn't look like a DeepL key (it looks like 1a2b3c4d-…:fx).");
                config.DeepLKey = k.Length > 0 ? k : null;
            }
            if (sg.TryGetProperty("server", out var sv) && sv.ValueKind is JsonValueKind.String or JsonValueKind.Null)
            {
                var url = (sv.ValueKind == JsonValueKind.Null ? "" : sv.GetString() ?? "").Trim().TrimEnd('/');
                if (url.Length > 0 && !(Uri.TryCreate(url, UriKind.Absolute, out var su) && su.Scheme is "http" or "https"))
                    throw new InvalidOperationException("That isn't a web address (it should start with http:// or https://).");
                config.SongServer = url.Length > 0 ? url : null;
            }
            ConfigureSong();
            changes.Add($"songs from Spotify {(config.SongPort > 0 ? "on" : "off")}; lyrics lookups {(config.LyricsLookups ? "on" : "off")}; song server {(config.SongServer != null ? "set" : "none")}; song scenes {(config.SongScenes ? config.SongScenesSoft ? "on, soft" : "on" : "off")}; " +
                $"translations {(config.TranslateLyrics ? $"into {config.TranslateTo} by {(config.DeepLKey != null ? "DeepL" : "Google")}, {config.TranslateAs}" : "off")}");
        }
        if (changes.Count > 0) Log.Write($"menu: program settings: {string.Join("; ", changes)}");
        settingsSave.Stop(); settingsSave.Start();
        return ProgramDto();
    }

    /// <summary>Sends every scene and video wallpaper the volume it should play at now.</summary>
    async Task ApplyVolumesAsync()
    {
        foreach (var w in walls.ToList())
            if (SoundTarget(w) is { Type: "scene" or "video" } t)
                await w.ApplySettingsAsync(new JsonObject { ["t"] = "settings", ["volume"] = config.VolumeFor(t) }.ToJsonString());
    }

    /// <summary>Runs the other-sound watcher only while it can matter: the option is on and some wallpaper has sound
    /// (its own volume, under a master volume that isn't muted or 0). Checked on every watchdog tick.</summary>
    void UpdateOtherSound()
    {
        bool want = config.MuteWhenOtherSound && config.Audio is not { Muted: true } && (config.Audio?.Volume ?? 100) > 0
            && walls.Any(w => SoundTarget(w) is { Type: "scene" or "video", Volume: > 0 });
        if (want && !otherSound.Running) otherSound.Start();
        else if (!want && otherSound.Running) otherSound.Stop();
    }

    /// <summary>Another program started or stopped making sound ("muteWhenOtherSound").</summary>
    async void OnOtherSound(string? who)
    {
        if (closing) return;
        bool was = config.OtherSoundPlaying;
        config.OtherSoundPlaying = who != null;
        if (!config.MuteWhenOtherSound || was == config.OtherSoundPlaying) return; // off, or only the name changed
        // The name is a best guess: a program recording the output sounds exactly like what it records.
        Log.Write(who != null ? $"other sound: heard (likely {who}); wallpapers muted" : "other sound: quiet; wallpapers' sound back");
        try { await ApplyVolumesAsync(); } catch (Exception ex) { Log.Write($"other sound: {ex.Message}"); }
    }

    /// <summary>Writes pending settings changes now (timer, menu closed, host exiting, before "Reload config").</summary>
    void FlushSettings()
    {
        if (!settingsSave.Enabled) return;
        settingsSave.Stop();
        SyncPlaylists();
        try { config.Save(configPath); Log.Write("menu: settings saved"); }
        catch (Exception ex)
        {
            Log.Write($"menu: settings not saved: {ex.Message}");
            menu?.Push("error", $"Couldn't save the settings: {ex.Message}");
        }
    }

    static void Shell(string path)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); } catch (Exception ex) { Log.Write($"open {path}: {ex.Message}"); }
    }

    /// <summary>The app's icon (app.ico, embedded): at one size (the tray's), or every size (a window's).</summary>
    static Icon AppIcon(Size? size = null)
    {
        using var s = typeof(HostController).Assembly.GetManifestResourceStream("app.ico")!;
        return size is { } z ? new Icon(s, z) : new Icon(s);
    }
    readonly Icon windowIcon = AppIcon();

    // ---------------------------------------------------------------- shutdown

    // Stop the watchdog before the wallpapers are torn down, or it sees them "orphaned" and rebuilds during exit.
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true; watchdog.Stop(); displayDebounce.Stop(); updateTimer.Stop(); spicetifyTimer.Stop();
        StopApi();
        FlushSettings();
        Log.Write($"exit; input stats: moves={input.Moves} clicks={input.Clicks} iconClicks={input.IconClicks} wheels={input.Wheels}");
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        input.SetActive(Handle, false);
        pause.Dispose();
        audioTimer.Stop();
        playlistTimer.Stop();
        audio.Dispose();
        nowPlaying.Dispose();
        songFeed.Dispose();
        otherSound.Dispose();
        menu?.Close();
        library.Dispose();
        DisposeWalls();
        icons.Dispose();
        tray.Visible = false; tray.Dispose();
        base.OnFormClosed(e);
    }
}
