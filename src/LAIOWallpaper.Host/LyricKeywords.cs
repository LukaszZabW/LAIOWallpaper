using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>Lyrics keywords: words that get their own colour and effect wherever they come up in moving lyrics (see
/// web/lyricsengine.js setKeywords). The config's "lyricKeywords" list, or this starter set when it's left out.</summary>
internal static class LyricKeywords
{
    public const int Most = 100;

    // White lyrics get their colour from these: a colour where the word means one (fire, ice, gold, blood, night...),
    // only an effect where it doesn't (boom, crazy, dance, run).
    static readonly string DefaultJson = """
    [
      { "words": "love, lover*, loving, heart*, kiss*", "color": "#FF4D8D", "effect": "pulse" },
      { "words": "fire, fires, burn*, flame*, hot, heat, blaze*", "color": "#FF6A1A", "effect": "flicker" },
      { "words": "ice, icy, cold, freez*, frozen, snow*, winter", "color": "#8FD8FF", "effect": "glow" },
      { "words": "money, cash, rich, gold*, diamond*, million*", "color": "#FFC83D", "effect": "glow" },
      { "words": "light, lights, shine*, shining, sun, sunshine, sunlight, bright*", "color": "#FFE48A", "effect": "glow" },
      { "words": "star, stars, dream*, wish*", "color": "#E2D2FF", "effect": "flicker" },
      { "words": "night*, dark*, shadow*, midnight, moon", "color": "#A78BFF", "effect": "glow" },
      { "words": "dead, die, dying, kill*, blood*, grave*", "color": "#E0242B", "effect": "shake" },
      { "words": "gun, guns, shoot*, bullet*, war, fight*", "color": "#E0242B", "effect": "glitch" },
      { "words": "devil*, demon*, hell, sin, sins, sinner*, evil", "color": "#C0182F", "effect": "flicker" },
      { "words": "angel*, pray*, soul*, holy, god", "color": "#FFF1C2", "effect": "glow" },
      { "words": "storm*, thunder*, lightning, electric*", "color": "#CFE8FF", "effect": "flicker" },
      { "words": "ocean*, sea, wave*, water*, river*", "color": "#4FC3E8", "effect": "rise" },
      { "words": "high, fly, flying, sky, heaven*, rise, rising, free, freedom", "color": "#9CCBFF", "effect": "rise" },
      { "words": "fall*, fell, rain*, tears, cry*, crying", "color": "#5A9BE8", "effect": "fall" },
      { "words": "alone, lonely, empty, nobody, ghost*", "color": "#AEB8C8", "effect": "none" },
      { "words": "boom, bang, explod*, crash*, loud, scream*, shout*", "effect": "big" },
      { "words": "crazy, insane, wild, mad, psycho, chaos", "effect": "shake" },
      { "words": "dance, dancing, party, club", "effect": "pulse" },
      { "words": "run, running, ran, chase*, escape*, faster", "effect": "shake" },
      { "words": "broke, broken, break*, glitch*, lost, shatter*", "effect": "glitch" }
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
