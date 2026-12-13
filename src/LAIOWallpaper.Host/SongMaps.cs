using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>
/// Hand-made maps of single songs: where their beats fall, where the music stops, their hard hits and build-ups, on
/// the song's own clock (ms of audio), for lyrics moves that land on those moments (lyricsengine.js, "Song maps" in
/// docs/lyrics-styles.md). One file per song in %APPDATA%\LAIOWallpaper\song-maps, named by the song's key: the first
/// 10 hex digits of the SHA-256 of its Spotify URI (so neither the name nor the URI shows in a file name or the log).
/// Read as a song starts, and again every 10 s while it has none (SongFeed); a file that doesn't parse is taken as none.
/// </summary>
internal static class SongMaps
{
    public static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "LAIOWallpaper", "song-maps");

    public static string KeyOf(string uri) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(uri)))[..10].ToLowerInvariant();

    /// <summary>The map for the song with this URI, or null (none, or unreadable: why, in <paramref name="error"/>).</summary>
    public static JsonObject? Load(string uri, out string? error)
    {
        error = null;
        if (uri.Length == 0) return null;
        var path = Path.Combine(Dir, KeyOf(uri) + ".json");
        if (!File.Exists(path)) return null;
        try { return JsonNode.Parse(File.ReadAllText(path)) as JsonObject ?? throw new FormatException("not an object"); }
        catch (Exception ex) { error = ex.GetType().Name; return null; }
    }
}
