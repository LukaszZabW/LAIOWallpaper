using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace LAIOWallpaper.Host;

/// <summary>
/// Pictures chosen for a scene's image options ("scenetexture" properties, e.g. Pixels' custom images). Settings keep
/// the picture's own path, as Wallpaper Engine does. Pages get an address on <see cref="Host"/> instead (WebWallGL
/// loads an option's picture from a URL), and each window serves only the pictures its own settings name.
/// </summary>
internal static class UserImages
{
    public const string Host = "images.laiowallpaper.example";
    public const string DialogFilter = "Pictures (*.png, *.jpg, *.gif, *.webp, *.bmp)|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp";
    static readonly string[] Extensions = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"];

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
                    ? env.CreateWebResourceResponse(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), 200, "OK",
                        $"Content-Type: {ContentType(file)}\r\nAccess-Control-Allow-Origin: *")
                    : env.CreateWebResourceResponse(null, 404, "Not Found", "Access-Control-Allow-Origin: *");
            }
            catch (Exception ex) { Log.Write($"images: {a.Request.Uri}: {ex.Message}"); }
        };
    }

    static string ContentType(string file) => Path.GetExtension(file).ToLowerInvariant() == ".bmp" ? "image/bmp" : LocalAssets.ContentType(file);
}
