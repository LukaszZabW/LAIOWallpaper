using System.Text.Json;
using System.Text.Json.Serialization;

namespace LAIOWallpaper.Host;

/// <summary>What to show on one monitor.</summary>
internal sealed class MonitorConfig
{
    /// <summary>
    /// Which monitor: its EDID model id (e.g. "DEL4321", as in the monitor's device path), "primary",
    /// or a GDI device name ("DISPLAY2"). Model ids survive re-plugging and driver reinstalls; DISPLAYn does not.
    /// </summary>
    [JsonIgnore] public string Match { get; set; } = "";
    /// <summary>"match" in the file; left out when empty (a web monitor's background has none).</summary>
    [JsonPropertyName("match")] public string? MatchJson { get => Match.Length == 0 ? null : Match; set => Match = value ?? ""; }
    /// <summary>"web" (a URL, e.g. the Trakt Revampt widget page), "video" (a local video file) or "scene" (a Wallpaper Engine scene, rendered by WebWallGL).</summary>
    public string Type { get; set; } = "web";
    public string? Url { get; set; }
    /// <summary>Cheap URL probed to decide whether the server is up. Defaults to {origin}/favicon.ico.</summary>
    public string? HealthUrl { get; set; }
    /// <summary>
    /// "video": a video file, or a Wallpaper Engine video project (its folder or project.json).
    /// "scene": a Wallpaper Engine scene project: its folder (e.g. a Workshop item), project.json or scene.pkg.
    /// </summary>
    public string? Path { get; set; }
    /// <summary>"scene": frame-rate cap (default 30, like Wallpaper Engine's default).</summary>
    public int? Fps { get; set; }
    /// <summary>"scene": user properties, as in the project's "general.properties" (e.g. { "camerashake": false }).
    /// The Wallpapers menu stores only the values that differ from the project's defaults.</summary>
    public JsonElement? Properties { get; set; }
    /// <summary>"scene" or "video": sound volume 0-100. Left out (or 0) = muted, the default. What the wallpaper plays
    /// also reaches the audio capture, so its own sound moves audio visualisers.</summary>
    public int? Volume { get; set; }
    /// <summary>"scene" or "video": picture adjustments like Wallpaper Engine's per-wallpaper ones.</summary>
    public PictureConfig? Picture { get; set; }
    /// <summary>
    /// "web" only: a scene or video the host draws INSIDE the page, behind its content (M2).
    /// Same fields as a monitor entry: type ("scene" or "video"), path, fps, properties.
    /// The page gets window.laio.background.mount(element); a page that never calls it is "adopted":
    /// its full-screen &lt;video&gt; is paused and hidden and the background goes in the same place.
    /// </summary>
    public MonitorConfig? Background { get; set; }
    /// <summary>Forward mouse input to the page. Defaults to true for "web" and "scene" (cursor effects, parallax), false for "video".</summary>
    public bool? Input { get; set; }
    /// <summary>The playlist this monitor plays (a name in the config's "playlists"). The fields above (on a "web"
    /// monitor, its "background") are then the wallpaper it shows now; the playlist changes them on its timer.</summary>
    public string? Playlist { get; set; }
}

/// <summary>Wallpapers a monitor rotates through, like Wallpaper Engine's playlists.</summary>
internal sealed class PlaylistConfig
{
    public string Name { get; set; } = "";
    /// <summary>Each wallpaper with its own settings (copied from the monitor when it was added, and kept up to date
    /// while it plays).</summary>
    public List<PlaylistItem> Items { get; set; } = new();
    /// <summary>Change every this many minutes (fractions allowed in the file; the menu offers whole minutes).</summary>
    public double Minutes { get; set; } = 60;
    /// <summary>"shuffle" (random, never the same one twice in a row) or "inOrder".</summary>
    public string Order { get; set; } = "shuffle";
    /// <summary>Let the timer run while the monitor is paused (Wallpaper Engine's "update on pause"). The change then
    /// happens when it resumes.</summary>
    public bool CountWhilePaused { get; set; }
    /// <summary>Fade to black and back when it changes.</summary>
    public bool Fade { get; set; } = true;

    public const double MinMinutes = 0.1;
    public void Clean()
    {
        Name = (Name ?? "").Trim();
        Minutes = double.IsFinite(Minutes) ? Math.Clamp(Minutes, MinMinutes, 7 * 24 * 60) : 60;
        Order = Order == "inOrder" ? "inOrder" : "shuffle";
        Items ??= new();
        Items.RemoveAll(i => i == null || string.IsNullOrWhiteSpace(i.Path) || i.Type is not ("scene" or "video"));
    }
}

/// <summary>One wallpaper in a playlist: what a monitor entry needs to show it.</summary>
internal sealed class PlaylistItem
{
    public string Type { get; set; } = "scene";
    public string Path { get; set; } = "";
    public JsonElement? Properties { get; set; }
    public int? Fps { get; set; }
    public int? Volume { get; set; }
    public PictureConfig? Picture { get; set; }
}

/// <summary>Picture adjustments, each 0-100 with 50 = unchanged (Wallpaper Engine's scale). Drawn as a CSS filter:
/// brightness, contrast and saturation scale by value/50 (0 to 2x); hue turns by (value-50) x 3.6 degrees.</summary>
internal sealed class PictureConfig
{
    public int? Brightness { get; set; }
    public int? Contrast { get; set; }
    public int? Saturation { get; set; }
    public int? Hue { get; set; }
    [JsonIgnore] public bool IsNeutral => (Brightness ?? 50) == 50 && (Contrast ?? 50) == 50 && (Saturation ?? 50) == 50 && (Hue ?? 50) == 50;
}

/// <summary>WebWallGL's quality options. Unknown values are dropped (its default applies).</summary>
internal sealed class QualityConfig
{
    public static readonly string[] AntiAliasingValues = { "off", "fxaa", "msaa2", "msaa4" }, LevelValues = { "off", "low", "medium", "high" };
    /// <summary>"off" (WebWallGL's default), "fxaa", "msaa2" or "msaa4".</summary>
    public string? AntiAliasing { get; set; }
    /// <summary>"off", "low", "medium" or "high" (default).</summary>
    public string? Particles { get; set; }
    /// <summary>Bloom and other post effects: "off", "low", "medium" or "high" (default).</summary>
    public string? PostProcessing { get; set; }

    public static QualityConfig? Clean(QualityConfig? q)
    {
        if (q == null) return null;
        static string? Pick(string? v, string[] ok, string dflt) => v?.ToLowerInvariant() is { } x && ok.Contains(x) && x != dflt ? x : null;
        var r = new QualityConfig { AntiAliasing = Pick(q.AntiAliasing, AntiAliasingValues, "off"), Particles = Pick(q.Particles, LevelValues, "high"), PostProcessing = Pick(q.PostProcessing, LevelValues, "high") };
        return r.AntiAliasing == null && r.Particles == null && r.PostProcessing == null ? null : r;
    }
}

internal sealed class AudioConfig
{
    /// <summary>Silence every wallpaper, whatever its own volume.</summary>
    public bool Muted { get; set; }
    /// <summary>Master volume 0-100 (default 100), multiplied with each wallpaper's own.</summary>
    public int? Volume { get; set; }
    /// <summary>Output device (its Windows endpoint id) whose sound audio visualisers follow. Left out = the default
    /// output, followed when it changes.</summary>
    public string? Device { get; set; }
    /// <summary>What visualisers (and the lyrics' beat) hear: left out = only Spotify while it plays, else the output;
    /// "output" = always everything on the output; "spotify" = always only Spotify (on any output).</summary>
    public string? Source { get; set; }

    public AudioSpectrum.Source Hear => Source switch { "output" => AudioSpectrum.Source.Output, "spotify" => AudioSpectrum.Source.Spotify, _ => AudioSpectrum.Source.Auto };

    public static AudioConfig? Clean(AudioConfig? a)
    {
        if (a == null) return null;
        var v = a.Volume is int x ? Math.Clamp(x, 0, 100) : 100;
        var r = new AudioConfig { Muted = a.Muted, Volume = v == 100 ? null : v, Device = string.IsNullOrWhiteSpace(a.Device) ? null : a.Device, Source = a.Source is "spotify" or "output" ? a.Source : null };
        return !r.Muted && r.Volume == null && r.Device == null && r.Source == null ? null : r;
    }
}

/// <summary>One time-of-day change: from "at" on the given days, a monitor plays a playlist, or (with "off") goes back
/// to the Windows wallpaper. It happens once, at that time; what is changed by hand afterwards stays until the next one.</summary>
internal sealed class ScheduleRule
{
    /// <summary>Local time, "HH:mm" (24 hours), or "sunrise" / "sunset", optionally moved by minutes ("sunset+30",
    /// "sunrise-15"), at the config's "location".</summary>
    public string At { get; set; } = "08:00";
    /// <summary>"all" (default), "weekdays" (Monday to Friday) or "weekends".</summary>
    public string Days { get; set; } = "all";
    /// <summary>Which monitor, as a monitor entry's "match" (model id, "primary" or DISPLAYn).</summary>
    public string Monitor { get; set; } = "";
    /// <summary>The playlist to start (a name in "playlists").</summary>
    public string? Playlist { get; set; }
    /// <summary>Instead of a playlist: show the Windows wallpaper (this program draws nothing there).</summary>
    public bool Off { get; set; }

    static readonly System.Text.RegularExpressions.Regex SunAt = new(@"^(sunrise|sunset)\s*(?:([+-])\s*(\d{1,3}))?$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    /// <summary>"sunrise" or "sunset" with its offset in minutes; null for a clock time.</summary>
    [JsonIgnore] public (bool Rise, int Minutes)? Sun =>
        SunAt.Match(At ?? "") is { Success: true } m
            ? (m.Groups[1].Value.Equals("sunrise", StringComparison.OrdinalIgnoreCase), m.Groups[3].Success ? int.Parse(m.Groups[3].Value) * (m.Groups[2].Value == "-" ? -1 : 1) : 0)
            : null;

    /// <summary>When the rule comes due on that day (local time), or null when it doesn't (no sunset there that day).</summary>
    public DateTime? On(DateTime day, SunPlace place)
    {
        if (Sun is not { } s)
            return TimeSpan.TryParseExact(At, @"hh\:mm", System.Globalization.CultureInfo.InvariantCulture, out var t) ? day.Date + t : day.Date;
        return global::LAIOWallpaper.Host.Sun.On(day, s.Rise, place.Lat, place.Lon)?.AddMinutes(s.Minutes);
    }

    /// <summary>For the log: the setting, and for sunrise/sunset the clock time it came to.</summary>
    public string Label(DateTime at) => Sun == null ? At : $"{At} {at:HH:mm}";

    public bool OnDay(DayOfWeek d) => Days switch
    {
        "weekdays" => d is not (DayOfWeek.Saturday or DayOfWeek.Sunday),
        "weekends" => d is DayOfWeek.Saturday or DayOfWeek.Sunday,
        _ => true,
    };

    /// <summary>False when the rule can't be used (bad time, no monitor, nothing to do).</summary>
    public bool Clean()
    {
        At = (At ?? "").Trim();
        if (Sun is { } s)
        {
            var min = Math.Clamp(s.Minutes, -180, 180);
            At = (s.Rise ? "sunrise" : "sunset") + (min == 0 ? "" : min > 0 ? $"+{min}" : $"{min}");
        }
        else if (TimeSpan.TryParse(At, System.Globalization.CultureInfo.InvariantCulture, out var t) && t >= TimeSpan.Zero && t < TimeSpan.FromDays(1))
            At = $"{t.Hours:00}:{t.Minutes:00}";
        else return false;
        Days = Days is "weekdays" or "weekends" ? Days : "all";
        Monitor = (Monitor ?? "").Trim();
        Playlist = string.IsNullOrWhiteSpace(Playlist) || Off ? null : Playlist.Trim();
        return Monitor.Length > 0 && (Off || Playlist != null);
    }
}

/// <summary>What happens while nobody uses the PC (no mouse or keyboard input).</summary>
internal sealed class IdleConfig
{
    /// <summary>Minutes without input before it counts as away.</summary>
    public int Minutes { get; set; } = 10;
    /// <summary>"keep" (default: nothing changes), "dim" (darken the wallpapers, they keep moving) or "pause" (stop
    /// them; a paused wallpaper shows black).</summary>
    public string Action { get; set; } = "keep";

    public static readonly string[] Actions = { "keep", "dim", "pause" };

    public static IdleConfig? Clean(IdleConfig? i)
    {
        if (i == null) return null;
        var r = new IdleConfig { Minutes = Math.Clamp(i.Minutes, 1, 240), Action = Actions.Contains(i.Action) ? i.Action : "keep" };
        return r.Minutes == 10 && r.Action == "keep" ? null : r;
    }
}

/// <summary>The local control API: other programs on this PC (scripts, stream tools) can see and change
/// what the wallpapers do over HTTP on localhost. Every request needs the key.</summary>
internal sealed class ApiConfig
{
    /// <summary>Off keeps the port and key, so switching it on again doesn't break the programs that use it.</summary>
    public bool Enabled { get; set; } = true;
    public int Port { get; set; } = 7650;
    /// <summary>Sent as "Authorization: Bearer &lt;key&gt;" (or the X-LAIO-Key header).</summary>
    public string Key { get; set; } = "";

    public static string NewKey() => Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    public static ApiConfig? Clean(ApiConfig? a)
    {
        if (a == null) return null;
        return new ApiConfig { Enabled = a.Enabled, Port = a.Port is >= 1024 and <= 65535 ? a.Port : 7650, Key = string.IsNullOrWhiteSpace(a.Key) || a.Key.Trim().Length < 16 ? NewKey() : a.Key.Trim() };
    }
}

internal sealed class HostConfig
{
    public List<MonitorConfig> Monitors { get; set; } = new();
    /// <summary>Suspend a monitor's wallpaper while the foreground window covers that whole monitor (games, video players).</summary>
    public bool PauseWhenFullscreen { get; set; } = true;
    /// <summary>Also suspend it while the foreground window is maximized on that monitor (Wallpaper Engine's
    /// "maximized: pause"). Off by default, like WE.</summary>
    public bool PauseWhenMaximized { get; set; }
    /// <summary>Suspend every wallpaper while another app has the focus, i.e. anything but the desktop, the taskbar,
    /// Start or this program's own windows (Wallpaper Engine's "other application focused: pause"). Off by default.</summary>
    public bool PauseWhenOtherAppFocused { get; set; }
    /// <summary>Frame-rate cap for scenes that don't set their own "fps" (Wallpaper Engine's default is 30).</summary>
    public int DefaultFps { get; set; } = 30;
    /// <summary>Scene rendering quality for every scene (WebWallGL's). Left out = its defaults.</summary>
    public QualityConfig? Quality { get; set; }
    /// <summary>Sound for every wallpaper: a master mute and volume on top of each one's own, and the output device
    /// whose sound audio-reactive scenes follow.</summary>
    public AudioConfig? Audio { get; set; }
    /// <summary>Silence the wallpapers while another program makes sound (Spotify, a video, a game), until it has been
    /// quiet for 3 seconds. Audio visualisers still hear it.</summary>
    public bool MuteWhenOtherSound { get; set; }
    /// <summary>Set while another program is heard (not saved).</summary>
    [JsonIgnore] public bool OtherSoundPlaying { get; set; }
    /// <summary>Tell scenes what is playing (title, artist, cover, position, from any app that reports it to Windows:
    /// Spotify, browsers, media players), for their music widgets and clocks; their buttons control that player.</summary>
    public bool NowPlaying { get; set; } = true;
    /// <summary>URL prefixes a page may open in their own app or the default browser. Everything else is blocked.</summary>
    public List<string> OpenExternally { get; set; } = new() { "spotify:", "https://open.spotify.com/" };
    /// <summary>Wallpaper Engine install folder. Scenes use its "assets" tree (shared textures, shaders, fonts). Not needed for web or video.
    /// Where it isn't (another Steam library, say), the program finds it through Steam (WeFinder) and keeps that.</summary>
    public string WallpaperEngineDir { get; set; } = @"C:\Program Files (x86)\Steam\steamapps\common\wallpaper_engine";
    /// <summary>Wallpaper Engine is in WallpaperEngineDir.</summary>
    [JsonIgnore] public bool WeFound => WeFinder.IsWe(WallpaperEngineDir);
    /// <summary>Folders the Wallpapers menu lists (each subfolder with a project.json is one wallpaper). Default: Wallpaper
    /// Engine's Workshop downloads, then its projects\myprojects and projects\defaultprojects.</summary>
    public List<string>? LibraryFolders { get; set; }
    /// <summary>Playlists a scene or video monitor can play ("playlist" in its entry). Left out when there are none.</summary>
    public List<PlaylistConfig>? Playlists { get; set; }
    public PlaylistConfig? FindPlaylist(string? name) =>
        name == null ? null : Playlists?.FirstOrDefault(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase));
    /// <summary>Start the program again when it crashes or stops responding (a small helper process watches it).</summary>
    public bool RestartAfterCrash { get; set; } = true;
    /// <summary>Ask GitHub at start and once a day whether a newer version is out (see AutoUpdate for installing it).</summary>
    public bool CheckForUpdates { get; set; } = true;
    /// <summary>When the check at start finds a newer version, install it without asking (needs CheckForUpdates).</summary>
    public bool AutoUpdate { get; set; } = true;
    /// <summary>Time-of-day changes, in any order. Left out when there are none.</summary>
    public List<ScheduleRule>? Schedule { get; set; }
    /// <summary>Until when the schedule has been carried out (local time). A change that was due while the program
    /// wasn't running happens when it starts; one older than this never runs again.</summary>
    public DateTime? ScheduleDone { get; set; }
    /// <summary>Where the schedule's "sunrise" and "sunset" are worked out: { "lat": 48.21, "lon": 16.37 } (degrees,
    /// north and east positive). Left out = Vienna.</summary>
    public SunPlace? Location { get; set; }
    [JsonIgnore] public SunPlace SunPlace => Location ?? SunPlace.Vienna;
    /// <summary>What happens while nobody uses the PC. Left out = nothing (after 10 minutes, for OLED monitors).</summary>
    public IdleConfig? Idle { get; set; }
    /// <summary>OLED monitors, by "match" value (model id or DISPLAYn). Their wallpaper goes black while you're away
    /// (whatever "idle" says) and moves by a few pixels every few minutes, so nothing stays in one place for hours.</summary>
    public List<string>? Oled { get; set; }
    public bool IsOled(Display d) => Oled?.Any(k => Displays.Matches(k, d)) == true;
    /// <summary>The local control API. Left out (or "enabled": false) = off.</summary>
    public ApiConfig? Api { get; set; }
    /// <summary>Scene widgets: text layers added to a scene for the song playing and its lyrics, styled like the
    /// scene's own text and placed in its layer stack (see web/scenewidgets.js for the fields). Keyed by the wallpaper's
    /// folder name (its Workshop id; a loose video file: its file name, <see cref="WeProject.Key"/>), so they follow the
    /// wallpaper to any monitor and through playlists. Videos take text areas ("zone" entries) only, drawn over the
    /// video. Left out = none.</summary>
    public Dictionary<string, JsonElement>? SceneWidgets { get; set; }
    /// <summary>A song server too (optional): one whose /api/spotify/stream sends the Spotify song and its line-timed
    /// lyrics, such as a Trakt Revampt server. Left out = only what the Spotify extension sends here (SongPort).</summary>
    public string? SongServer { get; set; }
    /// <summary>The port on this PC (127.0.0.1 only) where the Spotify extension (extension/laiowallpaper.js) sends the
    /// song and its lyrics straight to the wallpaper. 0 = don't listen (songs from Spotify off).</summary>
    public int SongPort { get; set; } = 7651;
    /// <summary>Look lyrics up on LRCLIB (lrclib.net) by the song's title, artist and length: when each word is sung,
    /// and timed lines for songs whose Spotify lyrics have none. false = never (lines come in at the song's pace).</summary>
    public bool LyricsLookups { get; set; } = true;
    /// <summary>Show a translation under lyrics sung in another language (Japanese, Korean...): each song's lines go to
    /// Google Translate once (or DeepL, with DeepLKey), and are kept on this PC. Off by default.</summary>
    public bool TranslateLyrics { get; set; }
    /// <summary>The language translations are in (Translator.Targets: "en", "de", "pl"...).</summary>
    public string TranslateTo { get; set; } = "en";
    /// <summary>How translations show: "words" (each word's by it, the side by the style) or "line" (the line's,
    /// under the lyrics).</summary>
    public string TranslateAs { get; set; } = "words";
    /// <summary>A DeepL API key (a free one ends in ":fx"): DeepL translates instead of Google. Left out = Google.</summary>
    [JsonPropertyName("deeplKey")] public string? DeepLKey { get; set; }
    /// <summary>Songs with a scene of their own (web/songscene): it covers scene and video wallpapers while the song
    /// plays. false = never.</summary>
    public bool SongScenes { get; set; } = true;
    /// <summary>Softer flashes and less shaking in song scenes.</summary>
    public bool SongScenesSoft { get; set; } = true;
    public string LyricPersonality { get; set; } = "auto";
    public int LyricInfluence { get; set; } = 70;
    public bool LyricLearning { get; set; } = true;
    public static string PersonalityMode(string? value) => value is "off" or "impact" or "electric" or "raw" or "cinematic"
        or "dream" or "flow" or "playful" or "intimate" ? value : "auto";
    /// <summary>Lyrics keywords: [{ "words": "fire, burn*", "color": "#FF6A1A", "effect": "flicker" }, ...] (effects in
    /// web/lyricsengine.js). Set in the text areas editor. Left out = a starter set (LyricKeywords.cs); [] = none.</summary>
    public JsonElement? LyricKeywords { get; set; }
    /// <summary>The widgets of the scene in that folder, as the JSON array scene.html takes, or null.</summary>
    public string? SceneWidgetsFor(string folder) =>
        SceneWidgets != null && SceneWidgets.TryGetValue(Path.GetFileName(folder.TrimEnd('\\', '/')), out var w) ? w.GetRawText() : null;
    public int ProbeIntervalSeconds { get; set; } = 5;
    /// <summary>Consecutive failed probes before the server counts as down (and the page is reloaded once it is back).</summary>
    public int ProbeFailuresBeforeDown { get; set; } = 3;

    /// <summary>The frame rate a scene runs at: its own, or the program-wide default.</summary>
    public int FpsFor(MonitorConfig t) => t.Fps ?? DefaultFps;

    /// <summary>The volume a wallpaper plays at (0-100): its own, scaled by the master volume, 0 while muted (or while
    /// another program is heard, with "muteWhenOtherSound").</summary>
    public int VolumeFor(MonitorConfig t) =>
        Audio is { Muted: true } || (MuteWhenOtherSound && OtherSoundPlaying) ? 0 :(int)Math.Round((t.Volume ?? 0) * (Audio?.Volume ?? 100) / 100.0);

    static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static HostConfig Load(string path)
    {
        var cfg = JsonSerializer.Deserialize<HostConfig>(File.ReadAllText(path), Json) ?? new HostConfig();
        foreach (var m in cfg.Monitors)
        {
            m.Type = m.Type.ToLowerInvariant();
            if (m.Type is not ("web" or "video" or "scene")) throw new InvalidDataException($"monitor '{m.Match}': type must be \"web\", \"video\" or \"scene\"");
            if (m.Type == "web" && !Uri.TryCreate(m.Url, UriKind.Absolute, out _)) throw new InvalidDataException($"monitor '{m.Match}': web needs an absolute url");
            if (m.Type is "video" or "scene" && string.IsNullOrWhiteSpace(m.Path)) throw new InvalidDataException($"monitor '{m.Match}': {m.Type} needs a path");
            if (m.Background is { } b)
            {
                b.Type = b.Type.ToLowerInvariant();
                if (m.Type != "web") throw new InvalidDataException($"monitor '{m.Match}': background is only for web monitors");
                if (b.Type is not ("scene" or "video") || string.IsNullOrWhiteSpace(b.Path)) throw new InvalidDataException($"monitor '{m.Match}': background needs type \"scene\" or \"video\" and a path");
            }
        }
        if (cfg.Playlists != null)
        {
            foreach (var p in cfg.Playlists) p.Clean();
            cfg.Playlists.RemoveAll(p => p.Name.Length == 0);
            if (cfg.Playlists.Count == 0) cfg.Playlists = null;
        }
        foreach (var m in cfg.Monitors)
            if (m.Playlist != null && cfg.FindPlaylist(m.Playlist) == null) m.Playlist = null; // only existing playlists
        if (cfg.Schedule != null)
        {
            cfg.Schedule.RemoveAll(r => r == null || !r.Clean());
            if (cfg.Schedule.Count == 0) cfg.Schedule = null;
        }
        if (cfg.Location is { } loc && !loc.Clean()) cfg.Location = null;
        cfg.Idle = IdleConfig.Clean(cfg.Idle);
        if (cfg.Oled != null)
        {
            cfg.Oled = cfg.Oled.Where(k => !string.IsNullOrWhiteSpace(k)).Select(k => k.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (cfg.Oled.Count == 0) cfg.Oled = null;
        }
        cfg.Api = ApiConfig.Clean(cfg.Api);
        if (!WeFinder.IsWe(cfg.WallpaperEngineDir) && WeFinder.Find() is { } we) cfg.WallpaperEngineDir = we;
        if (cfg.SceneWidgets != null)
        {
            // Lists only (scene.html checks each widget), keys as folder names, any case.
            var kept = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            foreach (var (k, v) in cfg.SceneWidgets)
                if (!string.IsNullOrWhiteSpace(k) && v.ValueKind == JsonValueKind.Array && v.GetArrayLength() > 0) kept[k.Trim()] = v.Clone();
            cfg.SceneWidgets = kept.Count > 0 ? kept : null;
        }
        if (cfg.LyricKeywords is { } lk && lk.ValueKind != JsonValueKind.Array) cfg.LyricKeywords = null;
        if (cfg.SongServer != null && !(Uri.TryCreate(cfg.SongServer, UriKind.Absolute, out var song) && song.Scheme is "http" or "https")) cfg.SongServer = null;
        if (cfg.SongPort is not (0 or (>= 1024 and <= 65535))) cfg.SongPort = 7651;
        if (!Translator.IsTarget(cfg.TranslateTo)) cfg.TranslateTo = "en";
        if (cfg.TranslateAs is not ("words" or "line")) cfg.TranslateAs = "words";
        cfg.DeepLKey = string.IsNullOrWhiteSpace(cfg.DeepLKey) ? null : cfg.DeepLKey.Trim();
        cfg.LyricPersonality = PersonalityMode(cfg.LyricPersonality);
        cfg.LyricInfluence = Math.Clamp(cfg.LyricInfluence, 0, 100);
        cfg.DefaultFps = Math.Clamp(cfg.DefaultFps, 5, 240);
        cfg.Quality = QualityConfig.Clean(cfg.Quality);
        cfg.Audio = AudioConfig.Clean(cfg.Audio);
        if (cfg.ProbeIntervalSeconds < 1) cfg.ProbeIntervalSeconds = 1;
        if (cfg.ProbeFailuresBeforeDown < 1) cfg.ProbeFailuresBeforeDown = 1;
        return cfg;
    }

    /// <summary>A deep copy, so the menu can edit and save a candidate without touching the running config.</summary>
    public HostConfig Clone() => JsonSerializer.Deserialize<HostConfig>(JsonSerializer.Serialize(this, Json), Json)!;

    static bool backedUp;

    /// <summary>
    /// Writes the config (the Wallpapers menu does this). The result is checked with Load before it replaces the file,
    /// and the first save of a session keeps the previous file as config.json.bak. Comments in the file are not kept.
    /// </summary>
    public void Save(string path)
    {
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        Load(tmp); // throws if what we wrote is not a valid config
        if (!backedUp && File.Exists(path)) { File.Copy(path, path + ".bak", true); backedUp = true; }
        File.Move(tmp, path, true);
    }
}
