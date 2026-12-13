using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>Lyrics keywords: words that get their own colour and effect wherever they come up in moving lyrics (see
/// web/lyricsengine.js setKeywords). The config's "lyricKeywords" list, or this starter set when it's left out.</summary>
internal static class LyricKeywords
{
    public const int Most = 100;

    // White lyrics get their colour from these: a colour where the word means one (fire, ice, gold, blood, night...),
    // only an effect where it doesn't (boom, crazy, dance, run). Every colour word (and gems, metals...) in its colour;
    // black a dark slate that still reads on a dark wallpaper; "rainbow", "colours" in every colour.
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
      { "words": "broke, broken, break*, glitch*, lost, shatter*", "effect": "glitch" },
      { "words": "red, reds, crimson, scarlet, ruby, rubies, cherry, cherries, maroon", "color": "#FF3B3B", "effect": "glow" },
      { "words": "orange*, tangerine, amber, copper, peach*", "color": "#FF9A3C", "effect": "glow" },
      { "words": "yellow*, lemon*, canary, mustard", "color": "#FFE14D", "effect": "glow" },
      { "words": "green*, emerald*, jade, lime, olive, mint, forest*, leaf, leaves, grass", "color": "#4CE07A", "effect": "glow" },
      { "words": "teal, cyan, turquoise, aqua, aquamarine", "color": "#3EE6D8", "effect": "glow" },
      { "words": "blue, blues, bluer, sapphire*, cobalt, azure, navy, indigo", "color": "#4A8DFF", "effect": "glow" },
      { "words": "purple*, violet*, lilac*, lavender*, plum, amethyst, mauve", "color": "#B566FF", "effect": "glow" },
      { "words": "pink*, rose, roses, rosy, magenta, fuchsia, blush*, bubblegum", "color": "#FF6FC1", "effect": "glow" },
      { "words": "brown*, bronze, chocolate, caramel, coffee, rust*", "color": "#C68A55", "effect": "glow" },
      { "words": "white, whiter, whitest, ivory, pearl*, milk*", "color": "#FFFFFF", "effect": "glow" },
      { "words": "silver*, chrome, steel, platinum, metal*", "color": "#D6DEE8", "effect": "flicker" },
      { "words": "grey, gray, greyer, grayer, ash, ashes, smoke*, smoky, fog*, haze, hazy, mist, misty", "color": "#9AA3AE", "effect": "rise" },
      { "words": "black*, coal, onyx, raven*, ink", "color": "#5A5A6E", "effect": "glow" },
      { "words": "rainbow*, colour*, color*, colorful, colourful, technicolor, prism*, kaleidoscop*", "effect": "rainbow" },
      { "words": "neon", "color": "#FF4FD8", "effect": "flicker" },
      { "words": "glow*, sparkl*, glitter*, shimmer*, twinkl*, glisten*", "color": "#FFE9A8", "effect": "flicker" },
      { "words": "sunset*, sunrise*, dawn, dusk", "color": "#FF8A5C", "effect": "glow" },
      { "words": "poison*, toxic, venom*, acid", "color": "#9BFF3D", "effect": "glitch" }
    ]
    """;

    /// <summary>The list in use: the config's, or the starter set.</summary>
    public static JsonArray For(HostConfig c) =>
        (JsonNode.Parse(c.LyricKeywords is { ValueKind: JsonValueKind.Array } k ? k.GetRawText() : DefaultJson) as JsonArray) ?? new JsonArray();

    public static JsonArray Default => (JsonArray)JsonNode.Parse(DefaultJson)!;

    /// <summary>The starter set as Clean leaves it (an "effect": "none" dropped), for telling it apart from the menu's.</summary>
    public static string DefaultCleaned => Clean(JsonSerializer.Deserialize<JsonElement>(DefaultJson)).ToJsonString();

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
