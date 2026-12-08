using System.Text.Json;
using System.Text.Json.Serialization;

namespace LAIOWallpaper.Host;

/// <summary>What to show on one monitor.</summary>
internal sealed class MonitorConfig
{
    /// <summary>
    /// Which monitor: its EDID model id (e.g. "XMI27B2", as in the monitor's device path), "primary",
    /// or a GDI device name ("DISPLAY2"). Model ids survive re-plugging and driver reinstalls; DISPLAYn does not.
    /// </summary>
    public string Match { get; set; } = "";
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
    /// <summary>"scene": user properties, as in the project's "general.properties" (e.g. { "camerashake": false }).</summary>
    public JsonElement? Properties { get; set; }
    /// <summary>
    /// "web" only: a scene or video the host draws INSIDE the page, behind its content (M2).
    /// Same fields as a monitor entry: type ("scene" or "video"), path, fps, properties.
    /// The page gets window.laio.background.mount(element); a page that never calls it is "adopted":
    /// its full-screen &lt;video&gt; is paused and hidden and the background goes in the same place.
    /// </summary>
    public MonitorConfig? Background { get; set; }
    /// <summary>Forward mouse input to the page. Defaults to true for "web" and "scene" (cursor effects, parallax), false for "video".</summary>
    public bool? Input { get; set; }
}

internal sealed class HostConfig
{
    public List<MonitorConfig> Monitors { get; set; } = new();
    /// <summary>Suspend a monitor's wallpaper while the foreground window covers that whole monitor (games, video players).</summary>
    public bool PauseWhenFullscreen { get; set; } = true;
    /// <summary>URL prefixes a page may open in their own app or the default browser. Everything else is blocked.</summary>
    public List<string> OpenExternally { get; set; } = new() { "spotify:", "https://open.spotify.com/" };
    /// <summary>Wallpaper Engine install folder. Scenes use its "assets" tree (shared textures, shaders, fonts). Not needed for web or video.</summary>
    public string WallpaperEngineDir { get; set; } = @"C:\Program Files (x86)\Steam\steamapps\common\wallpaper_engine";
    public int ProbeIntervalSeconds { get; set; } = 5;
    /// <summary>Consecutive failed probes before the server counts as down (and the page is reloaded once it is back).</summary>
    public int ProbeFailuresBeforeDown { get; set; } = 3;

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
        if (cfg.ProbeIntervalSeconds < 1) cfg.ProbeIntervalSeconds = 1;
        if (cfg.ProbeFailuresBeforeDown < 1) cfg.ProbeFailuresBeforeDown = 1;
        return cfg;
    }
}
