using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>
/// The song for scene widgets (web/scenewidgets.js): reads a Trakt Revampt server's Spotify feed (Server-Sent Events at
/// /api/spotify/stream: song, artist, playing, position, line-timed lyrics) and sends each change to the scene pages that
/// have widgets as {t:"song", playing, title, artist, progressMs, age, sync, lines:[{t, w}]}. "age" is how long ago
/// (ms) the position was taken, so a page that gets the state later (it just loaded, or was paused) still finds the
/// right line. Runs only while the config has scene widgets and a "songServer"; reconnects after errors.
/// What plays (titles, lyrics) is never logged.
/// </summary>
internal sealed class SongFeed : IDisposable
{
    static readonly HttpClient Http = new() { Timeout = Timeout.InfiniteTimeSpan };
    readonly Action<string> broadcast;
    readonly SynchronizationContext ui;
    CancellationTokenSource? run;
    string? server;
    JsonObject? last;           // the last state, without "age"
    DateTime anchor;            // when last["progressMs"] was the position (UTC)
    bool replayed;              // the next event is the state the server replays on connect
    double? lag;                // the smallest (our clock - the server's receivedAt) seen on live events, ms: the
                                // server's clock offset plus the shortest delivery time

    public SongFeed(Action<string> broadcast)
    {
        this.broadcast = broadcast;
        ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
    }

    /// <summary>Starts, restarts or stops the feed for that server (null = off).</summary>
    public void Configure(string? songServer)
    {
        var url = songServer?.TrimEnd('/');
        if (url == server) return;
        Stop();
        server = url;
        if (url == null) return;
        run = new CancellationTokenSource();
        _ = RunAsync($"{url}/api/spotify/stream", run.Token);
    }

    public void Stop()
    {
        run?.Cancel(); run?.Dispose(); run = null; server = null;
        if (last != null) { last = null; broadcast(Message()); } // widgets fade out
    }

    /// <summary>The state now, for one page (on its "hello").</summary>
    public void SendTo(WallpaperWindow w) => w.Post(Message());

    string Message()
    {
        if (last == null) return "{\"t\":\"song\",\"playing\":false}";
        var m = (JsonObject)last.DeepClone();
        m["age"] = (long)Math.Max(0, (DateTime.UtcNow - anchor).TotalMilliseconds);
        return m.ToJsonString();
    }

    async Task RunAsync(string url, CancellationToken stop)
    {
        var delay = TimeSpan.FromSeconds(2);
        bool wasUp = false;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.Accept.ParseAdd("text/event-stream");
                using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, stop);
                res.EnsureSuccessStatusCode();
                Log.Write($"song feed: connected to {new Uri(url).GetLeftPart(UriPartial.Authority)}");
                wasUp = true; delay = TimeSpan.FromSeconds(2);
                ui.Post(_ => replayed = true, null);
                using var reader = new StreamReader(await res.Content.ReadAsStreamAsync(stop));
                var data = new System.Text.StringBuilder();
                while (!stop.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(stop);
                    if (line == null) break; // the server closed the stream
                    if (line.StartsWith("data:", StringComparison.Ordinal)) { data.Append(line.AsSpan(5).TrimStart()); continue; }
                    if (line.Length == 0 && data.Length > 0) { var json = data.ToString(); data.Clear(); ui.Post(_ => Receive(json), null); }
                }
                if (!stop.IsCancellationRequested) Log.Write("song feed: the server closed the stream; reconnecting");
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                if (wasUp || delay == TimeSpan.FromSeconds(2)) Log.Write($"song feed: {ex.GetType().Name}: {ex.Message}; retrying");
                wasUp = false;
            }
            try { await Task.Delay(delay, stop); } catch (OperationCanceledException) { return; }
            delay = TimeSpan.FromSeconds(Math.Min(60, delay.TotalSeconds * 2));
        }
    }

    // On the UI thread.
    void Receive(string json)
    {
        if (run == null) return;
        JsonNode? n;
        try { n = JsonNode.Parse(json); } catch (JsonException) { return; }
        if (n is not JsonObject o) return;
        bool playing = o["isPlaying"]?.GetValueKind() == JsonValueKind.True;
        string Str(string k) => o[k]?.GetValueKind() == JsonValueKind.String ? o[k]!.GetValue<string>() : "";
        long Num(string k) => o[k]?.GetValueKind() == JsonValueKind.Number ? (long)o[k]!.GetValue<double>() : 0;
        var lines = new JsonArray();
        string? sync = null;
        if (o["lyrics"] is JsonObject ly && ly["lines"] is JsonArray la)
        {
            sync = ly["syncType"]?.GetValueKind() == JsonValueKind.String ? ly["syncType"]!.GetValue<string>() : null;
            foreach (var l in la)
                if (l is JsonObject lo && lo["startTimeMs"]?.GetValueKind() == JsonValueKind.Number)
                    lines.Add(new JsonObject { ["t"] = (long)lo["startTimeMs"]!.GetValue<double>(), ["w"] = lo["words"]?.GetValueKind() == JsonValueKind.String ? lo["words"]!.GetValue<string>() : "" });
        }
        // A live event's position is now. The state the server replays on connect may be minutes old: its position was
        // taken at the server's "receivedAt" (ms since 1970), on the server's clock, which may be off from ours (on the
        // test network by half a second), so it is moved by the offset seen on live events.
        var now = DateTime.UtcNow;
        var at = now;
        bool wasReplay = replayed; replayed = false;
        if (Num("receivedAt") is > 0 and var ms)
        {
            var local = (now - DateTime.UnixEpoch).TotalMilliseconds;
            if (!wasReplay) lag = Math.Min(lag ?? double.MaxValue, local - ms);
            else
            {
                var t = DateTime.UnixEpoch.AddMilliseconds(ms + (lag ?? 0));
                if (t <= now.AddSeconds(5) && now - t < TimeSpan.FromMilliseconds(Math.Max(Num("durationMs"), 0) + 10000)) at = t > now ? now : t;
            }
        }
        bool newSong = last == null || (string?)last["title"] != Str("name") || (string?)last["artist"] != Str("artist");
        // The Spotify extension sends a song's first event before its lyrics and a "lyrics_update" once they are in;
        // an event without lyrics for the same song keeps the ones it has.
        bool gotLyrics = lines.Count > 0;
        if (!gotLyrics && !newSong && last!["lines"] is JsonArray had && had.Count > 0) { lines = (JsonArray)had.DeepClone(); sync = (string?)last["sync"]; }
        bool lyricsNow = gotLyrics && !newSong && !(last!["lines"] is JsonArray h2 && h2.Count > 0);
        last = new JsonObject
        {
            ["t"] = "song", ["playing"] = playing, ["title"] = Str("name"), ["artist"] = Str("artist"),
            ["progressMs"] = Num("progressMs"), ["durationMs"] = Num("durationMs"), ["sync"] = sync, ["lines"] = lines,
        };
        anchor = at;
        if (lyricsNow) Log.Write($"song feed: lyrics arrived: {lines.Count} lines, {sync ?? "?"}");
        if (newSong) Log.Write($"song feed: {(playing ? "playing" : "not playing")}; lyrics: {(lines.Count > 0 ? $"{lines.Count} lines, {sync ?? "?"}" : "none")}");
        broadcast(Message());
    }

    public void Dispose() => Stop();
}
