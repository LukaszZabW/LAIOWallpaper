using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using YamlDotNet.RepresentationModel;

namespace LAIOWallpaper.Host;

/// <summary>
/// When each word of a song's lines is sung, from LRCLIB (lrclib.net: free, open, community lyrics; some entries carry a
/// "lyricsfile" with a start time per word), fitted onto the Spotify lines that SongFeed has. All LRCLIB words of an entry
/// become one run of letters and digits, each with the time it is sung; a Spotify line fits where its own letters and
/// digits appear in that run, at the place nearest to when Spotify says it starts (after the entry's usual offset: an
/// entry may be another release, a compilation or a radio edit, that starts a little earlier or later). The line's
/// words keep their times relative to that place, so they follow Spotify's line start. Lines that don't fit, or whose
/// text differs, get null and keep lyricsengine.js's estimate. Looked up once per song and lyrics, and cached on disk
/// (only times, never lyrics; a miss for a week). What plays is never logged.
/// </summary>
internal static class WordTimings
{
    /// <summary>A Spotify line's word times: ms after the line's start, one per word (WordsOf), never decreasing; E: when
    /// the line's last word ends, if the entry says. A page uses them only when it splits the line into as many words.</summary>
    public sealed record Timed(int[] D, int? E);

    const string Api = "https://lrclib.net/api/search";
    const int MaxYaml = 1 << 20, MaxChars = 60_000;
    static readonly TimeSpan MissFor = TimeSpan.FromDays(7);
    static readonly HttpClient Http = MakeHttp();
    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LAIOWallpaper", "lyrics-words");

    static HttpClient MakeHttp()
    {
        var h = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        h.DefaultRequestHeaders.UserAgent.ParseAdd("desktop-lyrics-client/1.0");
        return h;
    }

    /// <summary>Which song and lyrics: a hash, so the cache's file names say nothing about what plays.</summary>
    public static string KeyOf(string title, string artist, IReadOnlyList<string> lines) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{title}\0{artist}\0{string.Join("\n", lines)}")))[..24].ToLowerInvariant();

    /// <summary>The words' times for these lines (null per line where none fit; null altogether when there are none,
    /// or LRCLIB can't be reached: that is not cached, so the next play asks again).</summary>
    public static async Task<(Timed?[]? Lines, bool Fresh)> GetAsync(string key, string title, string artist, long durationMs,
        IReadOnlyList<(long T, string W)> lines, CancellationToken stop)
    {
        var file = Path.Combine(Dir, key + ".json");
        if (Read(file, lines.Count) is { } cached) return (cached.Lines, false);
        Timed?[]? best = null; double bestScore = 0; bool reached = false;
        foreach (var (t, a) in Queries(title, artist))
        {
            JsonArray? results;
            try
            {
                var url = $"{Api}?track_name={Uri.EscapeDataString(t)}&artist_name={Uri.EscapeDataString(a)}";
                results = JsonNode.Parse(await Http.GetStringAsync(url, stop)) as JsonArray;
                reached = true;
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { throw; }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { continue; }
            foreach (var r in results ?? [])
            {
                if (r is not JsonObject o || o["lyricsfile"]?.GetValueKind() != JsonValueKind.String) continue;
                var secs = o["duration"]?.GetValueKind() == JsonValueKind.Number ? o["duration"]!.GetValue<double>() : 0;
                var run = Parse(o["lyricsfile"]!.GetValue<string>());
                if (run == null) continue;
                var fit = Fit(lines, run, out double score);
                // Much longer or shorter: another version (live, extended), whose lines fit only as a last resort.
                if (durationMs > 0 && secs > 0 && Math.Abs(secs * 1000 - durationMs) > 20_000) score *= 0.5;
                if (score > bestScore) { best = fit; bestScore = score; }
            }
            if (best != null) break;
        }
        if (!reached) return (null, false);
        Write(file, best);
        return (best, true);
    }

    // The title and artist as Spotify gives them, then without " - Remastered 2011" / "(feat. …)", then with only the
    // first artist ("A, B" is how the Spotify extension joins several).
    static IEnumerable<(string, string)> Queries(string title, string artist)
    {
        var t2 = System.Text.RegularExpressions.Regex.Replace(title, @"\s+-\s+.*$|\s*[\(\[](feat\.?|ft\.?|with)\s[^\)\]]*[\)\]]", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase).Trim();
        var a2 = artist.Split(", ")[0];
        var seen = new HashSet<(string, string)>();
        foreach (var q in new[] { (title, artist), (t2, artist), (t2, a2) })
            if (q.Item1.Length > 0 && q.Item2.Length > 0 && seen.Add(q)) yield return q;
    }

    /// <summary>An entry's words as one run: its letters and digits (lower case) and, for each, when its word starts and
    /// ends (ms; -1: unknown), and whether a word starts there (a line fits only where one does). Null when the entry
    /// has no word times.</summary>
    internal sealed record Run(string Chars, long[] Start, long[] End, bool[] WordStart);

    internal static Run? Parse(string yaml)
    {
        if (yaml.Length > MaxYaml) return null;
        var stream = new YamlStream();
        try { stream.Load(new StringReader(yaml)); } catch (Exception) { return null; }
        if (stream.Documents.Count == 0 || stream.Documents[0].RootNode is not YamlMappingNode root) return null;
        if (Get(root, "lines") is not YamlSequenceNode ls) return null;
        var chars = new StringBuilder(); var start = new List<long>(); var end = new List<long>(); var wordStart = new List<bool>();
        foreach (var l in ls)
        {
            if (l is not YamlMappingNode lm || Get(lm, "words") is not YamlSequenceNode ws) continue;
            long lineEnd = Num(Get(lm, "end_ms"));
            var list = ws.OfType<YamlMappingNode>().ToList();
            bool startsWord = true; // a line starts a word; after that, an entry's word may be a syllable ("Com", "ing ")
            for (int i = 0; i < list.Count; i++)
            {
                var s = Num(Get(list[i], "start_ms"));
                if (s < 0 || Get(list[i], "text") is not YamlScalarNode { Value: { } text }) { startsWord = true; continue; }
                var e = Num(Get(list[i], "end_ms"));
                if (e < 0 && i == list.Count - 1) e = lineEnd;
                foreach (var c in text)
                {
                    if (char.IsWhiteSpace(c)) { startsWord = true; continue; }
                    if (!char.IsLetterOrDigit(c)) continue;
                    chars.Append(char.ToLowerInvariant(c)); start.Add(s); end.Add(e); wordStart.Add(startsWord);
                    startsWord = false;
                }
                if (chars.Length > MaxChars) return null;
            }
        }
        return chars.Length == 0 ? null : new Run(chars.ToString(), [.. start], [.. end], [.. wordStart]);
    }

    /// <summary>A line's words as lyricsengine.js's toksOf splits them: on spaces and around – and —, without ♪, and
    /// without pieces that are only punctuation ("-", "!", "(").</summary>
    internal static string[] WordsOf(string line) =>
        System.Text.RegularExpressions.Regex.Replace(line.Replace("♪", " "), "[–—]", " $0 ")
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)
            .Where(p => p.Any(c => char.IsLetterOrDigit(c) || c == '&')).ToArray();

    static YamlNode? Get(YamlMappingNode m, string k) => m.Children.TryGetValue(new YamlScalarNode(k), out var v) ? v : null;
    static long Num(YamlNode? n) =>
        n is YamlScalarNode { Value: { } v } && double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && d >= 0 && d < 1e8 ? (long)d : -1;

    /// <summary>Fits the run onto the lines. score: how many words got a time, times the share of lines (of 3 words or
    /// more, with a next line within 6 s) that take a likely part of the time until the next line: an upload timed to
    /// another version, or carelessly, rushes or drags its lines. A line whose words would run into the next line
    /// is left out.</summary>
    internal static Timed?[] Fit(IReadOnlyList<(long T, string W)> lines, Run run, out double score)
    {
        var res = new Timed?[lines.Count]; score = 0; int words = 0, judged = 0, good = 0;
        // Each line: its letters and digits, and where each of its words starts in them.
        var norm = new string[lines.Count]; var at = new int[lines.Count][];
        for (int i = 0; i < lines.Count; i++)
        {
            var ws = WordsOf(lines[i].W);
            var sb = new StringBuilder(); at[i] = new int[ws.Length];
            for (int k = 0; k < ws.Length; k++)
            {
                at[i][k] = sb.Length;
                foreach (var c in ws[k]) if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            }
            norm[i] = sb.ToString();
        }
        // Where each line appears in the run, starting with a word.
        var places = new List<int>[lines.Count];
        for (int i = 0; i < lines.Count; i++)
        {
            places[i] = [];
            if (norm[i].Length == 0) continue;
            for (int p = run.Chars.IndexOf(norm[i], StringComparison.Ordinal); p >= 0; p = run.Chars.IndexOf(norm[i], p + 1, StringComparison.Ordinal))
                if (run.WordStart[p]) places[i].Add(p);
        }
        // The entry's offset from Spotify's times: the median over lines found once (and long enough to be sure).
        var diffs = new List<long>();
        for (int i = 0; i < lines.Count; i++)
            if (places[i].Count == 1 && norm[i].Length >= 8) diffs.Add(run.Start[places[i][0]] - lines[i].T);
        if (diffs.Count < 2) return res;
        diffs.Sort();
        long offset = diffs[diffs.Count / 2];
        int fitted = 0;
        for (int i = 0; i < lines.Count; i++)
        {
            if (places[i].Count == 0) continue;
            int p = places[i].MinBy(q => Math.Abs(run.Start[q] - lines[i].T - offset));
            if (Math.Abs(run.Start[p] - lines[i].T - offset) > 2000) continue;
            long s0 = run.Start[p];
            var d = new int[at[i].Length];
            int prev = 0; bool ok = true;
            for (int k = 0; k < d.Length; k++)
            {
                // A word with no letters or digits ("-", "&") comes with the next one (or the last).
                int c = Math.Min(p + at[i][k], p + norm[i].Length - 1);
                long v = run.Start[c] - s0;
                if (v > 30_000) { ok = false; break; }
                d[k] = prev = Math.Max(prev, (int)Math.Max(0, v));
            }
            if (!ok) continue;
            long e = run.End[p + norm[i].Length - 1];
            int? end = e >= s0 && e - s0 <= 30_000 ? (int)(e - s0) : null;
            long gap = i + 1 < lines.Count ? lines[i + 1].T - lines[i].T : long.MaxValue;
            if (d[^1] > gap + 150) continue;
            // Some uploads start a line's first word with the line itself, long before it is sung, and rush the rest:
            // a first word far longer than the line's others (over 0.8 s and 4 times their median) is not trusted.
            if (d.Length >= 3)
            {
                var rest = d.Skip(1).Zip(d.Skip(2), (a, b) => b - a).Order().ToArray();
                int first = d[1] - d[0], med = rest[rest.Length / 2];
                if (first > 800 && first > 4 * Math.Max(med, 1)) continue;
            }
            if (d.Length >= 3 && gap <= 6000 && gap > 0)
            {
                judged++;
                double part = (end ?? d[^1] + 300) / (double)gap;
                if (part is >= 0.3 and <= 1.1) good++;
            }
            res[i] = new Timed(d, end);
            fitted++; words += d.Length;
        }
        if (fitted < 3) { Array.Clear(res); return res; }
        score = words * (judged == 0 ? 1 : Math.Pow((double)good / judged, 2));
        return res;
    }

    static (Timed?[]? Lines, bool _)? Read(string file, int count)
    {
        try
        {
            if (!File.Exists(file)) return null;
            if (JsonNode.Parse(File.ReadAllText(file)) is not JsonObject o) return null;
            if (o["lines"] is not JsonArray a)
                return DateTime.UtcNow - File.GetLastWriteTimeUtc(file) < MissFor ? (null, false) : null;
            if (a.Count != count) return null;
            var res = new Timed?[count];
            for (int i = 0; i < count; i++)
                if (a[i] is JsonObject l && l["d"] is JsonArray d)
                    res[i] = new Timed(d.Select(x => x!.GetValue<int>()).ToArray(), l["e"]?.GetValueKind() == JsonValueKind.Number ? l["e"]!.GetValue<int>() : null);
            return (res, false);
        }
        catch (Exception) { return null; }
    }

    static void Write(string file, Timed?[]? lines)
    {
        try
        {
            Directory.CreateDirectory(Dir);
            var o = new JsonObject { ["v"] = 1, ["source"] = "lrclib" };
            if (lines != null)
                o["lines"] = new JsonArray(lines.Select(l => l == null ? null : (JsonNode)new JsonObject
                {
                    ["d"] = new JsonArray(l.D.Select(x => (JsonNode)x).ToArray()), ["e"] = l.E,
                }).ToArray());
            File.WriteAllText(file, o.ToJsonString());
        }
        catch (Exception) { }
    }
}
