using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LAIOWallpaper.Host;

/// <summary>
/// Lyrics translated line by line, for the subtitles under a song in another language. By Google Translate's free web
/// endpoint (the one browser add-ons use: no key, but unofficial, so it may refuse at times), or by DeepL when the
/// user gives a DeepL API key (a free one ends in ":fx"). Each song's lines go out once: the result is kept in
/// %LOCALAPPDATA%\LAIOWallpaper\lyrics-translations, under a hash of the song, the lines, the language and the service.
/// Nothing is logged but counts.
/// </summary>
internal static class Translator
{
    /// <summary>Languages to translate into (code, name), as the menu offers them.</summary>
    public static readonly (string Code, string Name)[] Targets =
    [
        ("en", "English"), ("de", "German"), ("pl", "Polish"), ("es", "Spanish"), ("fr", "French"), ("it", "Italian"),
        ("pt", "Portuguese"), ("nl", "Dutch"), ("sv", "Swedish"), ("da", "Danish"), ("fi", "Finnish"), ("cs", "Czech"),
        ("tr", "Turkish"), ("uk", "Ukrainian"), ("ru", "Russian"), ("ja", "Japanese"), ("ko", "Korean"), ("zh", "Chinese"),
    ];
    public static bool IsTarget(string? code) => Targets.Any(t => t.Code == code);

    static readonly HttpClient Http = MakeHttp();
    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LAIOWallpaper", "lyrics-translations");
    const int Chunk = 40, ChunkChars = 3500;

    static HttpClient MakeHttp()
    {
        var h = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        h.DefaultRequestHeaders.UserAgent.ParseAdd($"LAIOWallpaper/{Program.Version}");
        return h;
    }

    /// <summary>Why a translation didn't come: Reached false = try again later (not reached, busy); a refusal (a bad
    /// key, DeepL's month used up) says so in Message and is not retried until the settings change.</summary>
    public sealed class Refused(string message, bool retry) : Exception(message) { public bool Retry { get; } = retry; }

    /// <summary>Per line, its translation, or null (an empty or ♪ line, one that is the same in both languages).
    /// From: the language the service found ("" when unknown).</summary>
    public sealed record Result(string?[] Lines, string From);

    public static string KeyOf(string service, string to, string title, string artist, IReadOnlyList<string> lines) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{service}\0{to}\0{title}\0{artist}\0{string.Join("\n", lines)}")))[..24].ToLowerInvariant();

    /// <summary>A line worth translating: has letters (not only ♪, punctuation, "ooh").</summary>
    static bool Wordy(string line) => line.Any(char.IsLetter);

    /// <summary>The translation of these lines into `to`, from the cache or the service. from: the lyrics' language as
    /// Spotify says ("" = let the service find it).</summary>
    public static async Task<(Result R, bool Fresh)> GetAsync(string key, IReadOnlyList<string> lines, string from, string to, string? deeplKey, CancellationToken stop)
    {
        var file = Path.Combine(Dir, key + ".json");
        if (Read(file, lines.Count) is { } cached) return (cached, false);
        // Each line once (a chorus comes back word for word), in order.
        var unique = lines.Select(l => l.Replace('♪', ' ').Trim()).Where(Wordy).Distinct().ToList();
        var got = new Dictionary<string, string>();
        string found = "";
        foreach (var part in Parts(unique))
        {
            var (tr, f) = deeplKey != null ? await DeepLAsync(part, from, to, deeplKey, stop) : await GoogleAsync(part, from, to, stop);
            for (int i = 0; i < part.Count; i++) got[part[i]] = tr[i];
            if (found.Length == 0) found = f;
        }
        var outLines = lines.Select(l =>
        {
            var k = l.Replace('♪', ' ').Trim();
            return got.TryGetValue(k, out var t) && Same(k, t) == false ? t : null;
        }).ToArray();
        var r = new Result(outLines, found);
        Write(file, r);
        return (r, true);
    }

    // Groups of lines for one request each: at most `most` lines and about ChunkChars letters.
    static IEnumerable<List<string>> Parts(List<string> lines, int most = Chunk)
    {
        var part = new List<string>(); int chars = 0;
        foreach (var l in lines)
        {
            if (part.Count > 0 && (part.Count >= most || chars + l.Length > ChunkChars)) { yield return part; part = []; chars = 0; }
            part.Add(l); chars += l.Length + 1;
        }
        if (part.Count > 0) yield return part;
    }

    // Words on their own (the subtitles' "under each word"): each word or phrase as the lyrics engine splits a line
    // (toksOf: Japanese and Chinese in phrases, a particle kept with its word), translated alone, so it reads word for
    // word ("star", "fall", "before"). One dictionary per service and language, kept in lyrics-translations
    // (words-google-en.json...) for every song: a word sung in many songs goes out once. Each word goes out as the
    // language its letters are (Korean letters as Korean, kana as Japanese, Chinese characters alone as the song's
    // Japanese or Chinese), and is kept under it ("ja|手紙" and "zh|手紙" differ): a Korean word asked as Japanese came
    // back wrong. Two pages asking at once: one after the other, the second finding the first's words. A word the
    // same in both languages (a name, an English word) is kept as none: known, not shown. At most 40,000 words are
    // kept (the newest). A word alone has more than one meaning (まだ: "still" or "not yet"): Google's others are kept
    // with it, first its own pick, and Pick chooses by the line it is sung in (a dictionary of the version before,
    // with one meaning a word, is asked again).
    static readonly SemaphoreSlim WordLock = new(1, 1);
    static Dictionary<string, string[]>? wordMap;
    static string? wordFile;
    const int MostWords = 40_000;

    /// <summary>The words' translations known, each its meanings (the service's pick first; none for one the same
    /// in both languages: words not in Known have none yet), how many were asked of the service, and why it stopped
    /// (a Refused, an HttpRequestException...: the words it had translated by then are kept and known). songFrom: the
    /// song's language (LangOf), for words in Chinese characters only. offline: the dictionary only (the service
    /// refused a moment ago).</summary>
    public static async Task<(Dictionary<string, string[]> Known, int Asked, Exception? Error)> WordsAsync(IReadOnlyList<string> list, string songFrom, string to, string? deeplKey, bool offline, CancellationToken stop)
    {
        var file = Path.Combine(Dir, $"words-{(deeplKey != null ? "deepl" : "google")}-{to}.json");
        await WordLock.WaitAsync(stop);
        try
        {
            if (wordFile != file || wordMap == null) { wordMap = ReadWords(file); wordFile = file; }
            var map = wordMap;
            var want = list.Where(w => w.Length is > 0 and <= 60 && Regex.IsMatch(w, @"[^\P{L}\p{IsBasicLatin}\p{IsLatin-1Supplement}\p{IsLatinExtended-A}\p{IsLatinExtended-B}\p{IsLatinExtendedAdditional}]"))
                .Distinct().ToList();
            string KeyOf(string w) => $"{FromOf(w, songFrom)}|{w}";
            int asked = 0; Exception? error = null;
            try
            {
                if (!offline)
                foreach (var group in want.Where(w => !map.ContainsKey(KeyOf(w))).GroupBy(w => FromOf(w, songFrom)))
                    foreach (var part in Parts(group.ToList(), 25))
                    {
                        var tr = deeplKey != null ? (await DeepLAsync(part, group.Key, to, deeplKey, stop)).Lines.Select(t => new[] { t }).ToArray()
                            : await GoogleWordsAsync(part, group.Key, to, stop);
                        for (int i = 0; i < part.Count; i++)
                        {
                            var w = part[i];
                            map[KeyOf(w)] = Same(w, tr[i][0]) ? [] : tr[i].Select(t => t.Trim()).Where(t => !Same(w, t))
                                .DistinctBy(t => t.ToLowerInvariant()).Take(4).ToArray();
                        }
                        asked += part.Count;
                    }
            }
            catch (Exception ex) when (ex is Refused or HttpRequestException or JsonException or IOException or (TaskCanceledException and not { CancellationToken.IsCancellationRequested: true }))
            { error = ex; }
            finally { if (asked > 0) WriteWords(file, map); }
            return (want.Where(w => map.ContainsKey(KeyOf(w))).ToDictionary(w => w, w => map[KeyOf(w)]), asked, error);
        }
        finally { WordLock.Release(); }
    }

    static Dictionary<string, string[]> ReadWords(string file)
    {
        try
        {
            // (a word kept as one string, by the version before: left out, asked again with its other meanings)
            if (File.Exists(file) && JsonNode.Parse(File.ReadAllText(file)) is JsonObject o)
                return o.Where(kv => kv.Value is JsonArray a && a.All(x => x?.GetValueKind() == JsonValueKind.String))
                    .ToDictionary(kv => kv.Key, kv => ((JsonArray)kv.Value!).Select(x => x!.GetValue<string>()).ToArray());
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException) { }
        return new();
    }

    static void WriteWords(string file, Dictionary<string, string[]> map)
    {
        try
        {
            Directory.CreateDirectory(Dir);
            var keep = map.Count > MostWords ? map.Skip(map.Count - MostWords) : map; // (in the order they were added)
            var o = new JsonObject();
            foreach (var (k, v) in keep) o[k] = new JsonArray(v.Select(x => (JsonNode)x).ToArray());
            File.WriteAllText(file, o.ToJsonString());
            if (map.Count > MostWords) { wordMap = keep.ToDictionary(kv => kv.Key, kv => kv.Value); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    // A word's language, by its letters: Korean, Japanese (kana), Chinese characters alone as the song's (Japanese
    // or Chinese; Chinese when it says neither and has no kana), anything else as the song's ("": the service finds it).
    static string FromOf(string w, string songFrom)
    {
        if (Regex.IsMatch(w, @"\p{IsHangulSyllables}|\p{IsHangulJamo}|\p{IsHangulCompatibilityJamo}")) return "ko";
        if (Regex.IsMatch(w, @"\p{IsHiragana}|\p{IsKatakana}")) return "ja";
        if (Regex.IsMatch(w, @"\p{IsCJKUnifiedIdeographs}")) return songFrom is "ja" or "zh" ? songFrom : "zh";
        return songFrom;
    }

    /// <summary>The lyrics' language for the service, when Spotify gives none: Japanese where there is kana, Korean
    /// where there are Korean letters, else "" (the service finds it). A word alone is easily taken for another
    /// language (kanji alone for Chinese), so it goes out with the song's.</summary>
    public static string LangOf(string lang, IReadOnlyList<string> lines)
    {
        var primary = lang.Split('-', '_')[0].ToLowerInvariant();
        if (Regex.IsMatch(primary, "^[a-z]{2,3}$") && primary is not ("und" or "mul" or "zxx" or "mis")) return primary;
        var text = string.Concat(lines);
        return Regex.IsMatch(text, @"\p{IsHiragana}|\p{IsKatakana}") ? "ja" : Regex.IsMatch(text, @"\p{IsHangulSyllables}") ? "ko" : "";
    }

    // The same words (a line already in the language): not shown twice.
    static bool Same(string a, string b)
    {
        static string Bare(string s) => new(s.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());
        var x = Bare(a);
        return x.Length == 0 || x == Bare(b) || Bare(b).Length == 0;
    }

    // Google: the lines joined by newlines in one request; the answer's sentences joined again, split at the newlines.
    // Only an answer with exactly as many lines is taken; otherwise each line on its own (never shifted).
    static async Task<(string[] Lines, string From)> GoogleAsync(List<string> lines, string from, string to, CancellationToken stop)
    {
        var (text, found) = await GoogleOnceAsync(string.Join("\n", lines), from, to, stop);
        var split = text.Split('\n').Select(s => s.Trim()).ToArray();
        if (split.Length == lines.Count) return (split, found);
        var each = new string[lines.Count];
        for (int i = 0; i < lines.Count; i++) each[i] = (await GoogleOnceAsync(lines[i], from, to, stop)).Text.Replace('\n', ' ').Trim();
        return (each, found);
    }

    static async Task<(string Text, string From)> GoogleOnceAsync(string q, string from, string to, CancellationToken stop)
    {
        var n = await GoogleRawAsync(q, from, to, "", stop);
        var found = n?.Count > 2 && n[2]?.GetValueKind() == JsonValueKind.String ? n[2]!.GetValue<string>() : "";
        return (TextOf(n), found);
    }

    // Google's answer as it comes; more: more of it ("&dt=at": each piece's other translations, in [5]).
    static async Task<JsonArray?> GoogleRawAsync(string q, string from, string to, string more, CancellationToken stop)
    {
        // (Spotify's codes are mostly ISO ones, "ja", "ko"; anything else: Google finds the language)
        var sl = Regex.IsMatch(from, "^[a-z]{2,3}$") ? from : "auto";
        var url = $"https://translate.googleapis.com/translate_a/single?client=gtx&sl={sl}&tl={to}&dt=t{more}";
        using var body = new FormUrlEncodedContent([new("q", q)]);
        using var res = await Http.PostAsync(url, body, stop);
        if (res.StatusCode == HttpStatusCode.TooManyRequests || (int)res.StatusCode >= 500) throw new Refused("Google Translate is busy; trying again later.", retry: true);
        if (!res.IsSuccessStatusCode) throw new Refused($"Google Translate refused ({(int)res.StatusCode}). Add a DeepL key to use DeepL instead.", retry: true);
        return JsonNode.Parse(await res.Content.ReadAsStringAsync(stop)) as JsonArray;
    }

    static string TextOf(JsonArray? n)
    {
        var sb = new StringBuilder();
        if (n?[0] is JsonArray segs)
            foreach (var s in segs)
                if (s is JsonArray a && a.Count > 0 && a[0]?.GetValueKind() == JsonValueKind.String) sb.Append(a[0]!.GetValue<string>());
        return sb.ToString();
    }

    // Words, joined by newlines as lines are: per word, its meanings, Google's pick first, then the others it gives
    // for a word that came back as one piece (in [5]: each piece's source and its translations, a "\n" piece between
    // two words). An answer with another number of lines: each word on its own.
    static async Task<string[][]> GoogleWordsAsync(List<string> words, string from, string to, CancellationToken stop)
    {
        var n = await GoogleRawAsync(string.Join("\n", words), from, to, "&dt=at", stop);
        var text = TextOf(n).Split('\n').Select(s => s.Trim()).ToArray();
        if (text.Length != words.Count)
        {
            var each = new string[words.Count][];
            for (int i = 0; i < words.Count; i++)
            {
                var one = await GoogleRawAsync(words[i], from, to, "&dt=at", stop);
                var t = TextOf(one).Replace('\n', ' ').Trim();
                each[i] = MeaningsOf(t, PiecesOf(one, 1)?[0]);
            }
            return each;
        }
        var pieces = PiecesOf(n, words.Count);
        return words.Select((_, i) => MeaningsOf(text[i], pieces?[i])).ToArray();
    }

    // [5]'s pieces by line (null: they don't add up to `lines`, or a piece runs over a line's end).
    static List<JsonArray>[]? PiecesOf(JsonArray? n, int lines)
    {
        if (n is not { Count: > 5 } || n[5] is not JsonArray all) return null;
        var by = Enumerable.Range(0, lines).Select(_ => new List<JsonArray>()).ToArray();
        int line = 0;
        foreach (var p in all)
        {
            if (p is not JsonArray a || a.Count == 0 || a[0]?.GetValueKind() != JsonValueKind.String) return null;
            var src = a[0]!.GetValue<string>();
            if (src.Contains('\n')) { if (src.Trim().Length > 0) return null; line += src.Count(c => c == '\n'); continue; }
            if (line >= lines) return null;
            by[line].Add(a);
        }
        return line == lines - 1 ? by : null;
    }

    static string[] MeaningsOf(string first, List<JsonArray>? pieces)
    {
        var all = new List<string> { first };
        if (pieces is [var p] && p.Count > 2 && p[2] is JsonArray alts)
            foreach (var a in alts)
                if (a is JsonArray x && x.Count > 0 && x[0]?.GetValueKind() == JsonValueKind.String) all.Add(x[0]!.GetValue<string>().Trim());
        return all.Where(t => t.Length > 0).DistinctBy(t => t.ToLowerInvariant()).DefaultIfEmpty(first).ToArray();
    }

    /// <summary>Of a word's meanings (the service's pick first), the one its lines' translations bear out: the most
    /// of its words in them, small words ("to", "the") counting less, and half as much when only those are; none
    /// borne out: the service's pick. まだ in a line translated "still alive": "still", not "not yet".</summary>
    public static string Pick(string[] meanings, IEnumerable<string> lines, string to)
    {
        if (meanings.Length == 0) return "";
        if (meanings.Length == 1) return meanings[0];
        var ctx = lines.Select(WordsOf).Where(t => t.Count > 0).ToList();
        if (ctx.Count == 0) return meanings[0];
        int best = 0; double top = 0;
        for (int i = 0; i < meanings.Length; i++)
        {
            var ws = WordsOf(meanings[i]);
            if (ws.Count == 0) continue;
            double all = ws.Sum(w => Weight(w, to)), score = 0;
            foreach (var c in ctx)
            {
                var hit = ws.Where(w => c.Any(x => Alike(w, x))).ToList();
                double s = hit.Sum(w => Weight(w, to)) / all;
                score += hit.All(w => Weight(w, to) < 1) ? s / 2 : s;
            }
            if (score > top + 1e-9) { top = score; best = i; }
        }
        return meanings[best];
    }

    static List<string> WordsOf(string s) =>
        Regex.Matches(s.ToLowerInvariant(), @"[\p{L}\p{N}']+").Select(m => m.Value.Trim('\'')).Where(w => w.Length > 0).ToList();

    static readonly HashSet<string> Small = [.. "a an the to of in on at by for from with and or but is are was were be been am it its this that i you he she we they me him her us them my your our their not no so as if do does did".Split(' ')];
    static double Weight(string w, string to) => to == "en" && Small.Contains(w) ? 0.3 : 1;

    // The same word, or one with another ending ("raise", "raising"; "dream", "dreams").
    static bool Alike(string a, string b)
    {
        if (a == b) return true;
        if (a.Length < 4 || b.Length < 4) return false;
        int k = 0;
        while (k < a.Length && k < b.Length && a[k] == b[k]) k++;
        return k >= Math.Max(4, Math.Min(a.Length, b.Length) - 2);
    }

    // DeepL: the lines as a list (answers come in the same order), at most 50 a request.
    static async Task<(string[] Lines, string From)> DeepLAsync(List<string> lines, string from, string to, string key, CancellationToken stop)
    {
        var host = key.EndsWith(":fx", StringComparison.Ordinal) ? "https://api-free.deepl.com" : "https://api.deepl.com";
        var target = to switch { "en" => "EN-US", "pt" => "PT-BR", "zh" => "ZH-HANS", _ => to.ToUpperInvariant() };
        var body = new JsonObject { ["text"] = new JsonArray(lines.Select(l => (JsonNode)l).ToArray()), ["target_lang"] = target };
        if (from is "ja" or "ko" or "zh" or "en" or "de" or "fr" or "es" or "it" or "pt" or "ru" or "pl" or "nl" or "sv" or "tr" or "uk" or "id" or "cs" or "da" or "fi")
            body["source_lang"] = from.ToUpperInvariant();
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{host}/v2/translate") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("DeepL-Auth-Key", key);
        using var res = await Http.SendAsync(req, stop);
        switch ((int)res.StatusCode)
        {
            case 403: throw new Refused("DeepL refused the key. Check it in Program settings, or empty it to use Google.", retry: false);
            case 456: throw new Refused("DeepL's characters for this month are used up. Empty the DeepL key to use Google until then.", retry: false);
            case 429: case >= 500: throw new Refused("DeepL is busy; trying again later.", retry: true);
            case >= 400: throw new Refused($"DeepL refused ({(int)res.StatusCode}).", retry: false);
        }
        var n = JsonNode.Parse(await res.Content.ReadAsStringAsync(stop));
        var tr = (n?["translations"] as JsonArray)?.Select(t => (string?)t?["text"] ?? "").ToArray() ?? [];
        if (tr.Length != lines.Count) throw new Refused("DeepL answered with the wrong number of lines.", retry: true);
        var found = (string?)(n?["translations"] as JsonArray)?.FirstOrDefault()?["detected_source_language"] ?? "";
        return (tr, found.ToLowerInvariant());
    }

    static Result? Read(string file, int count)
    {
        try
        {
            if (!File.Exists(file)) return null;
            var n = JsonNode.Parse(File.ReadAllText(file));
            if (n?["lines"] is not JsonArray a || a.Count != count) return null;
            return new Result(a.Select(x => x?.GetValueKind() == JsonValueKind.String ? x.GetValue<string>() : null).ToArray(), (string?)n["from"] ?? "");
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException) { return null; }
    }

    static void Write(string file, Result r)
    {
        try
        {
            Directory.CreateDirectory(Dir);
            var n = new JsonObject { ["from"] = r.From, ["lines"] = new JsonArray(r.Lines.Select(l => (JsonNode?)l).ToArray()) };
            File.WriteAllText(file, n.ToJsonString());
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    /// <summary>Whether lyrics in `lang` (Spotify's code; "" when unknown) want translating into `to`: another
    /// language; unknown, when a fifth or more of their letters are in another script than Latin (Japanese, Korean,
    /// Cyrillic...). A song in Latin letters with no language given is left alone (its words aren't sent out).</summary>
    public static bool Wants(string lang, string to, IReadOnlyList<string> lines)
    {
        int latin = 0, other = 0;
        foreach (var l in lines)
            foreach (var ch in l)
            {
                if (!char.IsLetter(ch)) continue;
                if (ch < 0x250 || ch is >= '\u1E00' and <= '\u1EFF') latin++; else other++;
            }
        // (only a real language code counts: anything else, as "und", "mul", "zxx" or Spotify's own odd ones, goes by
        // the letters)
        var primary = lang.Split('-', '_')[0].ToLowerInvariant();
        if (!Regex.IsMatch(primary, "^[a-z]{2,3}$") || primary is "und" or "mul" or "zxx" or "mis") primary = "";
        // (a song Spotify calls English that is mostly in another script is still translated)
        if (primary.Length > 0) return primary != to || (to is not ("ja" or "ko" or "zh" or "ru" or "uk") && other > 0.5 * (latin + other));
        return other > 0 && other >= 0.2 * (latin + other) && !SameScript(to, lines);
    }

    // Lyrics in the target's own script (Japanese lyrics, Japanese chosen): not translated.
    static bool SameScript(string to, IReadOnlyList<string> lines)
    {
        var text = string.Concat(lines);
        return to switch
        {
            "ja" => Regex.IsMatch(text, @"\p{IsHiragana}|\p{IsKatakana}"),
            "ko" => Regex.IsMatch(text, @"\p{IsHangulSyllables}"),
            "zh" => Regex.IsMatch(text, @"\p{IsCJKUnifiedIdeographs}") && !Regex.IsMatch(text, @"\p{IsHiragana}|\p{IsKatakana}|\p{IsHangulSyllables}"),
            "ru" or "uk" => Regex.IsMatch(text, @"\p{IsCyrillic}"),
            _ => false,
        };
    }
}
