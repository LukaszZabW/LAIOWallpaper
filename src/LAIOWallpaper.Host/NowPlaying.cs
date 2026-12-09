using System.Text.Json;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace LAIOWallpaper.Host;

/// <summary>
/// What is playing, from Windows' media sessions (the same source as the volume flyout's media controls): Spotify,
/// browsers and media players report title, artist, album, cover, playback state and timeline there.
/// Sends {t:"media", hasMedia, state (0 stopped, 1 playing, 2 paused), title, artist, album, albumArtist, position,
/// duration (seconds), at (when position was true, Unix ms), thumbnail? (a data: URL, only when the cover changed)}
/// to scenes, whose music widgets and clocks read it through WebWallGL's media source.
/// Which session: one that is playing (Windows' current one if it plays, else the one that started playing last), so a
/// paused browser tab that Windows still calls current doesn't hide Spotify. With nothing playing it stays on the one it
/// follows (a paused song stays shown), else takes Windows' current one.
/// Runs only while on; events arrive on worker threads and are passed to the UI thread.
/// </summary>
internal sealed class NowPlaying : IDisposable
{
    const int MaxCoverBytes = 1_500_000;

    readonly SynchronizationContext ui;
    readonly Action<string> send;
    GlobalSystemMediaTransportControlsSessionManager? manager;
    GlobalSystemMediaTransportControlsSession? session;
    /// <summary>Every session, watched for play/pause so the choice can follow it; when each was last seen starting to play.</summary>
    readonly List<GlobalSystemMediaTransportControlsSession> watched = [];
    readonly Dictionary<GlobalSystemMediaTransportControlsSession, long> startedPlaying = [];
    long playTick;
    string? coverKey, cover;
    int version;
    readonly SemaphoreSlim refreshing = new(1, 1);

    /// <summary>The last message sent (also given to pages that load later), with the cover included.</summary>
    public string Current { get; private set; } = Stopped(null);

    public NowPlaying(Action<string> send)
    {
        ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
        this.send = send;
    }

    public bool Running => manager != null;

    public async Task StartAsync()
    {
        if (manager != null) return;
        var v = ++version;
        try
        {
            var m = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            if (v != version) return; // stopped meanwhile
            manager = m;
            m.CurrentSessionChanged += OnSessionChanged;
            m.SessionsChanged += OnSessionsChanged;
            Log.Write("now playing: on");
            Choose(force: true);
        }
        catch (Exception ex) { Log.Write($"now playing: unavailable: {ex.Message}"); }
    }

    public void Stop()
    {
        version++;
        if (manager != null) { manager.CurrentSessionChanged -= OnSessionChanged; manager.SessionsChanged -= OnSessionsChanged; }
        manager = null;
        Unwatch();
        Detach();
        coverKey = cover = null;
        Publish(Stopped(null), Stopped(null));
        Log.Write("now playing: off");
    }

    /// <summary>A scene's media button: "play", "pause", "playPause", "skipNext" or "skipPrevious".</summary>
    public async Task ControlAsync(string cmd)
    {
        var s = session;
        if (s == null) return;
        try
        {
            bool ok = cmd switch
            {
                "play" => await s.TryPlayAsync(),
                "pause" => await s.TryPauseAsync(),
                "playPause" => await s.TryTogglePlayPauseAsync(),
                "skipNext" => await s.TrySkipNextAsync(),
                "skipPrevious" => await s.TrySkipPreviousAsync(),
                _ => false,
            };
            Log.Write($"now playing: {cmd} {(ok ? "sent" : "refused")} ({s.SourceAppUserModelId})");
        }
        catch (Exception ex) { Log.Write($"now playing: {cmd} failed: {ex.Message}"); }
    }

    void OnSessionChanged(GlobalSystemMediaTransportControlsSessionManager m, CurrentSessionChangedEventArgs _) =>
        ui.Post(_ => { if (manager == m) Choose(); }, null);

    void OnSessionsChanged(GlobalSystemMediaTransportControlsSessionManager m, SessionsChangedEventArgs _) =>
        ui.Post(_ => { if (manager == m) Choose(); }, null);

    void OnAnyPlayback(GlobalSystemMediaTransportControlsSession s, PlaybackInfoChangedEventArgs _) =>
        ui.Post(_ => { if (manager != null) Choose(); }, null);

    static bool IsPlaying(GlobalSystemMediaTransportControlsSession s)
    {
        try { return s.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing; }
        catch { return false; } // the app went away
    }

    /// <summary>Picks the session to follow (see the class comment) and keeps every session watched.</summary>
    void Choose(bool force = false)
    {
        var m = manager;
        if (m == null) return;
        IReadOnlyList<GlobalSystemMediaTransportControlsSession> all;
        GlobalSystemMediaTransportControlsSession? current;
        try { all = m.GetSessions(); current = InList(all, m.GetCurrentSession()); }
        catch (Exception ex) { Log.Write($"now playing: can't list sessions: {ex.Message}"); return; }

        // Watch them all (session objects are the same while a session lives, so this matches by reference).
        foreach (var s in watched.Where(w => !all.Contains(w)).ToList())
        {
            s.PlaybackInfoChanged -= OnAnyPlayback; watched.Remove(s); startedPlaying.Remove(s);
        }
        foreach (var s in all.Where(s => !watched.Contains(s)))
        {
            s.PlaybackInfoChanged += OnAnyPlayback; watched.Add(s);
        }
        foreach (var s in all)
        {
            bool playing = IsPlaying(s);
            if (playing && !startedPlaying.ContainsKey(s)) startedPlaying[s] = ++playTick;
            else if (!playing) startedPlaying.Remove(s);
        }

        GlobalSystemMediaTransportControlsSession? pick =
            current != null && startedPlaying.ContainsKey(current) ? current
            : startedPlaying.Count > 0 ? startedPlaying.MaxBy(kv => kv.Value).Key
            : session != null && all.Contains(session) ? session
            : current;
        if (force || !ReferenceEquals(pick, session)) Attach(pick);
    }

    /// <summary>The list's object for Windows' current session. GetSessions gives the same objects each time, but
    /// GetCurrentSession a new one, so match it by app (and by play state when an app has more than one session).</summary>
    static GlobalSystemMediaTransportControlsSession? InList(IReadOnlyList<GlobalSystemMediaTransportControlsSession> all, GlobalSystemMediaTransportControlsSession? s)
    {
        if (s == null) return null;
        var same = all.Where(x => x.SourceAppUserModelId == s.SourceAppUserModelId).ToList();
        if (same.Count <= 1) return same.Count == 1 ? same[0] : s;
        bool playing = IsPlaying(s);
        return same.FirstOrDefault(x => IsPlaying(x) == playing) ?? same[0];
    }

    void Unwatch()
    {
        foreach (var s in watched) s.PlaybackInfoChanged -= OnAnyPlayback;
        watched.Clear(); startedPlaying.Clear();
    }

    void Attach(GlobalSystemMediaTransportControlsSession? s)
    {
        Detach();
        session = s;
        if (s != null)
        {
            s.MediaPropertiesChanged += OnChanged;
            s.PlaybackInfoChanged += OnChanged;
            s.TimelinePropertiesChanged += OnChanged;
            Log.Write($"now playing: following {s.SourceAppUserModelId}{(IsPlaying(s) ? " (playing)" : "")}");
        }
        _ = RefreshAsync();
    }

    void Detach()
    {
        var s = session; session = null;
        if (s == null) return;
        s.MediaPropertiesChanged -= OnChanged;
        s.PlaybackInfoChanged -= OnChanged;
        s.TimelinePropertiesChanged -= OnChanged;
    }

    void OnChanged(GlobalSystemMediaTransportControlsSession s, object _) => ui.Post(_ => { if (s == session) _ = RefreshAsync(); }, null);

    async Task RefreshAsync()
    {
        await refreshing.WaitAsync();
        try
        {
            var s = session;
            if (s == null || manager == null) { Publish(Stopped(null), Stopped(null)); return; }
            var props = await s.TryGetMediaPropertiesAsync();
            if (s != session) return;
            var play = s.GetPlaybackInfo();
            var tl = s.GetTimelineProperties();
            int state = play?.PlaybackStatus switch
            {
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => 1,
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => 2,
                _ => 0,
            };
            // The position is as of LastUpdatedTime; pages carry it forward while playing.
            double duration = Math.Max(0, (tl.EndTime - tl.StartTime).TotalSeconds);
            double position = Math.Clamp((tl.Position - tl.StartTime).TotalSeconds, 0, duration > 0 ? duration : double.MaxValue);
            long at = tl.LastUpdatedTime.ToUnixTimeMilliseconds();
            if (at <= 0) at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            var key = $"{props.Title}\u0001{props.Artist}\u0001{props.AlbumTitle}";
            bool newCover = key != coverKey;
            if (newCover)
            {
                coverKey = key;
                cover = await ReadCoverAsync(props.Thumbnail);
                if (s != session) return;
            }
            object Msg(bool withCover) => new
            {
                t = "media", hasMedia = true, state,
                title = props.Title ?? "", artist = props.Artist ?? "", album = props.AlbumTitle ?? "",
                albumArtist = string.IsNullOrEmpty(props.AlbumArtist) ? props.Artist ?? "" : props.AlbumArtist,
                position, duration, at,
                thumbnail = withCover ? cover ?? "" : null,
            };
            Publish(JsonSerializer.Serialize(Msg(newCover), Json), JsonSerializer.Serialize(Msg(true), Json));
        }
        catch (Exception ex) { Log.Write($"now playing: can't read the session: {ex.Message}"); }
        finally { refreshing.Release(); }
    }

    static async Task<string?> ReadCoverAsync(IRandomAccessStreamReference? r)
    {
        if (r == null) return null;
        try
        {
            using var stream = await r.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > MaxCoverBytes) return null;
            var buf = new byte[stream.Size];
            using (var reader = new DataReader(stream))
            {
                await reader.LoadAsync((uint)stream.Size);
                reader.ReadBytes(buf);
            }
            var type = string.IsNullOrEmpty(stream.ContentType) ? "image/png" : stream.ContentType;
            return $"data:{type};base64,{Convert.ToBase64String(buf)}";
        }
        catch (Exception ex) { Log.Write($"now playing: no cover: {ex.Message}"); return null; }
    }

    string? lastSent;

    void Publish(string message, string full)
    {
        Current = full;
        if (message == lastSent) return;
        lastSent = message;
        send(message);
    }

    /// <summary>Nothing playing. hasMedia stays true: WebWallGL would otherwise fill in a simulated song.</summary>
    static string Stopped(string? _) => JsonSerializer.Serialize(new
    {
        t = "media", hasMedia = true, state = 0, title = "", artist = "", album = "", albumArtist = "",
        position = 0, duration = 0, at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), thumbnail = "",
    });

    static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };

    public void Dispose() { version++; Unwatch(); Detach(); manager = null; refreshing.Dispose(); }
}
