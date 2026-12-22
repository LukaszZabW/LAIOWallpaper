using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// One monitor's wallpaper: a borderless form holding a WebView2, re-parented behind the desktop icons.
/// "web" monitors show a remote page (a dashboard such as Trakt Revampt's) with an offline page while the server is unreachable;
/// "video" monitors show a local video file through a local page;
/// "scene" monitors render a Wallpaper Engine scene with WebWallGL (web/vendor/webwallgl) in a local page.
/// </summary>
internal sealed class WallpaperWindow : Form
{
    public const string AppHost = "host.laiowallpaper.example";
    const string MediaHost = "media.laiowallpaper.example";
    /// <summary>Scene monitors load scene.html from here, a host NOT mapped to a folder: WebWallGL asks for WE's shared
    /// assets on the page's own origin (/api/local-assets), and on a folder-mapped host WebView2 answers such requests
    /// from the folder (404) before WebResourceRequested sees them.</summary>
    const string SceneHost = "scene.laiowallpaper.example";
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(3) };

    public readonly MonitorConfig Config;
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)] public Display Display { get; private set; }
    public readonly WebView2 View;
    public bool ForwardsInput => Config.Input ?? Config.Type is "web" or "scene";
    /// <summary>Shows a scene (on its own or as a web page's background), so it gets the audio spectrum.</summary>
    public bool NeedsAudio => Config.Type == "scene" || Config.Background?.Type == "scene" || (Config.Type == "video" && HasSceneWidgets);
    /// <summary>A scene page asked for the current media ("hello") or pressed a media button ("playPause", ...).</summary>
    public event Action<WallpaperWindow, string>? MediaRequest;
    /// <summary>The scene or video page asked for its lyrics' words translated, each on its own ({t:"song", cmd:"gloss"}).</summary>
    public event Action<WallpaperWindow, string[]>? GlossRequest;
    /// <summary>The scene or video page asked for the song playing now ({t:"song", cmd:"hello"}).</summary>
    public event Action<WallpaperWindow>? SongRequest;
    string? widgetsJson;
    /// <summary>This wallpaper is a scene with scene widgets (it gets the song feed).</summary>
    public bool HasSceneWidgets => widgetsJson != null;
    /// <summary>A song's own scene can cover this wallpaper (web/songscene/overlay.js, in the scene and video pages).</summary>
    public bool CanShowSongScene => Config.Type is "scene" or "video";
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)] public bool Paused { get; private set; }

    /// <summary>Raised when the shared browser process died; the controller must rebuild everything with a new environment.</summary>
    public event Action<WallpaperWindow>? BrowserProcessDied;

    readonly HostConfig host;
    readonly Uri? target, health;
    readonly System.Windows.Forms.Timer probeTimer = new();
    bool targetShown, navigatingTarget, expectTargetStart, wasDown, probing, disposed;
    ulong targetNavId; // NavigationId of the current load of the target, so a cancelled offline-page load isn't mistaken for it
    int failures;
    long lastExternalOpen;

    public WallpaperWindow(MonitorConfig config, Display display, HostConfig hostConfig)
    {
        Config = config; Display = display; host = hostConfig;
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        Bounds = display.Bounds; BackColor = Color.Black; Text = $"LAIOWallpaper {display.Model}";
        View = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
        Controls.Add(View);
        if (config.Type == "web")
        {
            target = new Uri(config.Url!);
            health = config.HealthUrl != null ? new Uri(config.HealthUrl) : new Uri(target, "/favicon.ico");
        }
    }

    protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE); return cp; } }
    protected override bool ShowWithoutActivation => true;

    string Who => $"[{Display.Model}/{Config.Type}]";

    /// <summary>
    /// False once Explorer has destroyed our window (its parent went away). Check this before touching Handle:
    /// reading Handle on a destroyed form makes WinForms create a new one, whose first layout pokes the dead
    /// WebView2 controller and throws (seen on an Explorer restart).
    /// </summary>
    public bool IsAlive() => !IsDisposed && IsHandleCreated && View.IsHandleCreated;

    public async Task InitAsync(CoreWebView2Environment env)
    {
        await View.EnsureCoreWebView2Async(env);
        var core = View.CoreWebView2;
        var s = core.Settings;
        s.AreDefaultContextMenusEnabled = false;
        s.AreDevToolsEnabled = Program.DevTools;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsPinchZoomEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        core.SetVirtualHostNameToFolderMapping(AppHost, Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.DenyCors);

        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += OnNavigationCompleted;
        core.NewWindowRequested += (_, a) => { a.Handled = true; OpenExternally(a.Uri, "new window"); };
        core.LaunchingExternalUriScheme += (_, a) => { a.Cancel = true; OpenExternally(a.Uri, "external scheme"); };
        core.ProcessFailed += OnProcessFailed;
        core.WebMessageReceived += OnWebMessage;
        if (FadeIn)
            fadeScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if(window===window.top){" + // never inside a page's frames, which nothing would show again
                "addEventListener('laio-ready',()=>window.chrome.webview.postMessage({t:'ready'}),{once:true});" +
                // This runs before <html> exists: hide it as soon as it's inserted, before the first paint.
                "(()=>{const h=()=>{const e=document.documentElement;if(e)e.style.opacity='0';return !!e;};" +
                "if(!h())new MutationObserver((_,o)=>{if(h())o.disconnect();}).observe(document,{childList:true});})();}");

        if (Config.Type == "video") ShowVideo();
        else if (Config.Type == "scene")
        {
            // The scene page and WE's shared assets (/api/local-assets/...) both come from SceneHost.
            core.AddWebResourceRequestedFilter($"https://{SceneHost}/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (_, a) =>
            {
                if (!a.Request.Uri.StartsWith($"https://{SceneHost}/", StringComparison.OrdinalIgnoreCase)) return; // the media host has its own handler
                try
                {
                    if (new Uri(a.Request.Uri).AbsolutePath.StartsWith("/api/", StringComparison.Ordinal)) LocalAssets.Handle(core, a, host.WallpaperEngineDir);
                    else a.Response = WebFiles.Serve(core.Environment, a.Request.Uri);
                }
                catch (Exception ex) { Log.Write($"{Who} {a.Request.Uri}: {ex.Message}"); }
            };
            UserImages.Serve(core, () => Config.Properties);
            ShowScene();
        }
        else
        {
            if (Config.Background != null) await SetupBackgroundAsync(core);
            ShowOffline();
            probeTimer.Interval = host.ProbeIntervalSeconds * 1000;
            probeTimer.Tick += async (_, _) => await ProbeAsync();
            probeTimer.Start();
            await ProbeAsync();
        }
    }

    /// <summary>
    /// M2: lets the web page draw a host-chosen scene or video behind its own content (web/bridge.js).
    /// The background's folder is mapped to the media host (CORS allowed, since the page is another origin), and
    /// WebWallGL's /api/local-assets requests, which go to the page's own origin, are answered here instead of
    /// reaching the server.
    /// </summary>
    async Task SetupBackgroundAsync(CoreWebView2 core)
    {
        var bg = Config.Background!;
        var origin = target!.GetLeftPart(UriPartial.Authority);
        (string Folder, string? File, string Type) p;
        try { p = WeProject.Resolve(bg.Path!); }
        catch (Exception ex) { Log.Write($"{Who} background: {ex.Message}; page keeps its own background"); return; }
        string src;
        if (bg.Type == "video")
        {
            var file = p.File;
            if (file == null || !File.Exists(file)) { Log.Write($"{Who} background video not found in {bg.Path}"); return; }
            core.SetVirtualHostNameToFolderMapping(MediaHost, Path.GetDirectoryName(file)!, CoreWebView2HostResourceAccessKind.Allow);
            src = $"https://{MediaHost}/{Uri.EscapeDataString(Path.GetFileName(file))}";
        }
        else
        {
            ServeProject(core, p.Folder);
            UserImages.Serve(core, () => Config.Background?.Properties);
            src = $"https://{MediaHost}/";
            core.AddWebResourceRequestedFilter($"{origin}/api/local-assets*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (_, a) =>
            {
                if (!a.Request.Uri.StartsWith(origin + "/api/local-assets", StringComparison.OrdinalIgnoreCase)) return;
                try { LocalAssets.Handle(core, a, host.WallpaperEngineDir); }
                catch (Exception ex) { Log.Write($"{Who} assets {a.Request.Uri}: {ex.Message}"); }
            };
        }
        bgOrigin = origin; bgSrc = src;
        bridgeScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript());
        Log.Write($"{Who} background {bg.Type} {p.Folder} offered to {origin} via window.laio");
    }

    string? bgOrigin, bgSrc, bridgeScriptId;

    /// <summary>bridge.js with the background's current settings baked in (the page reloads after server outages).</summary>
    string BridgeScript()
    {
        var bg = Config.Background!;
        var cfg = System.Text.Json.JsonSerializer.Serialize(new
        {
            origin = bgOrigin,
            lib = $"https://{AppHost}/vendor/webwallgl/webwallgl.global.min.js",
            background = new { kind = bg.Type, src = bgSrc, fps = host.FpsFor(bg), properties = PageProperties(bg), volume = host.VolumeFor(bg), picture = bg.Picture },
            quality = host.Quality, media = host.NowPlaying,
        }, SettingsJson);
        return File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "web", "bridge.js")).Replace("/*LAIO_CONFIG*/null", cfg);
    }

    /// <summary>A scene's settings as its page gets them (chosen pictures as addresses, see <see cref="UserImages"/>).</summary>
    static System.Text.Json.JsonElement? PageProperties(MonitorConfig c)
    {
        if (c.Type != "scene" || c.Properties == null) return c.Properties;
        try { return UserImages.ForPage(c.Properties, WeProject.Resolve(c.Path!).Folder); }
        catch { return c.Properties; }
    }

    static readonly System.Text.Json.JsonSerializerOptions SettingsJson = new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>
    /// The menu changed this monitor's settings (already written into <see cref="Config"/>): send the change to the
    /// running page ({t:"settings", ...}, applied without a reload), and for a page background re-register the bridge
    /// script so the next page load starts with the new settings too.
    /// </summary>
    public async Task ApplySettingsAsync(string messageJson)
    {
        if (!IsAlive() || View.CoreWebView2 == null) return;
        var core = View.CoreWebView2;
        try { core.PostWebMessageAsJson(messageJson); } catch (Exception ex) { Log.Write($"{Who} settings: {ex.Message}"); }
        await RefreshBridgeAsync();
    }

    /// <summary>Re-registers bridge.js with the current settings, so the page's next load starts with them.</summary>
    public async Task RefreshBridgeAsync()
    {
        if (!IsAlive() || View.CoreWebView2 == null) return;
        var core = View.CoreWebView2;
        if (Config.Type == "web" && Config.Background != null && bridgeScriptId != null)
        {
            core.RemoveScriptToExecuteOnDocumentCreated(bridgeScriptId);
            bridgeScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript());
        }
    }

    /// <summary>
    /// Messages from the page. Only one kind is accepted, and only from a scene: the scene page itself, or the top
    /// frame of a page that has a scene background (bridge.js). {t:"media", cmd}: "hello" (send me what is playing)
    /// or a media button. Anything else is ignored.
    /// </summary>
    void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs a)
    {
        if (FadeIn && !ready.Task.IsCompleted && a.WebMessageAsJson == "{\"t\":\"ready\"}"
            && ((a.Source ?? "").StartsWith($"https://{SceneHost}/", StringComparison.OrdinalIgnoreCase) || (a.Source ?? "").StartsWith($"https://{AppHost}/", StringComparison.OrdinalIgnoreCase)
                || (bgOrigin != null && ((a.Source ?? "") == bgOrigin || (a.Source ?? "").StartsWith(bgOrigin + "/", StringComparison.OrdinalIgnoreCase)))))
        { ready.TrySetResult(); return; }
        if (!NeedsAudio && Config.Type != "video") return; // a video answers the text editor even before it has text areas
        string src = a.Source ?? "";
        // A video with text areas: video.html, on the app's own host.
        bool ownPage = src.StartsWith($"https://{SceneHost}/", StringComparison.OrdinalIgnoreCase)
            || (Config.Type == "video" && src.StartsWith($"https://{AppHost}/video.html", StringComparison.OrdinalIgnoreCase));
        bool trusted = ownPage
            || (bgOrigin != null && Config.Background?.Type == "scene" && (src == bgOrigin || src.StartsWith(bgOrigin + "/", StringComparison.OrdinalIgnoreCase)));
        if (!trusted) return;
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(a.WebMessageAsJson);
            var r = doc.RootElement;
            if (r.ValueKind != System.Text.Json.JsonValueKind.Object || !r.TryGetProperty("t", out var t)) return;
            // The text editor's answers, from the scene or video page itself only.
            if (t.GetString() == "editor" && ownPage
                && r.TryGetProperty("id", out var idv) && idv.TryGetInt32(out var eid) && editorWaits.TryGetValue(eid, out var wait))
            { wait.TrySetResult(a.WebMessageAsJson); return; }
            if (!r.TryGetProperty("cmd", out var c)) return;
            if (t.GetString() == "song")
            {
                if (c.GetString() == "hello" && (HasSceneWidgets || (ownPage && CanShowSongScene))) SongRequest?.Invoke(this);
                // {t:"song", cmd:"gloss", words:[...]}: the lyrics engine's words, to translate each (own pages only)
                else if (c.GetString() == "gloss" && ownPage && HasSceneWidgets && r.TryGetProperty("words", out var ws) && ws.ValueKind == System.Text.Json.JsonValueKind.Array)
                    GlossRequest?.Invoke(this, ws.EnumerateArray().Where(x => x.ValueKind == System.Text.Json.JsonValueKind.String).Select(x => x.GetString()!)
                        .Where(x => x.Length is > 0 and <= 60).Distinct().Take(1000).ToArray());
                return;
            }
            if (t.GetString() != "media") return;
            var cmd = c.GetString();
            if (cmd is "hello" or "play" or "pause" or "playPause" or "skipNext" or "skipPrevious") MediaRequest?.Invoke(this, cmd);
        }
        catch (System.Text.Json.JsonException) { }
    }

    /// <summary>The text editor's unsaved widget list for the wallpaper kept under Folder (<see cref="WeProject.Key"/>):
    /// shown instead of the saved one while the editor needs the scene loaded with layers the saved list doesn't have,
    /// or a video loaded with its first text areas. Cleared on Save or Cancel.</summary>
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public (string Folder, string Json)? DraftWidgets { get; set; }

    readonly Dictionary<int, TaskCompletionSource<string>> editorWaits = new();
    int editorSeq;

    /// <summary>The Wallpapers menu's text editor: sends {t:"zones"|"editor", ...} to this monitor's scene or video page
    /// and returns its answer {t:"editor", id, ...} as JSON.</summary>
    public async Task<string> EditorAsync(System.Text.Json.Nodes.JsonObject msg, int timeoutMs = 15000)
    {
        if (Config.Type is not ("scene" or "video") || !IsAlive() || View.CoreWebView2 == null) throw new InvalidOperationException("This monitor isn't showing a scene or video.");
        var id = ++editorSeq;
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        editorWaits[id] = tcs;
        msg["id"] = id;
        Post(msg.ToJsonString());
        try
        {
            if (await Task.WhenAny(tcs.Task, Task.Delay(timeoutMs)) != tcs.Task)
                throw new TimeoutException(Paused ? "The wallpaper is paused; show it and try again." : "The wallpaper didn't answer; it may still be loading.");
            return await tcs.Task;
        }
        finally { editorWaits.Remove(id); }
    }

    /// <summary>Sends a message to the page (media updates, program settings).</summary>
    public void Post(string json)
    {
        if (!IsAlive() || View.CoreWebView2 == null) return;
        try { View.CoreWebView2.PostWebMessageAsJson(json); } catch (Exception ex) { Log.Write($"{Who} post: {ex.Message}"); }
    }

    /// <summary>Program-wide settings a scene starts with: WebWallGL quality, and whether it gets Now Playing.</summary>
    string ProgramQuery() =>
        (host.Quality is { } q ? $"&quality={Uri.EscapeDataString(System.Text.Json.JsonSerializer.Serialize(q, SettingsJson))}" : "")
        + (host.NowPlaying ? "&media=1" : "");

    /// <summary>Query string for a scene/video page: volume and picture settings.</summary>
    string SettingsQuery()
    {
        var q = host.VolumeFor(Config) is int v && v > 0 ? $"&vol={v}" : "";
        if (Config.Picture is { IsNeutral: false } pic) q += $"&pic={Uri.EscapeDataString(System.Text.Json.JsonSerializer.Serialize(pic, SettingsJson))}";
        return q;
    }

    // ---------------------------------------------------------------- navigation

    void ShowOffline()
    {
        targetShown = navigatingTarget = false;
        View.CoreWebView2.Navigate($"https://{AppHost}/offline.html?server={Uri.EscapeDataString(target!.GetLeftPart(UriPartial.Authority))}");
    }

    void NavigateTarget(string why)
    {
        Log.Write($"{Who} loading {target} ({why})");
        navigatingTarget = true; expectTargetStart = true; targetNavId = 0;
        View.CoreWebView2.Navigate(target!.ToString());
    }

    void ShowVideo()
    {
        string file;
        try
        {
            var p = WeProject.Resolve(Config.Path!);
            file = p.File ?? throw new InvalidDataException("project.json names no file");
            if (p.Type != "video") Log.Write($"{Who} {Config.Path} is a \"{p.Type}\" project, not a video");
        }
        catch (Exception ex) { Log.Write($"{Who} video: {ex.Message}"); return; }
        if (!File.Exists(file)) Log.Write($"{Who} video file not found: {file}");
        // CORS allowed: the page loads the video with crossorigin, so the text editor can take a picture of a frame.
        View.CoreWebView2.SetVirtualHostNameToFolderMapping(MediaHost, Path.GetDirectoryName(file)!, CoreWebView2HostResourceAccessKind.Allow);
        var src = $"https://{MediaHost}/{Uri.EscapeDataString(Path.GetFileName(file))}";
        var q = $"src={Uri.EscapeDataString(src)}{SettingsQuery()}";
        var key = WeProject.Key(Config.Path!);
        widgetsJson = DraftWidgets is { } dw && string.Equals(dw.Folder, key, StringComparison.OrdinalIgnoreCase) ? dw.Json : host.SceneWidgetsFor(key);
        if (widgetsJson != null) q += $"&widgets={Uri.EscapeDataString(widgetsJson)}";
        View.CoreWebView2.Navigate($"https://{AppHost}/video.html?{q}");
    }

    string? projectFolder;
    bool projectHandler;

    /// <summary>
    /// Puts a scene project on the media host. CORS is allowed: WebWallGL fetches project.json and scene.pkg from it,
    /// a different origin from the page. A packaged scene (scene.pkg) holds what it needs, so the folder is simply
    /// mapped. A loose project (WE's built-in ones, your own) also uses Wallpaper Engine's shared shaders and
    /// materials by relative path, as WE resolves them from its "assets" folder: the host answers those requests
    /// itself, from the project folder first and the assets folder second (a mapped folder would answer 404 first).
    /// </summary>
    void ServeProject(CoreWebView2 core, string folder)
    {
        projectFolder = folder;
        if (File.Exists(Path.Combine(folder, "scene.pkg")))
        {
            core.SetVirtualHostNameToFolderMapping(MediaHost, folder, CoreWebView2HostResourceAccessKind.Allow);
            return;
        }
        try { core.ClearVirtualHostNameToFolderMapping(MediaHost); } catch { }
        if (projectHandler) return;
        projectHandler = true;
        core.AddWebResourceRequestedFilter($"https://{MediaHost}/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, a) =>
        {
            if (!a.Request.Uri.StartsWith($"https://{MediaHost}/", StringComparison.OrdinalIgnoreCase) || projectFolder == null) return;
            try { ProjectFiles.Handle(core, a, projectFolder, host.WallpaperEngineDir); }
            catch (Exception ex) { Log.Write($"{Who} {a.Request.Uri}: {ex.Message}"); }
        };
    }

    void ShowScene()
    {
        (string Folder, string? File, string Type) p;
        try { p = WeProject.Resolve(Config.Path!); }
        catch (Exception ex) { Log.Write($"{Who} scene: {ex.Message}"); return; }
        if (p.Type != "scene") Log.Write($"{Who} {p.Folder} is a \"{p.Type}\" project; trying it as a scene anyway");
        ServeProject(View.CoreWebView2, p.Folder);
        var q = $"src={Uri.EscapeDataString($"https://{MediaHost}/")}&fps={host.FpsFor(Config)}";
        if (UserImages.ForPage(Config.Properties, p.Folder) is { } props) q += $"&props={Uri.EscapeDataString(props.GetRawText())}";
        q += SettingsQuery() + ProgramQuery();
        var key = WeProject.Key(Config.Path!);
        widgetsJson = DraftWidgets is { } dw && string.Equals(dw.Folder, key, StringComparison.OrdinalIgnoreCase) ? dw.Json : host.SceneWidgetsFor(key);
        if (widgetsJson != null) q += $"&widgets={Uri.EscapeDataString(widgetsJson)}";
        Log.Write($"{Who} scene {p.Folder} ({Path.GetFileName(p.File ?? "?")}){(widgetsJson != null ? ", with scene widgets" : "")}");
        View.CoreWebView2.Navigate($"https://{SceneHost}/scene.html?{q}");
    }

    /// <summary>Reload what this monitor should show (tray "Reload", renderer crash).</summary>
    public void ReloadContent(string why)
    {
        if (!IsAlive() || View.CoreWebView2 == null) return;
        Log.Write($"{Who} reload ({why})");
        if (Config.Type == "video") ShowVideo();
        else if (Config.Type == "scene") ShowScene();
        else if (targetShown) NavigateTarget(why);
        else { ShowOffline(); _ = ProbeAsync(); }
    }

    async Task ProbeAsync()
    {
        if (probing || disposed || Paused) return;
        probing = true;
        bool up;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, health);
            using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
            up = (int)res.StatusCode < 500;
        }
        catch { up = false; }
        finally { probing = false; }
        if (disposed || !IsAlive() || View.CoreWebView2 == null) return;

        if (up)
        {
            if (failures >= host.ProbeFailuresBeforeDown) Log.Write($"{Who} server reachable again");
            failures = 0;
            if (!targetShown && !navigatingTarget) NavigateTarget("server reachable");
            else if (targetShown && wasDown) { wasDown = false; NavigateTarget("server came back; picking up a possible redeploy"); }
        }
        else
        {
            failures++;
            // The offline page stays until the server answers: a playlist change shouldn't keep the monitor black
            // waiting for a page that isn't coming (at most one 3 s probe instead of the 30 s fade timeout).
            if (!targetShown && !navigatingTarget) ready.TrySetResult();
            if (failures == host.ProbeFailuresBeforeDown)
            {
                Log.Write($"{Who} server unreachable ({failures} probes); {(targetShown ? "keeping the current page, will reload when it is back" : "showing the offline page")}");
                if (targetShown) wasDown = true;
            }
        }
    }

    void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs a)
    {
        if (!Uri.TryCreate(a.Uri, UriKind.Absolute, out var uri)) { a.Cancel = true; return; }
        bool allowed = uri.Scheme == "about"
            || (uri.Scheme == "https" && uri.Host is AppHost or MediaHost or SceneHost)
            || (target != null && uri.GetLeftPart(UriPartial.Authority).Equals(target.GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase));
        if (allowed)
        {
            if (expectTargetStart && target != null && uri.GetLeftPart(UriPartial.Authority).Equals(target.GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase))
            { targetNavId = a.NavigationId; expectTargetStart = false; }
            return;
        }
        a.Cancel = true;
        OpenExternally(a.Uri, "navigation");
    }

    void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs a)
    {
        var url = View.CoreWebView2.Source;
        if (Config.Type != "web" || !navigatingTarget || a.NavigationId != targetNavId)
        {
            if (!a.IsSuccess && a.WebErrorStatus is not (CoreWebView2WebErrorStatus.OperationCanceled or CoreWebView2WebErrorStatus.ConnectionAborted)) Log.Write($"{Who} navigation to {url} failed: {a.WebErrorStatus}");
            return;
        }
        navigatingTarget = false;
        if (a.IsSuccess) { targetShown = true; failures = 0; Log.Write($"{Who} showing {url}"); _ = LogViewportAsync(); }
        else if (a.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
        {
            Log.Write($"{Who} could not load {target}: {a.WebErrorStatus}; offline page until the server answers");
            ShowOffline();
            ready.TrySetResult(); // a playlist change shouldn't wait for a page that isn't coming
        }
    }

    async Task LogViewportAsync()
    {
        try
        {
            var r = await View.CoreWebView2.ExecuteScriptAsync("JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})");
            Log.Write($"{Who} viewport {r}");
        }
        catch { }
    }

    void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs a)
    {
        Log.Write($"{Who} process failed: {a.ProcessFailedKind} reason={a.Reason} exit={a.ExitCode}");
        switch (a.ProcessFailedKind)
        {
            case CoreWebView2ProcessFailedKind.BrowserProcessExited:
                BrowserProcessDied?.Invoke(this);
                break;
            case CoreWebView2ProcessFailedKind.RenderProcessExited:
            case CoreWebView2ProcessFailedKind.RenderProcessUnresponsive:
                if (IsAlive()) BeginInvoke(() => ReloadContent($"renderer {a.ProcessFailedKind}"));
                break;
        }
    }

    void OpenExternally(string url, string how)
    {
        bool ok = host.OpenExternally.Any(p => url.StartsWith(p, StringComparison.OrdinalIgnoreCase));
        // At most one launch per second, so a misbehaving page cannot spam apps or browser tabs.
        var now = Environment.TickCount64;
        if (ok && now - lastExternalOpen < 1000) { Log.Write($"{Who} {how}: {url} dropped (rate limit)"); return; }
        Log.Write($"{Who} {how}: {url} {(ok ? "-> opened externally" : "-> blocked (not in openExternally)")}");
        if (!ok) return;
        lastExternalOpen = now;
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception ex) { Log.Write($"{Who} could not open {url}: {ex.Message}"); }
    }

    // ---------------------------------------------------------------- playlist changes

    /// <summary>When set before <see cref="InitAsync"/> (a playlist changing wallpapers): the page stays black until
    /// it reports its first frame (the "laio-ready" event of scene.html and video.html, see <see cref="Ready"/>), and
    /// <see cref="FadeInAsync"/> then shows it.</summary>
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)] public bool FadeIn { get; init; }
    readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    string? fadeScriptId;
    /// <summary>Completes when the page has drawn (or failed to): only with <see cref="FadeIn"/>.</summary>
    public Task Ready => ready.Task;

    /// <summary>Fades the page in, and drops the start-black script so later reloads (a crash, the tray) show normally.</summary>
    public async Task FadeInAsync(int ms)
    {
        if (!IsAlive() || View.CoreWebView2 == null) return;
        var core = View.CoreWebView2;
        try
        {
            if (fadeScriptId != null) { core.RemoveScriptToExecuteOnDocumentCreated(fadeScriptId); fadeScriptId = null; }
            await core.ExecuteScriptAsync($"(()=>{{const h=document.documentElement;h.animate([{{opacity:0}},{{opacity:1}}],{{duration:{ms}}});h.style.opacity='';}})();0");
        }
        catch (Exception ex) { Log.Write($"{Who} fade in: {ex.Message}"); }
    }

    /// <summary>Fades the page out to the window's black background and silences it, for a playlist change. The
    /// window stays (black) until the caller disposes it, so nothing behind it shows in between.</summary>
    public async Task FadeOutAsync(int ms)
    {
        if (!IsAlive() || View.CoreWebView2 == null || Paused) return;
        var core = View.CoreWebView2;
        try
        {
            core.PostWebMessageAsJson("{\"t\":\"settings\",\"volume\":0}");
            await core.ExecuteScriptAsync($"document.documentElement.animate([{{opacity:1}},{{opacity:0}}],{{duration:{ms},fill:'forwards'}});0");
            await Task.Delay(ms + 50);
        }
        catch (Exception ex) { Log.Write($"{Who} fade out: {ex.Message}"); }
    }

    // ---------------------------------------------------------------- pause, input, layout

    /// <summary>Why the wallpaper is paused (null while it runs).</summary>
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)] public string? PauseReason { get; private set; }

    public async Task SetPausedAsync(bool pause, string why)
    {
        if (pause && Paused) PauseReason = why;
        if (pause == Paused || !IsAlive() || View.CoreWebView2 == null) return;
        Paused = pause;
        PauseReason = pause ? why : null;
        Log.Write($"{Who} {(pause ? "paused" : "resumed")} ({why})");
        if (pause)
        {
            View.Visible = false; // TrySuspend requires the controller to be invisible
            View.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            try { var ok = await View.CoreWebView2.TrySuspendAsync(); if (!ok) Log.Write($"{Who} TrySuspend declined"); }
            catch (Exception ex) { Log.Write($"{Who} TrySuspend failed: {ex.Message}"); }
        }
        else
        {
            View.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            View.CoreWebView2.Resume();
            View.Visible = true;
            if (Config.Type == "web") _ = ProbeAsync();
        }
    }

    // ---------------------------------------------------------------- away and OLED care

    (int X, int Y) shift;
    bool dimmed;
    string? dimScriptId;

    /// <summary>Moves the whole picture by a few pixels (OLED monitors): the page keeps its size, so nothing is laid out
    /// again; the edge it leaves shows the window's black.</summary>
    public void SetShift((int X, int Y) s)
    {
        if (s == shift || !IsAlive()) return;
        shift = s;
        PlaceView();
    }

    void PlaceView()
    {
        if (shift == (0, 0)) { View.Dock = DockStyle.Fill; return; }
        View.Dock = DockStyle.None;
        View.Bounds = new Rectangle(shift.X, shift.Y, ClientSize.Width, ClientSize.Height);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (shift != (0, 0)) PlaceView();
    }

    /// <summary>Darkens the page (nobody is using the PC), fading over 3 s, and back. A black layer over the page, also
    /// put back after a reload; the wallpaper keeps moving underneath.</summary>
    public async Task SetDimAsync(bool dim)
    {
        // A paused page is hidden and suspended: leave it, and catch up on the first call after it resumes.
        if (dim == dimmed || Paused || !IsAlive() || View.CoreWebView2 == null) return;
        dimmed = dim;
        var core = View.CoreWebView2;
        try
        {
            if (dimScriptId != null) { core.RemoveScriptToExecuteOnDocumentCreated(dimScriptId); dimScriptId = null; }
            if (dim) dimScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(DimScript(true, false));
            await core.ExecuteScriptAsync(DimScript(dim, true));
            Log.Write($"{Who} {(dim ? "dimmed (away)" : "undimmed")}");
        }
        catch (Exception ex) { Log.Write($"{Who} dim: {ex.Message}"); }
    }

    public const double DimOpacity = 0.7;

    static string DimScript(bool dim, bool fade) =>
        "(()=>{if(window!==window.top)return;const go=()=>{const h=document.documentElement;if(!h)return false;" +
        "let o=document.getElementById('__laio_dim');" +
        "if(!o){o=document.createElement('div');o.id='__laio_dim';o.style.cssText='position:fixed;inset:0;background:#000;pointer-events:none;z-index:2147483647;opacity:0';h.appendChild(o);}" +
        $"o.style.transition='{(fade ? "opacity 3s" : "none")}';o.style.opacity='{(dim ? DimOpacity.ToString(System.Globalization.CultureInfo.InvariantCulture) : "0")}';return true;}};" +
        "if(!go())new MutationObserver((_,m)=>{if(go())m.disconnect();}).observe(document,{childList:true});})();0";

    public void UpdateDisplay(Display d, Desktop.Layout layout)
    {
        Display = d;
        if (IsAlive()) Desktop.Position(Handle, layout, d.Bounds);
    }

    protected override void Dispose(bool disposing)
    {
        disposed = true;
        if (disposing) { probeTimer.Stop(); probeTimer.Dispose(); }
        base.Dispose(disposing);
    }
}
