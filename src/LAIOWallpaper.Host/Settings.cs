using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>One user property of a Wallpaper Engine project ("general.properties" in project.json).</summary>
internal sealed record PropDef(string Key, string Type, string Text, JsonNode? Default, int Order,
    double? Min, double? Max, double? Step, int? Precision, bool Fraction, JsonArray? Options, string? Condition)
{
    /// <summary>Types the menu can edit. "group" and "text" are headings/notes; "file" (web wallpapers) can't be set yet.</summary>
    public bool Editable => Type is "bool" or "color" or "slider" or "combo" or "textinput" or "scenetexture";
}

/// <summary>
/// Per-wallpaper settings: the project's own properties plus the host's extras (frame rate, volume, picture).
/// Values from the menu are checked against the project before they are stored; only values that differ from the
/// project's defaults are kept, so a wallpaper update that changes a default still takes effect.
/// </summary>
internal static class Settings
{
    public static List<PropDef> ReadSchema(string projectFolder)
    {
        var list = new List<PropDef>();
        var file = Path.Combine(projectFolder, "project.json");
        if (!File.Exists(file)) return list;
        JsonNode? root;
        try { root = JsonNode.Parse(File.ReadAllText(file), documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip }); }
        catch (JsonException) { return list; }
        if (root is not JsonObject r || r["general"] is not JsonObject g || g["properties"] is not JsonObject props) return list;
        int i = 0;
        foreach (var (key, node) in props)
        {
            if (node is not JsonObject p) continue;
            string type = Str(p["type"]) ?? "";
            list.Add(new PropDef(key, type, Str(p["text"]) ?? key, p["value"]?.DeepClone(), (int)(Num(p["order"]) ?? 1000 + i++),
                Num(p["min"]), Num(p["max"]), Num(p["step"]), (int?)Num(p["precision"]), p["fraction"]?.GetValueKind() == JsonValueKind.True,
                p["options"] as JsonArray is { } o ? (JsonArray)o.DeepClone() : null, Str(p["condition"])));
        }
        return list.OrderBy(d => d.Order).ToList();
    }

    /// <summary>
    /// Merges <paramref name="changes"/> into <paramref name="current"/>. Unknown keys are refused, each value is
    /// coerced to its property's type (sliders clamped to their range), and values equal to the default are dropped.
    /// Returns the values to store (null when everything is default) and the values to send to the running wallpaper.
    /// </summary>
    public static (JsonElement? Stored, JsonObject Live) Merge(List<PropDef> schema, JsonElement? current, JsonObject changes)
    {
        var byKey = schema.ToDictionary(d => d.Key);
        var stored = current is { ValueKind: JsonValueKind.Object } c ? (JsonObject)JsonNode.Parse(c.GetRawText())! : new JsonObject();
        var live = new JsonObject();
        foreach (var (key, raw) in changes)
        {
            if (!byKey.TryGetValue(key, out var def) || !def.Editable) throw new InvalidOperationException($"\"{key}\" isn't a setting of this wallpaper.");
            var value = Coerce(def, raw) ?? throw new InvalidOperationException($"\"{def.Text}\": that value isn't allowed.");
            live[key] = value.DeepClone();
            if (SameAsDefault(def, value)) stored.Remove(key); else stored[key] = value;
        }
        // Drop stale keys (a wallpaper update removed or renamed them) so the file doesn't collect junk.
        foreach (var k in stored.Select(kv => kv.Key).ToList()) if (!byKey.ContainsKey(k)) stored.Remove(k);
        return (stored.Count == 0 ? null : JsonSerializer.Deserialize<JsonElement>(stored.ToJsonString()), live);
    }

    /// <summary>Every editable property at its default: what the running wallpaper gets on "Reset".</summary>
    public static JsonObject Defaults(List<PropDef> schema)
    {
        var o = new JsonObject();
        foreach (var d in schema) if (d.Editable && d.Default != null) o[d.Key] = d.Default.DeepClone();
        return o;
    }

    static JsonNode? Coerce(PropDef d, JsonNode? v)
    {
        if (v == null) return null;
        switch (d.Type)
        {
            case "bool":
                return v.GetValueKind() switch { JsonValueKind.True => true, JsonValueKind.False => false, _ => null };
            case "slider":
            {
                if (Num(v) is not double x || double.IsNaN(x) || double.IsInfinity(x)) return null;
                if (d.Min is double lo && x < lo) x = lo;
                if (d.Max is double hi && x > hi) x = hi;
                if (!d.Fraction) x = Math.Round(x);
                return JsonValue.Create(x);
            }
            case "color":
            {
                var parts = (Str(v) ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 3) return null;
                var f = new double[3];
                for (int i = 0; i < 3; i++)
                {
                    if (!double.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out f[i]) || double.IsNaN(f[i])) return null;
                    f[i] = Math.Clamp(f[i], 0, 1);
                }
                return string.Join(' ', f.Select(x => x.ToString("0.######", CultureInfo.InvariantCulture)));
            }
            case "combo":
            {
                // The stored value keeps the option's own JSON kind ("0" stays a string, 5 stays a number).
                var want = Str(v) ?? (Num(v) is double n ? n.ToString(CultureInfo.InvariantCulture) : null);
                foreach (var o in d.Options ?? new JsonArray())
                {
                    var ov = o?["value"];
                    var s = Str(ov) ?? (Num(ov) is double m ? m.ToString(CultureInfo.InvariantCulture) : null);
                    if (s != null && s == want) return ov!.DeepClone();
                }
                return null;
            }
            case "textinput":
            {
                var s = Str(v);
                return s == null ? null : s.Length > 2000 ? s[..2000] : s;
            }
            case "scenetexture":
            {
                // A picture on this computer (stored as its full path, as Wallpaper Engine does), or "" for none.
                var s = Str(v);
                if (s == null) return null;
                if (s.Length == 0) return "";
                return UserImages.LocalPath(s) is { } p && File.Exists(p) ? p : null;
            }
            default: return null;
        }
    }

    static bool SameAsDefault(PropDef d, JsonNode value)
    {
        var def = d.Default;
        if (d.Type == "scenetexture") return (Str(value) ?? "") == (Str(def) ?? "");
        if (def == null) return false;
        if (d.Type == "color")
        {
            var a = Rgb(Str(value)); var b = Rgb(Str(def));
            return a != null && b != null && a.Zip(b).All(p => Math.Abs(p.First - p.Second) <= 1 / 255.0);
        }
        if (d.Type == "slider" && Num(value) is double x && Num(def) is double y) return Math.Abs(x - y) < 1e-6;
        if (d.Type == "combo") return (Str(value) ?? Num(value)?.ToString(CultureInfo.InvariantCulture)) == (Str(def) ?? Num(def)?.ToString(CultureInfo.InvariantCulture));
        return JsonNode.DeepEquals(value, def);
    }

    static double[]? Rgb(string? s)
    {
        var p = (s ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (p.Length < 3) return null;
        var r = new double[3];
        for (int i = 0; i < 3; i++) if (!double.TryParse(p[i], NumberStyles.Float, CultureInfo.InvariantCulture, out r[i])) return null;
        return r;
    }

    static string? Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    static double? Num(JsonNode? n)
    {
        if (n is not JsonValue v) return null;
        if (v.GetValueKind() == JsonValueKind.Number) return v.GetValue<double>();
        if (v.TryGetValue<string>(out var s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return d;
        return null;
    }

    public static PictureConfig? CleanPicture(PictureConfig? p)
    {
        if (p == null) return null;
        // 50 is "unchanged": left out, so the file holds only the adjustments actually made.
        int? C(int? v) => v is int x && Math.Clamp(x, 0, 100) is var c && c != 50 ? c : null;
        var r = new PictureConfig { Brightness = C(p.Brightness), Contrast = C(p.Contrast), Saturation = C(p.Saturation), Hue = C(p.Hue) };
        return r.IsNeutral ? null : r;
    }

    /// <summary>
    /// Wallpaper Engine's picture adjustments in a set of saved values (its config.json, or a preset's "preset"):
    /// "wec_brs" brightness, "wec_con" contrast, "wec_sa" saturation, "wec_hue" hue, all 0-100 with 50 = unchanged,
    /// used only when "wec_e" is true. Null when they are off or all neutral.
    /// </summary>
    public static PictureConfig? PictureFromWe(JsonObject? v)
    {
        if (v?["wec_e"] is not JsonValue e || e.GetValueKind() != JsonValueKind.True) return null;
        int? P(string k) => Num(v[k]) is double d ? (int)Math.Round(d) : null;
        return CleanPicture(new PictureConfig { Brightness = P("wec_brs"), Contrast = P("wec_con"), Saturation = P("wec_sa"), Hue = P("wec_hue") });
    }

    // ---------------------------------------------------------------- Wallpaper Engine's saved values

    /// <summary>
    /// The values Wallpaper Engine saved for this project (its config.json, "wproperties", keyed by the content file
    /// and then by monitor). Takes the first monitor's. Only keys seen in real files are read: the project's own
    /// properties, and the picture adjustments (<see cref="PictureFromWe"/>).
    /// </summary>
    public static (JsonObject Props, PictureConfig? Picture)? FromWallpaperEngine(string weDir, string projectFolder, List<PropDef> schema)
    {
        var file = Path.Combine(weDir, "config.json");
        if (!File.Exists(file)) return null;
        JsonNode? root;
        try
        {
            using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            root = JsonNode.Parse(fs);
        }
        catch (Exception ex) { Log.Write($"settings: can't read Wallpaper Engine's config: {ex.Message}"); return null; }
        if (root is not JsonObject top) return null;
        var folder = Path.GetFullPath(projectFolder).TrimEnd('\\');
        var defs = schema.Where(d => d.Editable).ToDictionary(d => d.Key);
        foreach (var (_, user) in top)
        {
            if (user is not JsonObject u || u["wproperties"] is not JsonObject wp) continue;
            foreach (var (path, perMonitor) in wp)
            {
                string? dir;
                try { var full = Path.GetFullPath(path.Replace('/', '\\')); dir = Directory.Exists(full) ? full : Path.GetDirectoryName(full); }
                catch { continue; }
                if (dir == null || !string.Equals(dir.TrimEnd('\\'), folder, StringComparison.OrdinalIgnoreCase)) continue;
                if (perMonitor is not JsonObject mons) continue;
                foreach (var (_, vals) in mons)
                {
                    if (vals is not JsonObject v) continue;
                    var props = new JsonObject();
                    // A value this project can't take (an old option, a wrong type) is skipped rather than failing the import.
                    foreach (var (k, x) in v) if (defs.TryGetValue(k, out var def) && Coerce(def, x) != null) props[k] = x!.DeepClone();
                    return (props, PictureFromWe(v));
                }
            }
        }
        return null;
    }
}
