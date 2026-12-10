using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace LAIOWallpaper.Host;

/// <summary>
/// Pictures and videos chosen for a scene's image options ("scenetexture" properties, e.g. Pixels' custom images or
/// Retro Room's custom video). Settings keep the file's own path, as Wallpaper Engine does. Pages get an address on <see cref="Host"/> instead (WebWallGL
/// loads an option's picture from a URL), and each window serves only the pictures its own settings name.
/// </summary>
internal static class UserImages
{
    public const string Host = "images.laiowallpaper.example";
    public const string DialogFilter =
        "Pictures and videos|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.mp4;*.webm;*.m4v;*.mov" +
        "|Pictures (*.png, *.jpg, *.gif, *.webp, *.bmp)|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp" +
        "|Videos (*.mp4, *.webm, *.m4v, *.mov)|*.mp4;*.webm;*.m4v;*.mov";
    static readonly string[] Extensions = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".mp4", ".webm", ".m4v", ".mov"];
    const long MaxChunk = 8 << 20; // a range answer holds at most this much (a video asks for "bytes=N-")

    /// <summary>The full path of a picture named by a setting (a Windows path with either slash, or a file: URL);
    /// null when the value isn't one.</summary>
    public static string? LocalPath(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var v = value.Trim();
        if (v.StartsWith("file:", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(v, UriKind.Absolute, out var u) || !u.IsFile) return null;
            v = u.LocalPath;
        }
        v = v.Replace('/', '\\');
        if (!Path.IsPathFullyQualified(v)) return null;
        try { v = Path.GetFullPath(v); } catch { return null; }
        return Extensions.Contains(Path.GetExtension(v).ToLowerInvariant()) ? v : null;
    }

    public static string Url(string path) => $"https://{Host}/{Token(path)}/{Uri.EscapeDataString(Path.GetFileName(path))}";

    static string Token(string path) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path.ToLowerInvariant())))[..16].ToLowerInvariant();

    /// <summary>A project's image option keys.</summary>
    public static HashSet<string> Keys(IEnumerable<PropDef> schema) => schema.Where(d => d.Type == "scenetexture").Select(d => d.Key).ToHashSet();

    /// <summary>Settings as a page gets them: image options' paths become addresses on <see cref="Host"/>.</summary>
    public static JsonObject ForPage(JsonObject props, ICollection<string> keys)
    {
        foreach (var k in keys)
            if (props[k] is JsonValue v && v.TryGetValue<string>(out var s) && LocalPath(s) is { } p) props[k] = Url(p);
        return props;
    }

    /// <inheritdoc cref="ForPage(JsonObject, ICollection{string})"/>
    public static JsonElement? ForPage(JsonElement? props, string projectFolder)
    {
        if (props is not { ValueKind: JsonValueKind.Object } p) return props;
        var keys = Keys(Settings.ReadSchema(projectFolder));
        if (keys.Count == 0) return props;
        var o = ForPage((JsonObject)JsonNode.Parse(p.GetRawText())!, keys);
        return JsonSerializer.Deserialize<JsonElement>(o.ToJsonString());
    }

    /// <summary>Answers requests to <see cref="Host"/> with the pictures that <paramref name="settings"/> names now
    /// (read at each request, so a change from the menu is served at once). Anything else gets 404.</summary>
    public static void Serve(CoreWebView2 core, Func<JsonElement?> settings)
    {
        core.AddWebResourceRequestedFilter($"https://{Host}/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, a) =>
        {
            if (!a.Request.Uri.StartsWith($"https://{Host}/", StringComparison.OrdinalIgnoreCase)) return;
            var env = core.Environment;
            try
            {
                var token = new Uri(a.Request.Uri).AbsolutePath.Trim('/').Split('/')[0];
                string? file = null;
                if (settings() is { ValueKind: JsonValueKind.Object } s)
                    foreach (var prop in s.EnumerateObject())
                        if (prop.Value.ValueKind == JsonValueKind.String && LocalPath(prop.Value.GetString()) is { } p && Token(p) == token) { file = p; break; }
                a.Response = file != null && File.Exists(file)
                    ? Respond(env, file, a.Request.Headers.Contains("Range") ? a.Request.Headers.GetHeader("Range") : null)
                    : env.CreateWebResourceResponse(null, 404, "Not Found", "Access-Control-Allow-Origin: *");
            }
            catch (Exception ex) { Log.Write($"images: {a.Request.Uri}: {ex.Message}"); }
        };
    }

    /// <summary>The whole file, or the byte range a video asks for (206, at most <see cref="MaxChunk"/>), so it can seek
    /// and loop.</summary>
    static CoreWebView2WebResourceResponse Respond(CoreWebView2Environment env, string file, string? range)
    {
        var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var len = fs.Length;
        var head = $"Content-Type: {ContentType(file)}\r\nAccess-Control-Allow-Origin: *\r\nAccept-Ranges: bytes";
        var m = range == null ? null : System.Text.RegularExpressions.Regex.Match(range, @"^\s*bytes=(\d*)-(\d*)\s*$");
        if (m is not { Success: true } || (m.Groups[1].Value == "" && m.Groups[2].Value == ""))
            return env.CreateWebResourceResponse(fs, 200, "OK", $"{head}\r\nContent-Length: {len}");
        long start, end;
        if (m.Groups[1].Value == "") { start = Math.Max(0, len - long.Parse(m.Groups[2].Value)); end = len - 1; } // "bytes=-N": the last N
        else { start = long.Parse(m.Groups[1].Value); end = m.Groups[2].Value == "" ? len - 1 : Math.Min(long.Parse(m.Groups[2].Value), len - 1); }
        if (start >= len || end < start)
        {
            fs.Dispose();
            return env.CreateWebResourceResponse(null, 416, "Range Not Satisfiable", $"{head}\r\nContent-Range: bytes */{len}");
        }
        end = Math.Min(end, start + MaxChunk - 1);
        var buf = new byte[end - start + 1];
        using (fs) { fs.Position = start; fs.ReadExactly(buf); }
        return env.CreateWebResourceResponse(new MemoryStream(buf), 206, "Partial Content",
            $"{head}\r\nContent-Range: bytes {start}-{end}/{len}\r\nContent-Length: {buf.Length}");
    }

    static string ContentType(string file) => Path.GetExtension(file).ToLowerInvariant() switch
    {
        ".bmp" => "image/bmp",
        ".m4v" or ".mov" => "video/mp4", // Chromium plays H.264 in these when it's told mp4
        _ => LocalAssets.ContentType(file),
    };
}
