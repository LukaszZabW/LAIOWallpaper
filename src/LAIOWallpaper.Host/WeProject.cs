using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace LAIOWallpaper.Host;

/// <summary>Resolves Wallpaper Engine project paths (folder, project.json or the content file itself).</summary>
internal static class WeProject
{
    /// <summary>
    /// Returns the project folder and the content file named in its project.json ("file"), and the project type.
    /// A plain video file without a project is returned as its own folder and file, type "video".
    /// </summary>
    public static (string Folder, string? File, string Type) Resolve(string path)
    {
        var full = Path.GetFullPath(path);
        string folder;
        if (Directory.Exists(full)) folder = full;
        else if (System.IO.File.Exists(full))
        {
            folder = Path.GetDirectoryName(full)!;
            var name = Path.GetFileName(full).ToLowerInvariant();
            if (name != "project.json" && !System.IO.File.Exists(Path.Combine(folder, "project.json")))
                return (folder, full, "video"); // a loose video file
        }
        else throw new FileNotFoundException($"not found: {full}");

        var project = Path.Combine(folder, "project.json");
        if (!System.IO.File.Exists(project)) return (folder, null, "unknown");
        using var doc = JsonDocument.Parse(System.IO.File.ReadAllText(project));
        var root = doc.RootElement;
        string type = root.TryGetProperty("type", out var t) ? (t.GetString() ?? "").ToLowerInvariant() : "unknown";
        string? file = root.TryGetProperty("file", out var f) ? f.GetString() : null;
        return (folder, file != null ? Path.Combine(folder, file) : null, type);
    }

    /// <summary>The name a wallpaper's text areas are kept under ("sceneWidgets" in the config): its project folder's
    /// name, or for a loose video file (no project.json), the file's name.</summary>
    public static string Key(string path)
    {
        var p = Resolve(path);
        bool loose = p.File != null && !System.IO.File.Exists(Path.Combine(p.Folder, "project.json"));
        return loose ? Path.GetFileName(p.File!) : Path.GetFileName(p.Folder.TrimEnd('\\', '/'));
    }
}

/// <summary>The scene page and the WebWallGL library, served by hand for a host that isn't mapped to a folder.</summary>
internal static class WebFiles
{
    static readonly string Root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "web"));

    public static CoreWebView2WebResourceResponse Serve(CoreWebView2Environment env, string url)
    {
        var rel = Uri.UnescapeDataString(new Uri(url).AbsolutePath).TrimStart('/');
        bool allowed = rel == "scene.html" || rel == "scenewidgets.js" || rel == "lyricsengine.js" || rel == "scenezones.js"
            || rel.StartsWith("vendor/webwallgl/", StringComparison.Ordinal) || rel.StartsWith("songscene/", StringComparison.Ordinal);
        var file = Path.GetFullPath(Path.Combine(Root, rel));
        if (!allowed || !file.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !System.IO.File.Exists(file))
            return env.CreateWebResourceResponse(null, 404, "Not Found", "");
        var type = Path.GetExtension(file).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" or ".mjs" => "text/javascript; charset=utf-8",
            ".wasm" => "application/wasm",
            ".json" => "application/json",
            _ => "application/octet-stream",
        };
        // Read into memory: WebView2 releases a response stream only when it is garbage-collected, and an open file
        // here would keep the app's own files locked (a rebuild or reinstall then fails).
        return env.CreateWebResourceResponse(new MemoryStream(System.IO.File.ReadAllBytes(file)), 200, "OK", $"Content-Type: {type}");
    }
}

/// <summary>
/// Serves Wallpaper Engine's shared "assets" tree to WebWallGL, which asks for it on the page's own origin:
/// GET /api/local-assets (roots), /api/local-assets/we/materials/index.json (texture names),
/// /api/local-assets/we/&lt;path&gt; (files). Only files inside the assets folder are served.
/// </summary>
internal static class LocalAssets
{
    static readonly Dictionary<string, byte[]> IndexCache = new(StringComparer.OrdinalIgnoreCase);

    public static void Handle(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs a, string weDir)
    {
        var uri = new Uri(a.Request.Uri);
        var path = Uri.UnescapeDataString(uri.AbsolutePath);
        var assets = Path.GetFullPath(Path.Combine(weDir, "assets"));
        var env = core.Environment;
        if (path == "/api/local-assets")
        {
            var ok = Directory.Exists(assets);
            a.Response = Json(env, ok ? $"{{\"ok\":true,\"roots\":[{{\"id\":\"we\",\"dir\":{JsonSerializer.Serialize(assets)}}}]}}" : "{\"ok\":false,\"roots\":[]}");
            return;
        }
        const string prefix = "/api/local-assets/we/";
        if (!path.StartsWith(prefix, StringComparison.Ordinal)) { a.Response = env.CreateWebResourceResponse(null, 404, "Not Found", ""); return; }
        var rel = path[prefix.Length..];
        if (rel == "materials/index.json")
        {
            byte[] body;
            lock (IndexCache)
            {
                if (!IndexCache.TryGetValue(assets, out body!))
                {
                    var mat = Path.Combine(assets, "materials");
                    var names = Directory.Exists(mat)
                        ? Directory.EnumerateFiles(mat, "*.tex", SearchOption.AllDirectories)
                            .Select(f => Path.GetRelativePath(mat, f).Replace('\\', '/')[..^4]).ToList()
                        : new List<string>();
                    body = JsonSerializer.SerializeToUtf8Bytes(new { names });
                    IndexCache[assets] = body;
                }
            }
            a.Response = env.CreateWebResourceResponse(new MemoryStream(body), 200, "OK", "Content-Type: application/json");
            return;
        }
        var file = Path.GetFullPath(Path.Combine(assets, rel));
        if (!file.StartsWith(assets + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !System.IO.File.Exists(file))
        {
            a.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
            return;
        }
        a.Response = env.CreateWebResourceResponse(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), 200, "OK", $"Content-Type: {ContentType(file)}");
    }

    public static string ContentType(string file) => Path.GetExtension(file).ToLowerInvariant() switch
    {
        ".json" => "application/json",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".ttf" => "font/ttf",
        ".otf" => "font/otf",
        ".mp3" => "audio/mpeg",
        ".ogg" => "audio/ogg",
        ".wav" => "audio/wav",
        ".mp4" => "video/mp4",
        ".webm" => "video/webm",
        ".frag" or ".vert" or ".h" or ".glsl" => "text/plain",
        _ => "application/octet-stream",
    };

    static CoreWebView2WebResourceResponse Json(CoreWebView2Environment env, string json) =>
        env.CreateWebResourceResponse(new MemoryStream(System.Text.Encoding.UTF8.GetBytes(json)), 200, "OK", "Content-Type: application/json");
}

/// <summary>
/// A loose scene project on the media host: each path is looked up in the project folder, then in Wallpaper
/// Engine's "assets" folder (shaders/genericimage2.frag, materials/particle/..., which WE resolves from there).
/// Nothing outside those two folders is served. CORS is allowed: the scene page is another origin.
/// </summary>
internal static class ProjectFiles
{
    public static void Handle(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs a, string folder, string weDir)
    {
        var env = core.Environment;
        var rel = Uri.UnescapeDataString(new Uri(a.Request.Uri).AbsolutePath).TrimStart('/');
        foreach (var root in new[] { Path.GetFullPath(folder), Path.GetFullPath(Path.Combine(weDir, "assets")) })
        {
            var file = Path.GetFullPath(Path.Combine(root, rel));
            if (!file.StartsWith(Path.TrimEndingDirectorySeparator(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !System.IO.File.Exists(file)) continue;
            a.Response = env.CreateWebResourceResponse(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), 200, "OK",
                $"Content-Type: {LocalAssets.ContentType(file)}\r\nAccess-Control-Allow-Origin: *");
            return;
        }
        a.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "Access-Control-Allow-Origin: *");
    }
}
