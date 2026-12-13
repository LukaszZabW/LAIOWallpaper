using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>
/// The song for scene widgets (web/scenewidgets.js), from the Spotify extension (extension/laiowallpaper.js, a Spicetify extension) on this
/// PC, which posts what it reports (song, artist, playing, position, line-timed lyrics) straight to
/// http://127.0.0.1:&lt;songPort&gt;/api/spotify/playback, and/or a song server's feed (Trakt Revampt's) of the same (Server-Sent
/// Events at /api/spotify/stream). Sends each change to the scene pages that have widgets as {t:"song", playing, title, artist, progressMs, age, sync, lines:[{t, w, d?, e?}], words?, cover?, map?}.
/// "cover" is the cover's strongest hues (CoverColors), once read: the lyrics' tint comes from them. A line's
/// "d" is when each of its words is sung (ms after "t"; "e": when it ends) where LRCLIB knows (WordTimings), and
/// "words" says they are in; they come a moment after the lyrics, looked up in the background. "age" is how long ago
/// (ms) the position was taken, so a page that gets the state later (it just loaded, or was paused) still finds the
/// right line. A song whose Spotify lyrics have no times (UNSYNCED) gets LRCLIB's timed lines instead, when an entry
/// surely matches (WordTimings.LinesAsync), marked "from": "lrclib". "map" is the song's hand-made map, where there is one (SongMaps). Runs while the config lets songs in ("songPort", "songServer"); the server feed reconnects after errors. The port answers
/// only Spotify's own pages (Origin https://xpui.app.spotify.com) and local programs (no Origin), never other websites.
/// What plays (titles, lyrics) is never logged.
/// </summary>
internal sealed class SongFeed : IDisposable
{
    static readonly HttpClient Http = new() { Timeout = Timeout.InfiniteTimeSpan };
    readonly Action<string> broadcast;
    readonly SynchronizationContext ui;
    const string SpotifyOrigin = "https://xpui.app.spotify.com";
    CancellationTokenSource? run;
    string? server;
    int port;                   // where the extension posts (0: not listening)
    System.Net.Sockets.TcpListener? listener;
    bool heardLocal;            // the extension has posted since the port opened (logged once)
    JsonObject? last;           // the last state, without "age"
    DateTime anchor;            // when last["progressMs"] was the position (UTC)
    bool replayed;              // the next event is the state the server replays on connect
    double? lag;                // the smallest (our clock - the server's receivedAt) seen on live events, ms: the
                                // server's clock offset plus the shortest delivery time
    string? wordsKey;           // the song and lyrics that words are for (WordTimings.KeyOf)
    WordTimings.Timed?[]? words; // when each word of each line is sung, where LRCLIB knows (null: nowhere)
    string? lookingUp;          // the song and lyrics being looked up
    string? fillKey;            // the untimed song that fill is for
    JsonArray? fill;            // its timed lines from LRCLIB ({t, w, d?, e?}; null: none)
    string? filling;            // the untimed song being looked up
    string? failedKey;          // a lookup (words or lines) that couldn't reach LRCLIB, and when: asked again after
    DateTime failedAt;          // RetryAfter, on the next event (the extension sends one at least every 30 s)
    static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(25);
    string trackUri = "";       // the song's Spotify id, when the source sends it: another version of a song with the
                                // same title and artist is another song (its lyrics and times differ)
    string mapFor = "";         // the song (URI) the map was looked up for, and its map (SongMaps; null: none), and
    JsonObject? songMap;        // when it was last looked for (a song without one is looked again every 10 s, so a
    DateTime mapAt;             // map made while it plays comes in on the extension's next event)
    string? coverUrl;           // the song's cover (CoverColors.UrlOf), the one being read, and one that couldn't be
    string? coverReading;       // read and when (tried again after a minute)
    string? coverFailed;
    DateTime coverFailedAt;
    DateTime heardAt;           // when the last event came (UTC), from either source
    System.Threading.Timer? quiet;
    // Playing, and nothing heard for this long (the extension sends at least every 30 s while playing), or well past
    // the song's end: Spotify has gone (quit, crashed, the PC slept), so the song is taken as stopped.
    static readonly TimeSpan GoneAfter = TimeSpan.FromSeconds(95);

    /// <summary>Look words' times and untimed songs' lines up on LRCLIB (the config's "lyricsLookups").</summary>
    public bool Lookups { get; set; } = true;
    /// <summary>The port the extension posts to, while listening (0: not).</summary>
    public int Listening => listener != null ? port : 0;
    /// <summary>When the extension last posted (UTC), since the port opened.</summary>
    public DateTime? LastHeard { get; private set; }

    public SongFeed(Action<string> broadcast)
    {
        this.broadcast = broadcast;
        ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
    }

    /// <summary>Starts, restarts or stops the feed: the server's (null = none) and the extension's port (0 = none).</summary>
    public void Configure(string? songServer, int songPort)
    {
        var url = songServer?.TrimEnd('/');
        if (url == server && songPort == port) return;
        Stop();
        server = url; port = songPort;
        if (url == null && songPort <= 0) return;
        run = new CancellationTokenSource();
        if (url != null) _ = RunAsync($"{url}/api/spotify/stream", run.Token);
        if (songPort > 0) Listen(songPort, run.Token);
        quiet = new System.Threading.Timer(_ => ui.Post(__ => CheckGone(), null), null, 15_000, 15_000);
    }

    // On the UI thread: a song still "playing" with its source gone silent stops (pages hide it).
    void CheckGone()
    {
        if (run == null || last == null || last["playing"]?.GetValue<bool>() != true) return;
        var now = DateTime.UtcNow;
        long dur = (long?)last["durationMs"] ?? 0, pos = (long?)last["progressMs"] ?? 0;
        // (silence counts only once the extension posts here: a server's feed may send only changes)
        bool silent = heardLocal && now - heardAt > GoneAfter, over = dur > 0 && pos + (now - anchor).TotalMilliseconds > dur + 15_000;
        if (!silent && !over) return;
        last["progressMs"] = Math.Min(dur > 0 ? dur : long.MaxValue, pos + (long)(now - anchor).TotalMilliseconds);
        last["playing"] = false; anchor = now;
        Log.Write($"song feed: nothing heard for {(int)(now - heardAt).TotalSeconds} s; taken as stopped");
        broadcast(Message());
    }

    public void Stop()
    {
        run?.Cancel(); run?.Dispose(); run = null; server = null; port = 0; lookingUp = null; filling = null;
        quiet?.Dispose(); quiet = null; trackUri = ""; mapFor = ""; songMap = null; failedKey = null;
        try { listener?.Stop(); } catch { }
        listener = null;
        if (last != null) { last = null; broadcast(Message()); } // widgets fade out
    }

    // The extension's posts: one request per connection, as the control API reads them (HostController.ReadRequestAsync).
    void Listen(int at, CancellationToken stop)
    {
        try
        {
            var l = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, at);
            l.Start();
            listener = l; heardLocal = false; LastHeard = null;
            Log.Write($"song feed: listening for the Spotify extension on http://127.0.0.1:{at}");
            _ = Task.Run(async () =>
            {
                while (!stop.IsCancellationRequested)
                {
                    System.Net.Sockets.TcpClient c;
                    try { c = await l.AcceptTcpClientAsync(stop); } catch { return; }
                    _ = Task.Run(() => ServeAsync(c, stop));
                }
            });
        }
        catch (Exception ex) { Log.Write($"song feed: can't listen on port {at}: {ex.Message}"); }
    }

    async Task ServeAsync(System.Net.Sockets.TcpClient c, CancellationToken stop)
    {
        using var _ = c;
        c.ReceiveTimeout = c.SendTimeout = 5000;
        var s = c.GetStream();
        string? origin = null;
        int status;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            var r = await HostController.ReadRequestAsync(s, timeout.Token);
            if (r == null) return;
            r.Headers.TryGetValue("Origin", out origin);
            if (origin != null && origin != SpotifyOrigin) status = 403;
            else if (r.Method == "OPTIONS") status = 204;
            else if (r.Path != "/api/spotify/playback") status = 404;
            else if (r.Method != "POST") status = 405;
            else
            {
                var body = r.Body;
                ui.Post(_ => Receive(body, fromExtension: true), null);
                status = 204;
            }
        }
        catch (OperationCanceledException) { return; }
        catch (Exception) { status = 400; }
        try
        {
            var reason = status switch { 204 => "No Content", 403 => "Forbidden", 404 => "Not Found", 405 => "Method Not Allowed", _ => "Bad Request" };
            var head = new System.Text.StringBuilder($"HTTP/1.1 {status} {reason}\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n");
            if (origin == SpotifyOrigin)
                head.Append($"Access-Control-Allow-Origin: {SpotifyOrigin}\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\n" +
                            "Access-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n" +
                            "Vary: Origin, Access-Control-Request-Private-Network\r\n");
            await s.WriteAsync(System.Text.Encoding.ASCII.GetBytes(head.Append("\r\n").ToString()), stop);
        }
        catch { }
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
                    if (line.Length == 0 && data.Length > 0) { var json = data.ToString(); data.Clear(); ui.Post(_ => Receive(json, fromExtension: false), null); }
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
    // fromExtension: posted by the extension, whose position is now; otherwise from the server's feed.
    void Receive(string json, bool fromExtension)
    {
        if (run == null) return;
        if (fromExtension) LastHeard = DateTime.UtcNow;
        heardAt = DateTime.UtcNow;
        if (fromExtension && !heardLocal) { heardLocal = true; Log.Write("song feed: the Spotify extension is sending here"); }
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
        bool wasReplay = !fromExtension && replayed;
        if (!fromExtension) replayed = false;
        if (!fromExtension && Num("receivedAt") is > 0 and var ms)
        {
            var local = (now - DateTime.UnixEpoch).TotalMilliseconds;
            if (!wasReplay) lag = Math.Min(lag ?? double.MaxValue, local - ms);
            else
            {
                var t = DateTime.UnixEpoch.AddMilliseconds(ms + (lag ?? 0));
                if (t <= now.AddSeconds(5) && now - t < TimeSpan.FromMilliseconds(Math.Max(Num("durationMs"), 0) + 10000)) at = t > now ? now : t;
            }
        }
        string uri = Str("uri");
        bool newSong = last == null || (string?)last["title"] != Str("name") || (string?)last["artist"] != Str("artist")
            || uri.Length > 0 && trackUri.Length > 0 && uri != trackUri;
        if (uri.Length > 0) trackUri = uri;
        // The Spotify extension sends a song's first event before its lyrics and a "lyrics_update" once they are in;
        // an event without lyrics for the same song keeps the ones it has.
        bool gotLyrics = lines.Count > 0;
        if (!gotLyrics && !newSong && last!["from"] == null && last["lines"] is JsonArray had && had.Count > 0) { lines = (JsonArray)had.DeepClone(); sync = (string?)last["sync"]; }
        bool lyricsNow = gotLyrics && !newSong && !(last!["lines"] is JsonArray h2 && h2.Count > 0);
        last = new JsonObject
        {
            ["t"] = "song", ["playing"] = playing, ["title"] = Str("name"), ["artist"] = Str("artist"),
            ["progressMs"] = Num("progressMs"), ["durationMs"] = Num("durationMs"), ["sync"] = sync, ["lines"] = lines,
        };
        anchor = at;
        // (a new song the source sends no URI for has no map: the URI kept is the last song's)
        if (newSong && uri.Length == 0) { mapFor = ""; songMap = null; }
        else if (trackUri != mapFor || songMap == null && trackUri.Length > 0 && DateTime.UtcNow - mapAt > TimeSpan.FromSeconds(10))
        {
            bool again = trackUri == mapFor;
            mapFor = trackUri; mapAt = DateTime.UtcNow;
            songMap = SongMaps.Load(trackUri, out var mapError);
            if (!again || songMap != null) // (a broken file: said once, as the song starts)
                Log.Write($"song feed: song map {(songMap != null ? "found" : mapError != null ? $"unreadable ({mapError})" : "none")} (key {SongMaps.KeyOf(trackUri)})");
        }
        if (songMap != null) last["map"] = songMap.DeepClone();
        Cover(last, Str("albumArt"));
        if (sync == "UNSYNCED" && lines.Count > 0) Fill(last, lines); else Words(last);
        if (lyricsNow) Log.Write($"song feed: lyrics arrived: {lines.Count} lines, {sync ?? "?"}");
        if (newSong) Log.Write($"song feed: {(playing ? "playing" : "not playing")}; lyrics: {(lines.Count > 0 ? $"{lines.Count} lines, {sync ?? "?"}" : "none")}");
        broadcast(Message());
    }

    // Word times for the state's lines: "d" (and "e") on each line they are known for, and "words": "lrclib" on the state
    // once they are in, so pages lay the line out again. Unknown yet: looked up in the background, and sent when found.
    void Words(JsonObject s)
    {
        if (!Lookups || (string?)s["sync"] != "LINE_SYNCED" || s["lines"] is not JsonArray la || la.Count == 0) return;
        var lines = la.OfType<JsonObject>().Select(l => ((long)l["t"]!, (string?)l["w"] ?? "")).ToList();
        string title = (string?)s["title"] ?? "", artist = (string?)s["artist"] ?? "";
        var key = WordTimings.KeyOf(title, artist, lines.Select(l => l.Item2).ToList());
        if (key == wordsKey) { Apply(s, la); return; }
        if (key == lookingUp || run == null || key == failedKey && DateTime.UtcNow - failedAt < RetryAfter) return;
        lookingUp = key;
        var stop = run.Token;
        long duration = (long?)s["durationMs"] ?? 0;
        _ = Task.Run(async () =>
        {
            (WordTimings.Timed?[]? Lines, bool Fresh, bool Reached) r;
            try { r = await WordTimings.GetAsync(key, title, artist, duration, lines, stop); }
            catch (Exception ex) when (ex is not OperationCanceledException) { Log.Write($"song feed: word times: {ex.GetType().Name}"); r = (null, false, false); }
            catch (OperationCanceledException) { return; }
            ui.Post(_ =>
            {
                if (lookingUp != key || stop.IsCancellationRequested) return;
                lookingUp = null;
                // LRCLIB not reached: not taken as an answer, asked again on an event after RetryAfter.
                if (!r.Reached) { failedKey = key; failedAt = DateTime.UtcNow; Log.Write("song feed: word times: LRCLIB not reached; will ask again"); return; }
                wordsKey = key; words = r.Lines;
                int n = words?.Count(w => w != null) ?? 0;
                if (r.Fresh || n > 0) Log.Write($"song feed: word times for {n} of {lines.Count} lines{(r.Fresh ? "" : " (cached)")}");
                // (only to the song looked up: playback may have moved on to another song with as many lines)
                if (last != null && last["from"] == null && last["lines"] is JsonArray now && n > 0
                    && WordTimings.KeyOf((string?)last["title"] ?? "", (string?)last["artist"] ?? "", now.Select(l => (string?)l?["w"] ?? "").ToList()) == key)
                { Apply(last, now); broadcast(Message()); }
            }, null);
        }, stop);
    }

    // The cover's hues on the state: at once when read before, else read in the background and sent when in (only to
    // the song still playing). A cover that couldn't be read is tried again after a minute, on a later event.
    void Cover(JsonObject s, string art)
    {
        var url = CoverColors.UrlOf(art);
        coverUrl = url;
        if (url == null) return;
        if (CoverColors.Cached(url) is { } known) { if (known.Length > 0) s["cover"] = new JsonArray(known.Select(h => (JsonNode)h).ToArray()); return; }
        if (url == coverReading || run == null || url == coverFailed && DateTime.UtcNow - coverFailedAt < TimeSpan.FromMinutes(1)) return;
        coverReading = url;
        var stop = run.Token;
        _ = Task.Run(async () =>
        {
            int[]? hues = null; string? error = null;
            try { hues = await CoverColors.GetAsync(url, stop); }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex) { error = ex.GetType().Name; }
            ui.Post(_ =>
            {
                if (coverReading == url) coverReading = null;
                if (stop.IsCancellationRequested) return;
                if (hues == null) { coverFailed = url; coverFailedAt = DateTime.UtcNow; Log.Write($"song feed: cover colours: {error}; will try again"); return; }
                Log.Write($"song feed: cover colours: {hues.Length}");
                if (hues.Length == 0 || last == null || coverUrl != url) return;
                last["cover"] = new JsonArray(hues.Select(h => (JsonNode)h).ToArray());
                broadcast(Message());
            }, null);
        }, stop);
    }

    static string FillKeyOf(JsonObject s, JsonArray lines) =>
        $"{(string?)s["title"]}\0{(string?)s["artist"]}\0{(long?)s["durationMs"]}\0{string.Join("\n", lines.Select(l => (string?)l?["w"]))}";

    // Spotify's lyrics for this song have no times: LRCLIB's timed lines in their place, once found (every event brings
    // the untimed ones again, so this runs on each). Not found yet: looked up in the background and sent when found.
    void Fill(JsonObject s, JsonArray spotifyLines)
    {
        if (!Lookups) return;
        var key = FillKeyOf(s, spotifyLines);
        if (key == fillKey) { UseFill(s); return; }
        if (key == filling || run == null || key == failedKey && DateTime.UtcNow - failedAt < RetryAfter) return;
        filling = key;
        var stop = run.Token;
        string title = (string?)s["title"] ?? "", artist = (string?)s["artist"] ?? "";
        long duration = (long?)s["durationMs"] ?? 0;
        var text = spotifyLines.Select(l => (string?)l?["w"] ?? "").ToList();
        _ = Task.Run(async () =>
        {
            (WordTimings.Filled? Lines, bool Fresh, bool Reached) r;
            try { r = await WordTimings.LinesAsync(title, artist, duration, text, stop); }
            catch (Exception ex) when (ex is not OperationCanceledException) { Log.Write($"song feed: timed lines: {ex.GetType().Name}"); r = (null, false, false); }
            catch (OperationCanceledException) { return; }
            ui.Post(_ =>
            {
                if (filling != key || stop.IsCancellationRequested) return;
                filling = null;
                if (!r.Reached) { failedKey = key; failedAt = DateTime.UtcNow; Log.Write("song feed: timed lines: LRCLIB not reached; will ask again"); return; }
                fillKey = key; fill = null;
                if (r.Lines is { } f)
                {
                    fill = new JsonArray();
                    for (int i = 0; i < f.Lines.Count; i++)
                    {
                        var l = new JsonObject { ["t"] = f.Lines[i].T, ["w"] = f.Lines[i].W };
                        if (f.Words[i] is { } w) { l["d"] = new JsonArray(w.D.Select(x => (JsonNode)x).ToArray()); if (w.E is int e) l["e"] = e; }
                        fill.Add(l);
                    }
                }
                if (r.Fresh || fill != null)
                    Log.Write(fill == null ? "song feed: lyrics have no times, and LRCLIB has no timed lyrics that match"
                        : $"song feed: lyrics have no times; LRCLIB's: {fill.Count} lines, word times for {r.Lines!.Words.Count(w => w != null)}{(r.Fresh ? "" : " (cached)")}");
                if (last != null && (string?)last["sync"] == "UNSYNCED" && last["lines"] is JsonArray now && FillKeyOf(last, now) == key && fill != null)
                { UseFill(last); broadcast(Message()); }
            }, null);
        }, stop);
    }

    void UseFill(JsonObject s)
    {
        if (fill == null) return;
        s["lines"] = fill.DeepClone();
        s["sync"] = "LINE_SYNCED";
        s["from"] = "lrclib";
        if (fill.Any(l => l?["d"] != null)) s["words"] = "lrclib";
    }

    void Apply(JsonObject s, JsonArray la)
    {
        if (words == null || words.Length != la.Count) return;
        for (int i = 0; i < la.Count; i++)
            if (words[i] is { } w && la[i] is JsonObject l)
            {
                l["d"] = new JsonArray(w.D.Select(x => (JsonNode)x).ToArray());
                if (w.E is int e) l["e"] = e;
            }
        s["words"] = "lrclib";
    }

    public void Dispose() => Stop();
}
