using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace LAIOWallpaper.Host;

/// <summary>
/// The strongest colours of a song's cover, as hues (0-359), strongest first: up to 3, at least 35° apart. None for a
/// cover with little colour (black and white, grey, muted tones). The lyrics take the song's tint from these
/// (lyricsengine.js coverTints), at the lightness of their own tints: only the hue is used.
/// Only Spotify's image servers are asked (i.scdn.co, *.spotifycdn.com); a cover is read once and kept (the last 64).
/// </summary>
static class CoverColors
{
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    static readonly Dictionary<string, int[]> Known = new();
    const int MaxBytes = 4 << 20;

    /// The address to read a cover at: "spotify:image:<id>" (as the Spotify extension sends it) or an https address
    /// on i.scdn.co or *.spotifycdn.com; null for anything else.
    public static string? UrlOf(string? art)
    {
        if (string.IsNullOrEmpty(art)) return null;
        if (art.StartsWith("spotify:image:", StringComparison.Ordinal))
        {
            var id = art["spotify:image:".Length..];
            return id.Length is > 10 and < 100 && id.All(char.IsAsciiLetterOrDigit) ? $"https://i.scdn.co/image/{id}" : null;
        }
        return Uri.TryCreate(art, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps && u.IsDefaultPort
            && (u.Host == "i.scdn.co" || u.Host.EndsWith(".spotifycdn.com", StringComparison.OrdinalIgnoreCase))
            ? u.GetLeftPart(UriPartial.Path) : null;
    }

    /// The hues read before for this address, or null.
    public static int[]? Cached(string url) { lock (Known) return Known.TryGetValue(url, out var h) ? h : null; }

    public static async Task<int[]> GetAsync(string url, CancellationToken stop)
    {
        if (Cached(url) is { } known) return known;
        using var res = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, stop);
        res.EnsureSuccessStatusCode();
        if (res.Content.Headers.ContentLength > MaxBytes) throw new InvalidDataException("cover too big");
        await using var s = await res.Content.ReadAsStreamAsync(stop);
        var buf = new MemoryStream();
        var chunk = new byte[81920];
        for (int n; (n = await s.ReadAsync(chunk, stop)) > 0;)
        {
            if (buf.Length + n > MaxBytes) throw new InvalidDataException("cover too big");
            buf.Write(chunk, 0, n);
        }
        buf.Position = 0;
        var hues = Read(buf);
        lock (Known) { if (Known.Count >= 64) Known.Clear(); Known[url] = hues; }
        return hues;
    }

    /// The cover's strongest hues. The picture is shrunk to 48×48 (so a hue is what the eye sees in an area, not in
    /// grain); each pixel counts by how colourful it is (chroma², a bright one a little more), grey, black and white
    /// ones not at all. A hue counts with its neighbours (10° bins, the two either side at half), and its exact value
    /// is the mean of its pixels. A second or third hue needs 15% of the first's weight and 35° from the others.
    public static int[] Read(Stream picture)
    {
        using var img = Image.FromStream(picture, false, false);
        const int N = 48;
        using var bmp = new Bitmap(N, N, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBilinear;
            g.DrawImage(img, 0, 0, N, N);
        }
        var px = new int[N * N];
        var data = bmp.LockBits(new Rectangle(0, 0, N, N), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try { Marshal.Copy(data.Scan0, px, 0, px.Length); } finally { bmp.UnlockBits(data); }

        var bins = new double[36];
        var xs = new double[36];
        var ys = new double[36];
        double total = 0;
        foreach (var p in px)
        {
            double r = ((p >> 16) & 255) / 255.0, gr = ((p >> 8) & 255) / 255.0, b = (p & 255) / 255.0;
            double mx = Math.Max(r, Math.Max(gr, b)), mn = Math.Min(r, Math.Min(gr, b)), c = mx - mn;
            if (c < 0.15 || mx < 0.2) continue;
            double h = mx == r ? (gr - b) / c % 6 : mx == gr ? (b - r) / c + 2 : (r - gr) / c + 4;
            h = (h * 60 + 360) % 360;
            double w = c * c * (0.6 + 0.4 * mx);
            int i = (int)(h / 10) % 36;
            bins[i] += w; xs[i] += w * Math.Cos(h * Math.PI / 180); ys[i] += w * Math.Sin(h * Math.PI / 180);
            total += w;
        }
        // Little colour on the whole: none (a small strong logo on black and white still counts).
        if (total / (N * N) < 0.012) return [];
        var smooth = Enumerable.Range(0, 36).Select(i => bins[(i + 35) % 36] * 0.5 + bins[i] + bins[(i + 1) % 36] * 0.5).ToArray();
        var picked = new List<int>();
        double top = 0;
        foreach (var i in Enumerable.Range(0, 36).OrderByDescending(i => smooth[i]))
        {
            if (picked.Count == 3 || smooth[i] <= 0) break;
            if (picked.Count == 0) top = smooth[i];
            else if (smooth[i] < top * 0.15) break;
            double x = 0, y = 0;
            for (int d = -1; d <= 1; d++) { int j = (i + d + 36) % 36; x += xs[j]; y += ys[j]; }
            int hue = ((int)Math.Round(Math.Atan2(y, x) * 180 / Math.PI) % 360 + 360) % 360;
            if (picked.Any(q => Math.Min(Math.Abs(q - hue), 360 - Math.Abs(q - hue)) < 35)) continue;
            picked.Add(hue);
        }
        return picked.ToArray();
    }
}
