using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace LAIOWallpaper.Host;

/// <summary>
/// The local control API ("api" in the config): a small HTTP server on this PC only (127.0.0.1 and ::1), for
/// a script or another program to see and change what the wallpapers do. Every request but /api/health needs
/// the key ("Authorization: Bearer &lt;key&gt;" or "X-LAIO-Key: &lt;key&gt;"), and requests from web pages (with an
/// Origin header) are refused, so a website can't drive it from the browser.
///
///   GET  /api/health                      {"ok":true}; no key needed
///   GET  /api/status                      monitors (what they show, paused or not and why), away, paused
///   GET  /api/library[?q=text]            wallpapers: key, title, type
///   GET  /api/playlists                   playlist names and sizes
///   POST /api/pause    {"monitor"?}       pause one monitor, or all (no monitor, or "all"), until /api/resume
///   POST /api/resume   {"monitor"?}       undo /api/pause (other reasons to pause still apply)
///   POST /api/next     {"monitor"?}       next wallpaper of the monitor's playlist (all playing monitors)
///   POST /api/wallpaper {"monitor", "key" | "path"}   show a wallpaper from the library
///   POST /api/playlist {"monitor", "name"}           start a playlist
///   POST /api/playlist/stop {"monitor"}             keep the current wallpaper, stop changing
///   POST /api/off      {"monitor"}        Windows wallpaper on that monitor (a web page: its own background)
///   POST /api/reload                      reload every wallpaper
/// "monitor" is a model id (as in the config, e.g. "DEL4321"), "primary" or a device name ("DISPLAY2").
/// Answers are JSON; an error is {"error": "..."} with status 400 (bad request), 401 (key), 403 (web page), 404.
/// </summary>
internal sealed partial class HostController
{
    readonly List<TcpListener> apiListeners = new();
    CancellationTokenSource? apiStop;
    string? apiError;
    static readonly JsonSerializerOptions ApiJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>Starts, restarts or stops the server to match the config.</summary>
    void UpdateApi()
    {
        StopApi();
        if (config.Api is not { Enabled: true } a || closing) return;
        var cts = new CancellationTokenSource();
        apiStop = cts;
        var errors = new List<string>();
        foreach (var ip in new[] { IPAddress.Loopback, IPAddress.IPv6Loopback })
        {
            try
            {
                var l = new TcpListener(ip, a.Port);
                l.Start();
                apiListeners.Add(l);
                _ = Task.Run(() => ApiAcceptLoopAsync(l, cts.Token));
            }
            catch (SocketException ex) when (ip.Equals(IPAddress.IPv6Loopback) && ex.SocketErrorCode == SocketError.AddressFamilyNotSupported) { }
            catch (Exception ex) { errors.Add($"{ip}: {ex.Message}"); }
        }
        apiError = apiListeners.Count == 0 ? $"Couldn't listen on port {a.Port}: {string.Join("; ", errors)}" : null;
        Log.Write(apiError != null ? $"api: {apiError}" : $"api: listening on http://localhost:{a.Port}/api{(errors.Count > 0 ? $" ({string.Join("; ", errors)})" : "")}");
    }

    void StopApi()
    {
        apiStop?.Cancel(); apiStop = null;
        foreach (var l in apiListeners) { try { l.Stop(); } catch { } }
        if (apiListeners.Count > 0) Log.Write("api: stopped");
        apiListeners.Clear();
        apiError = null;
    }

    async Task ApiAcceptLoopAsync(TcpListener l, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient c;
            try { c = await l.AcceptTcpClientAsync(ct); }
            catch { return; }
            _ = Task.Run(() => ApiServeAsync(c));
        }
    }

    internal sealed record ApiRequest(string Method, string Path, string Query, Dictionary<string, string> Headers, string Body);

    /// <summary>One request per connection (Connection: close). Headers up to 16 KB, a body up to 64 KB.</summary>
    async Task ApiServeAsync(TcpClient c)
    {
        using var _ = c;
        c.ReceiveTimeout = c.SendTimeout = 5000;
        var s = c.GetStream();
        int status; object body;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var req = await ReadRequestAsync(s, timeout.Token);
            if (req == null) return;
            (status, body) = await ApiHandleAsync(req);
        }
        catch (Exception ex) { status = 400; body = new { error = ex.Message }; }
        try
        {
            var json = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(body, ApiJson));
            var reason = status switch { 200 => "OK", 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 405 => "Method Not Allowed", 409 => "Conflict", _ => "Error" };
            var head = Encoding.ASCII.GetBytes($"HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {json.Length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
            await s.WriteAsync(head);
            await s.WriteAsync(json);
        }
        catch { }
    }

    internal static async Task<ApiRequest?> ReadRequestAsync(NetworkStream s, CancellationToken ct)
    {
        var buf = new byte[16 * 1024];
        int n = 0, end = -1;
        while (end < 0)
        {
            if (n == buf.Length) throw new InvalidOperationException("Request headers too large.");
            int r = await s.ReadAsync(buf.AsMemory(n), ct);
            if (r == 0) return null;
            n += r;
            end = buf.AsSpan(0, n).IndexOf("\r\n\r\n"u8);
        }
        var lines = Encoding.ASCII.GetString(buf, 0, end).Split("\r\n");
        var first = lines[0].Split(' ');
        if (first.Length < 3) throw new InvalidOperationException("Not an HTTP request.");
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var h in lines.Skip(1)) { var i = h.IndexOf(':'); if (i > 0) headers[h[..i].Trim()] = h[(i + 1)..].Trim(); }
        int len = headers.TryGetValue("Content-Length", out var cl) && int.TryParse(cl, out var x) ? x : 0;
        if (len < 0 || len > 64 * 1024) throw new InvalidOperationException("Request body too large.");
        var body = new byte[len];
        int have = Math.Min(len, n - end - 4);
        Array.Copy(buf, end + 4, body, 0, have);
        while (have < len)
        {
            int r = await s.ReadAsync(body.AsMemory(have), ct);
            if (r == 0) throw new InvalidOperationException("Request body cut short.");
            have += r;
        }
        var target = first[1];
        var q = target.IndexOf('?');
        return new ApiRequest(first[0].ToUpperInvariant(), Uri.UnescapeDataString(q < 0 ? target : target[..q]).TrimEnd('/'), q < 0 ? "" : target[(q + 1)..], headers, Encoding.UTF8.GetString(body));
    }

    async Task<(int, object)> ApiHandleAsync(ApiRequest r)
    {
        if (r.Headers.ContainsKey("Origin")) return (403, new { error = "Requests from web pages are not accepted." });
        if (r.Path == "/api/health") return (200, new { ok = true, name = "LAIOWallpaper" });
        var key = config.Api is { Enabled: true } on ? on.Key : "";
        var sent = r.Headers.TryGetValue("X-LAIO-Key", out var k) ? k
            : r.Headers.TryGetValue("Authorization", out var au) && au.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ? au[7..].Trim() : "";
        if (key.Length == 0 || !CryptographicOperationsEquals(sent, key)) return (401, new { error = "Missing or wrong key (Authorization: Bearer <key>, shown in Program settings)." });

        JsonElement args = default;
        if (r.Body.Trim().Length > 0)
        {
            try { args = JsonSerializer.Deserialize<JsonElement>(r.Body); }
            catch (JsonException) { return (400, new { error = "The body isn't JSON." }); }
        }
        string? A(string name) => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        string? Monitor() => A("monitor") is { } m && !m.Equals("all", StringComparison.OrdinalIgnoreCase) && m.Length > 0 ? m : null;
        string Need(string name) => A(name) is { Length: > 0 } v ? v : throw new InvalidOperationException($"\"{name}\" is missing.");

        var route = (r.Method, r.Path);
        try
        {
            object result = route switch
            {
                ("GET", "/api/status") => await OnUiAsync(() => Task.FromResult<object?>(ApiStatus())),
                ("GET", "/api/library") => await OnUiAsync(() => Task.FromResult<object?>(ApiLibrary(QueryValue(r.Query, "q")))),
                ("GET", "/api/playlists") => await OnUiAsync(() => Task.FromResult<object?>((config.Playlists ?? new()).Select(p => new { name = p.Name, count = p.Items.Count, minutes = p.Minutes, order = p.Order }).ToList())),
                ("POST", "/api/pause") => await OnUiAsync(async () => { pause.ApiPaused.Add(Monitor() is { } m ? ApiDisplay(m).DeviceName : PauseWatcher.AllMonitors); Log.Write($"api: pause {Monitor() ?? "all"}"); await pause.EvaluateAsync(); return ApiStatus(); }),
                ("POST", "/api/resume") => await OnUiAsync(async () => { if (Monitor() is { } m) { pause.ApiPaused.Remove(ApiDisplay(m).DeviceName); } else pause.ApiPaused.Clear(); Log.Write($"api: resume {Monitor() ?? "all"}"); await pause.EvaluateAsync(); return ApiStatus(); }),
                ("POST", "/api/next") => await OnUiAsync(async () => { if (Monitor() is { } m) await NextAsync(ApiDisplay(m).DeviceName); else await NextAllAsync(); return ApiStatus(); }),
                ("POST", "/api/wallpaper") => await OnUiAsync(async () =>
                {
                    var d = ApiDisplay(Need("monitor"));
                    var item = A("key") is { Length: > 0 } key ? library.Find(key) : A("path") is { Length: > 0 } path ? library.FindByPath(path) : throw new InvalidOperationException("Give \"key\" or \"path\".");
                    if (item == null) throw new KeyNotFoundException("No such wallpaper in the library.");
                    Log.Write($"api: {d.Model} <- \"{item.Title}\"");
                    await AssignAsync(d.DeviceName, item.Key);
                    return ApiStatus();
                }),
                ("POST", "/api/playlist") => await OnUiAsync(async () => { var d = ApiDisplay(Need("monitor")); await StepAsync(d, "api", Need("name")); return ApiStatus(); }),
                ("POST", "/api/playlist/stop") => await OnUiAsync(() => { StopPlaylist(ApiDisplay(Need("monitor")).DeviceName); return Task.FromResult<object?>(ApiStatus()); }),
                ("POST", "/api/off") => await OnUiAsync(async () =>
                {
                    var d = ApiDisplay(Need("monitor"));
                    var e = EntryFor(config, d);
                    if (e is { Type: not "web" }) await ClearAsync(d.DeviceName, "monitor");
                    else if (e is { Background: not null }) await ClearAsync(d.DeviceName, "background");
                    return ApiStatus();
                }),
                ("POST", "/api/reload") => await OnUiAsync(() => { foreach (var w in walls) w.ReloadContent("api"); return Task.FromResult<object?>(ApiStatus()); }),
                // GET: this version and what the last update check found (?check=1 checks first). POST: install the update
                // that check found (the program restarts).
                ("GET", "/api/update") => await OnUiAsync(() => QueryValue(r.Query, "check") is "1" or "true" ? CheckUpdateNowAsync() : Task.FromResult<object?>(UpdateDto())),
                ("POST", "/api/update") => await OnUiAsync(() => { Log.Write("api: update"); return InstallUpdateAsync(fromTray: false); }),
                _ => Unmatched,
            } ?? new { ok = true };
            if (result == Unmatched)
                return KnownPath(r.Path) ? (405, new { error = $"{r.Method} isn't allowed on {r.Path}." }) : (404, new { error = $"No such endpoint: {r.Path}" });
            return (200, result);
        }
        catch (KeyNotFoundException ex) { return (404, new { error = ex.Message }); }
        catch (InvalidOperationException ex) { return (400, new { error = ex.Message }); }
        catch (Exception ex) { Log.Write($"api: {r.Method} {r.Path}: {ex}"); return (500, new { error = ex.Message }); }
    }

    static readonly object Unmatched = new();
    static readonly string[] ApiPaths = { "/api/status", "/api/library", "/api/playlists", "/api/pause", "/api/resume", "/api/next", "/api/wallpaper", "/api/playlist", "/api/playlist/stop", "/api/off", "/api/reload", "/api/update" };
    static bool KnownPath(string p) => ApiPaths.Contains(p);

    static bool CryptographicOperationsEquals(string a, string b) =>
        System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    static string? QueryValue(string query, string name)
    {
        foreach (var part in query.Split('&'))
        {
            var i = part.IndexOf('=');
            if (i > 0 && Uri.UnescapeDataString(part[..i]) == name) return Uri.UnescapeDataString(part[(i + 1)..].Replace('+', ' '));
        }
        return null;
    }

    /// <summary>Runs on the UI thread, where the wallpapers and the config live.</summary>
    Task<object?> OnUiAsync(Func<Task<object?>> f)
    {
        var tcs = new TaskCompletionSource<object?>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (closing || !IsHandleCreated) { tcs.SetException(new InvalidOperationException("The program is closing.")); return tcs.Task; }
        BeginInvoke(async () => { try { tcs.SetResult(await f()); } catch (Exception ex) { tcs.SetException(ex); } });
        return tcs.Task;
    }

    static Display ApiDisplay(string monitor) =>
        Displays.Enumerate().FirstOrDefault(d => Displays.Matches(monitor, d)) ?? throw new InvalidOperationException($"No connected monitor matches \"{monitor}\".");

    object ApiStatus()
    {
        var displays = Displays.Enumerate();
        var pairs = Displays.Assign(config.Monitors, displays, log: false);
        return new
        {
            away = pause.Away, pausedFromTray = pause.Manual, pausedByApi = pause.ApiPaused.Contains(PauseWatcher.AllMonitors),
            monitors = displays.Select(d =>
            {
                var e = pairs.FirstOrDefault(p => p.Display.DeviceName == d.DeviceName).Config;
                var w = walls.FirstOrDefault(x => x.Display.DeviceName == d.DeviceName);
                var t = e == null ? null : e.Type == "web" ? e.Background : e;
                var item = t?.Path == null ? null : library.FindByPath(t.Path, t.Properties);
                return new
                {
                    monitor = Displays.MatchFor(d, displays), device = d.DeviceName.TrimStart('\\', '.'), model = d.Model, primary = d.Primary,
                    width = d.Bounds.Width, height = d.Bounds.Height, oled = config.IsOled(d),
                    type = e?.Type, url = e?.Url,
                    wallpaper = t == null ? null : new { key = item?.Key, title = item?.Title ?? Path.GetFileName(t.Path ?? ""), type = t.Type, path = t.Path, asBackground = e!.Type == "web" },
                    playlist = e?.Playlist,
                    paused = w?.Paused ?? false, pausedBecause = w?.PauseReason,
                };
            }).ToList(),
        };
    }

    object ApiLibrary(string? q) => library.Items
        .Where(i => q == null || i.Title.Contains(q, StringComparison.OrdinalIgnoreCase) || (i.Tags?.Any(t => t.Contains(q, StringComparison.OrdinalIgnoreCase)) ?? false))
        .Select(i => new { key = i.Key, title = i.Title, type = i.Type, supported = i.Supported, path = i.Apply?.Path }).ToList();
}
