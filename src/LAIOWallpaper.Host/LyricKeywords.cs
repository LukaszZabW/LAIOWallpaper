using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>Lyrics keywords: words that get their own colour and effect wherever they come up in moving lyrics (see
/// web/lyricsengine.js setKeywords). The config's "lyricKeywords" list, or this starter set when it's left out.</summary>
internal static class LyricKeywords
{
    public const int Most = 100;

    static readonly string DefaultJson = """
    [
      { "words": "love, lover*, loving, heart*, kiss*", "color": "#FF4FA3", "effect": "pulse" },
      { "words": "fire, fires, burn*, flame*, hot, heat", "color": "#FF6A1A", "effect": "flicker" },
      { "words": "ice, icy, cold, freez*, frozen, snow", "color": "#8FE3FF", "effect": "glow" },
      { "words": "money, cash, rich, gold*, diamond*", "color": "#FFD23F", "effect": "glow" },
      { "words": "dead, die, dying, kill*, blood*", "color": "#FF2A2A", "effect": "shake" },
      { "words": "boom, bang, explod*, crash*, loud", "color": "#FFFFFF", "effect": "big" },
      { "words": "crazy, insane, wild, mad, psycho", "effect": "rainbow" },
      { "words": "high, fly, flying, sky, heaven*, rise", "color": "#A8D8FF", "effect": "rise" },
      { "words": "fall*, fell, rain*, tears, cry*, crying", "color": "#5AA9FF", "effect": "fall" },
      { "words": "night*, dark*, shadow*, midnight", "color": "#A77BFF", "effect": "glow" },
      { "words": "broke, broken, break*, glitch*, lost", "effect": "glitch" }
    ]
    """;

    /// <summary>The list in use: the config's, or the starter set.</summary>
    public static JsonArray For(HostConfig c) =>
        (JsonNode.Parse(c.LyricKeywords is { ValueKind: JsonValueKind.Array } k ? k.GetRawText() : DefaultJson) as JsonArray) ?? new JsonArray();

    public static JsonArray Default => (JsonArray)JsonNode.Parse(DefaultJson)!;

    /// <summary>Entries the menu sent, kept to objects with words and a colour or effect.</summary>
    public static JsonArray Clean(JsonElement list)
    {
        var o = new JsonArray();
        if (list.ValueKind != JsonValueKind.Array) return o;
        foreach (var x in list.EnumerateArray().Take(Most))
        {
            if (x.ValueKind != JsonValueKind.Object) continue;
            string S(string k) => x.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()!.Trim() : "";
            var words = S("words");
            if (words.Length == 0) continue;
            var e = new JsonObject { ["words"] = words.Length > 400 ? words[..400] : words };
            if (System.Text.RegularExpressions.Regex.IsMatch(S("color"), "^#[0-9A-Fa-f]{6}$")) e["color"] = S("color").ToUpperInvariant();
            if (S("effect") is { Length: > 0 and < 20 } fx && fx != "none") e["effect"] = fx;
            o.Add(e);
        }
        return o;
    }

    /// <summary>The message a scene page takes them in.</summary>
    public static string Message(JsonArray list) => new JsonObject { ["t"] = "keywords", ["list"] = list.DeepClone() }.ToJsonString();
}
