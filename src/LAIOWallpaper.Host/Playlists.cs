using System.Text.Json;
using System.Text.Json.Nodes;

namespace LAIOWallpaper.Host;

/// <summary>
/// Playlists: a monitor rotates through a playlist's wallpapers on a timer, like Wallpaper Engine's. On a web monitor
/// (the Trakt page) the playlist changes the page's background.
/// The monitor's entry (or its background) stays the wallpaper it shows now; a change writes the next playlist entry
/// into it and rebuilds that monitor (fading through black; a web page loads again behind the fade). Settings changed while a wallpaper plays go back into its playlist entry
/// (<see cref="SyncPlaylists"/>), so it looks the same the next time it comes round. Playlists keep paths, not library
/// keys, since keys change with the library folders' order.
/// </summary>
internal sealed partial class HostController
{
    const int FadeMs = 600;
    readonly System.Windows.Forms.Timer playlistTimer = new() { Interval = 1000 };
    /// <summary>Seconds the current wallpaper has counted on each playing monitor, by the entry's "match".</summary>
    readonly Dictionary<string, double> playlistElapsed = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>The playlist position each monitor shows (by "match"), so a scene and its preset (same path) in one
    /// playlist stay apart once the playing one's values are changed. Not saved: after a restart the values match.</summary>
    readonly Dictionary<string, int> playlistAt = new(StringComparer.OrdinalIgnoreCase);
    static readonly Random Shuffle = new();
    bool stepping;

    static bool SamePath(string? a, string? b)
    {
        if (a == null || b == null) return false;
        try { return string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase); }
        catch { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    }

    static bool SameProps(JsonElement? a, JsonElement? b) =>
        JsonNode.DeepEquals(a is { } x ? JsonNode.Parse(x.GetRawText()) : null, b is { } y ? JsonNode.Parse(y.GetRawText()) : null);

    bool Playable(PlaylistItem i) => library.FindByPath(i.Path, i.Properties) is { Supported: true };

    /// <summary>The wallpaper an entry shows: a web monitor's background, or the entry itself.</summary>
    static MonitorConfig? WallpaperOf(MonitorConfig e) => e.Type == "web" ? e.Background : e;

    /// <summary>The playlist entry a monitor entry shows now: the remembered position while its path still matches,
    /// else the same path, and the same values when several share it (a scene and its presets).</summary>
    int CurrentIndex(PlaylistConfig p, MonitorConfig e)
    {
        if (WallpaperOf(e) is not { } t) return -1;
        if (playlistAt.TryGetValue(e.Match, out var at) && at >= 0 && at < p.Items.Count && SamePath(p.Items[at].Path, t.Path)) return at;
        var same = Enumerable.Range(0, p.Items.Count).Where(i => SamePath(p.Items[i].Path, t.Path)).ToList();
        if (same.Count <= 1) return same.Count == 1 ? same[0] : -1;
        foreach (var i in same) if (SameProps(p.Items[i].Properties, t.Properties)) return i;
        return same[0];
    }

    /// <summary>Copies each playing monitor's current settings into its playlist entry. Called before anything saves
    /// or replaces the config, so changes made in the settings panel aren't lost when the playlist moves on.</summary>
    void SyncPlaylists()
    {
        foreach (var e in config.Monitors)
        {
            if (config.FindPlaylist(e.Playlist) is not { } p) continue;
            var i = CurrentIndex(p, e);
            if (i < 0 || WallpaperOf(e) is not { } t) continue;
            var it = p.Items[i];
            it.Properties = t.Properties; it.Fps = t.Fps; it.Volume = t.Volume; it.Picture = t.Picture;
        }
    }

    /// <summary>The next entry to show after <paramref name="current"/> (-1: none yet), skipping ones that can't play.
    /// Shuffle never picks the current one again while there's another to pick.</summary>
    int? NextIndex(PlaylistConfig p, int current)
    {
        var playable = Enumerable.Range(0, p.Items.Count).Where(i => Playable(p.Items[i])).ToList();
        if (playable.Count == 0) return null;
        if (p.Order == "inOrder")
        {
            int n = p.Items.Count;
            for (int k = 1; k <= n; k++) { int i = ((current + k) % n + n) % n; if (playable.Contains(i)) return i; }
            return null;
        }
        var others = playable.Where(i => i != current).ToList();
        var pool = others.Count > 0 ? others : playable;
        return pool[Shuffle.Next(pool.Count)];
    }

    // ---------------------------------------------------------------- playing

    async Task PlaylistTickAsync()
    {
        if (stepping || rebuilding || closing) return;
        // Entries from the live config: after a change elsewhere it's a new object, and the other windows still hold
        // the entries of the one they were built from.
        var assigned = Displays.Assign(config.Monitors, Displays.Enumerate(), log: false);
        foreach (var w in walls.ToList())
        {
            var e = assigned.FirstOrDefault(a => a.Display.DeviceName == w.Display.DeviceName).Config;
            if (e?.Playlist == null || config.FindPlaylist(e.Playlist) is not { } p) continue;
            if (w.Paused && !p.CountWhilePaused) continue;
            var t = playlistElapsed.GetValueOrDefault(e.Match) + playlistTimer.Interval / 1000.0;
            playlistElapsed[e.Match] = t;
            if (t < p.Minutes * 60 || w.Paused) continue; // a due change waits until the monitor shows again
            try { await StepAsync(w.Display, "timer", null); }
            catch (Exception ex) { Log.Write($"playlist: {w.Display.Model}: {ex.Message}"); playlistElapsed[e.Match] = 0; }
            return; // one change per tick: the config and the windows have changed
        }
    }

    /// <summary>Shows the next wallpaper of the monitor's playlist, or with <paramref name="start"/> starts that
    /// playlist on the monitor. Returns false when there was nothing else to show.</summary>
    async Task<bool> StepAsync(Display d, string why, string? start, int at = -1)
    {
        if (rebuilding || stepping) throw new InvalidOperationException("The host is busy changing a wallpaper; try again in a moment.");
        stepping = true;
        try
        {
            SyncPlaylists();
            var next = config.Clone(); // a failed save leaves the running config untouched
            var e = EntryFor(next, d);
            var name = start ?? e?.Playlist ?? throw new InvalidOperationException("This monitor isn't playing a playlist.");
            var p = next.FindPlaylist(name) ?? throw new InvalidOperationException("That playlist no longer exists.");
            int cur = start != null || e == null ? -1 : CurrentIndex(p, e);
            int? pick = at >= 0 && at < p.Items.Count ? (Playable(p.Items[at]) ? at : throw new InvalidOperationException("That wallpaper can't play here.")) : NextIndex(p, cur);
            if (pick is not int idx)
            {
                if (start != null) throw new InvalidOperationException($"None of the wallpapers in \"{p.Name}\" can play.");
                Log.Write($"playlist: {d.Model}: nothing in \"{p.Name}\" can play; staying");
                playlistElapsed[e!.Match] = 0;
                return false;
            }
            if (start == null && idx == cur) { playlistElapsed[e!.Match] = 0; return false; } // the only one that can play
            if (e == null) { e = NewEntry(next, d); next.Monitors.Add(e); }
            var it = p.Items[idx];
            if (e.Type == "web") // the page stays; the playlist sets its background
                e.Background = new MonitorConfig { Type = it.Type, Path = it.Path, Properties = it.Properties, Fps = it.Fps, Volume = it.Volume, Picture = it.Picture };
            else
            {
                e.Type = it.Type; e.Path = it.Path; e.Properties = it.Properties; e.Fps = it.Fps; e.Volume = it.Volume; e.Picture = it.Picture;
                e.Url = null; e.HealthUrl = null; e.Background = null;
            }
            e.Playlist = p.Name;
            settingsSave.Stop(); // the clone carries any unsaved settings changes
            next.Save(configPath);
            config = next;
            playlistElapsed[e.Match] = 0;
            playlistAt[e.Match] = idx;
            var title = library.FindByPath(it.Path, it.Properties)?.Title ?? Path.GetFileName(it.Path);
            Log.Write($"playlist: {d.Model} <- \"{title}\" ({p.Name} {idx + 1}/{p.Items.Count}, {why})");
            await SwapWallAsync(d, fade: p.Fade);
            menu?.Push("state", State());
            return true;
        }
        finally { stepping = false; }
    }

    /// <summary>A new monitor entry for a display, matched by its model when that's unique (as the menu does).</summary>
    static MonitorConfig NewEntry(HostConfig cfg, Display d)
    {
        return new MonitorConfig { Match = Displays.MatchFor(d, Displays.Enumerate()), Type = "scene" };
    }

    async Task<object?> PlayPlaylistAsync(string device, string name, int at)
    {
        await StepAsync(FindDisplay(device), "menu", name, at);
        return State();
    }

    async Task<object?> NextAsync(string device)
    {
        if (!await StepAsync(FindDisplay(device), "next", null)) throw new InvalidOperationException("There's no other wallpaper in this playlist that can play.");
        return State();
    }

    /// <summary>Tray "Next wallpaper": every monitor that plays a playlist.</summary>
    async Task NextAllAsync()
    {
        foreach (var w in walls.ToList())
        {
            if (EntryFor(config, w.Display)?.Playlist == null) continue;
            try { await StepAsync(w.Display, "tray", null); }
            catch (Exception ex) { Log.Write($"playlist: {w.Display.Model}: {ex.Message}"); }
        }
    }

    /// <summary>The monitor keeps the wallpaper it shows and stops changing.</summary>
    object StopPlaylist(string device)
    {
        var d = FindDisplay(device);
        var e = EntryFor(config, d);
        if (e?.Playlist == null) return State();
        SyncPlaylists();
        var name = e.Playlist;
        e.Playlist = null; // in place: the running window holds this entry
        SaveNow();
        Log.Write($"playlist: {d.Model} stopped playing \"{name}\"");
        return State();
    }

    void SaveNow()
    {
        settingsSave.Stop();
        config.Save(configPath);
    }

    /// <summary>For the monitor detail: which playlist, which entry, and when it changes.</summary>
    object? PlayingDto(MonitorConfig e, WallpaperWindow? w)
    {
        if (config.FindPlaylist(e.Playlist) is not { } p) return null;
        var left = Math.Max(0, p.Minutes * 60 - playlistElapsed.GetValueOrDefault(e.Match));
        return new
        {
            name = p.Name, position = CurrentIndex(p, e) + 1, count = p.Items.Count, order = p.Order,
            nextIn = (int)Math.Ceiling(left), waiting = w is { Paused: true } && !p.CountWhilePaused,
        };
    }

    object PlaylistsDto() => (config.Playlists ?? new()).Select(p => new
    {
        name = p.Name, minutes = p.Minutes, order = p.Order, countWhilePaused = p.CountWhilePaused, fade = p.Fade,
        items = p.Items.Select(i =>
        {
            var it = library.FindByPath(i.Path, i.Properties);
            return new { key = it?.Key, title = it?.Title ?? Path.GetFileName(Path.GetDirectoryName(i.Path + Path.DirectorySeparatorChar) ?? i.Path), type = i.Type, playable = it is { Supported: true } };
        }).ToList(),
        monitors = config.Monitors.Where(m => string.Equals(m.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)).Select(m => m.Match).ToList(),
    }).ToList();

    // ---------------------------------------------------------------- editing

    static string CleanName(string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new InvalidOperationException("Give the playlist a name.");
        return n.Length > 60 ? n[..60] : n;
    }

    /// <summary>args: {name, keys: [library keys], device?}. Creates the playlist when it doesn't exist. A wallpaper the
    /// given monitor shows now comes with that monitor's settings; others with their own (a preset's values).
    /// Wallpapers already in the playlist with the same values are skipped.</summary>
    object AddToPlaylist(JsonElement a)
    {
        var name = CleanName(a.TryGetProperty("name", out var ne) ? ne.GetString() : null);
        if (!a.TryGetProperty("keys", out var ke) || ke.ValueKind != JsonValueKind.Array) throw new InvalidOperationException("Nothing to add.");
        SyncPlaylists();
        MonitorConfig? shown = null;
        if (a.TryGetProperty("device", out var de) && de.GetString() is { Length: > 0 } dev)
            try { shown = EntryFor(config, FindDisplay(dev)); } catch { }
        var p = config.FindPlaylist(name);
        bool created = p == null;
        p ??= new PlaylistConfig { Name = name };
        int added = 0, skipped = 0;
        foreach (var k in ke.EnumerateArray())
        {
            if (k.GetString() is not { } key || library.Find(key) is not { Apply: { } ap } item || ap.Type is not ("scene" or "video")) { skipped++; continue; }
            var it = new PlaylistItem { Type = ap.Type, Path = ap.Path, Properties = ap.Properties };
            if (item.PresetJson is { ValueKind: JsonValueKind.Object } pj) it.Picture = Settings.PictureFromWe(JsonNode.Parse(pj.GetRawText()) as JsonObject);
            if (shown != null && WallpaperOf(shown) is { } s && SamePath(s.Path, ap.Path) && library.FindByPath(s.Path, s.Properties)?.Key == key)
            { it.Properties = s.Properties; it.Fps = s.Fps; it.Volume = s.Volume; it.Picture = s.Picture; }
            if (p.Items.Any(x => SamePath(x.Path, it.Path) && SameProps(x.Properties, it.Properties))) { skipped++; continue; }
            p.Items.Add(it); added++;
        }
        if (created)
        {
            if (added == 0) throw new InvalidOperationException("None of those can go in a playlist (only scenes and videos can).");
            (config.Playlists ??= new()).Add(p);
        }
        SaveNow();
        Log.Write($"playlist: \"{p.Name}\" {(created ? "created" : "extended")}: {added} added, {skipped} skipped");
        return new { state = State(), added, skipped, created };
    }

    /// <summary>args: {name, rename?, minutes?, order?, countWhilePaused?, fade?, items?: [old indices, in the new order;
    /// any left out are removed]}.</summary>
    object SetPlaylist(JsonElement a)
    {
        var p = config.FindPlaylist(a.TryGetProperty("name", out var ne) ? ne.GetString() : null) ?? throw new InvalidOperationException("That playlist no longer exists.");
        SyncPlaylists();
        var changes = new List<string>();
        if (a.TryGetProperty("rename", out var re) && re.GetString() is { } rn)
        {
            var n = CleanName(rn);
            if (!string.Equals(n, p.Name, StringComparison.Ordinal))
            {
                if (config.FindPlaylist(n) is { } other && other != p) throw new InvalidOperationException($"There's already a playlist called \"{n}\".");
                foreach (var m in config.Monitors) if (string.Equals(m.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)) m.Playlist = n;
                foreach (var r in config.Schedule ?? new()) if (string.Equals(r.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)) r.Playlist = n;
                changes.Add($"renamed to \"{n}\""); p.Name = n;
            }
        }
        if (a.TryGetProperty("minutes", out var me) && me.TryGetDouble(out var min)) { p.Minutes = min; changes.Add($"every {min} min"); }
        if (a.TryGetProperty("order", out var oe) && oe.GetString() is { } ord) { p.Order = ord; changes.Add(ord); }
        if (a.TryGetProperty("countWhilePaused", out var ce) && ce.ValueKind is JsonValueKind.True or JsonValueKind.False) { p.CountWhilePaused = ce.GetBoolean(); changes.Add($"count while paused {p.CountWhilePaused}"); }
        if (a.TryGetProperty("fade", out var fe) && fe.ValueKind is JsonValueKind.True or JsonValueKind.False) { p.Fade = fe.GetBoolean(); changes.Add($"fade {p.Fade}"); }
        if (a.TryGetProperty("items", out var ie) && ie.ValueKind == JsonValueKind.Array)
        {
            var order = ie.EnumerateArray().Select(x => x.TryGetInt32(out var i) ? i : -1).Where(i => i >= 0 && i < p.Items.Count).Distinct().ToList();
            var playing = config.Monitors.Where(m => string.Equals(m.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)).Select(m => (m.Match, At: CurrentIndex(p, m))).ToList();
            p.Items = order.Select(i => p.Items[i]).ToList();
            foreach (var (match, at) in playing) { var n = order.IndexOf(at); if (n >= 0) playlistAt[match] = n; else playlistAt.Remove(match); }
            changes.Add($"{p.Items.Count} wallpapers");
        }
        p.Clean();
        SaveNow();
        Log.Write($"playlist: \"{p.Name}\": {string.Join("; ", changes)}");
        return State();
    }

    /// <summary>Removes a playlist. Monitors playing it keep the wallpaper they show.</summary>
    object DeletePlaylist(string name)
    {
        var p = config.FindPlaylist(name) ?? throw new InvalidOperationException("That playlist no longer exists.");
        SyncPlaylists();
        foreach (var m in config.Monitors) if (string.Equals(m.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)) m.Playlist = null;
        config.Playlists!.Remove(p);
        if (config.Schedule?.RemoveAll(r => string.Equals(r.Playlist, p.Name, StringComparison.OrdinalIgnoreCase)) > 0)
        {
            Log.Write($"schedule: changes to \"{p.Name}\" removed with it");
            if (config.Schedule.Count == 0) config.Schedule = null;
        }
        if (config.Playlists.Count == 0) config.Playlists = null;
        SaveNow();
        Log.Write($"playlist: \"{p.Name}\" deleted");
        return State();
    }

    /// <summary>Wallpaper Engine's playlists as its config.json has them (null: no WE config). Read only.</summary>
    List<JsonObject>? ReadWePlaylists()
    {
        var file = Path.Combine(config.WallpaperEngineDir, "config.json");
        if (!File.Exists(file)) return null;
        JsonNode? root;
        using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            root = JsonNode.Parse(fs, documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        // Per Steam user: {"<user>": {"general": {"playlists": [...]}}}; other top-level values aren't objects.
        return (root as JsonObject)?.Select(u => ((u.Value as JsonObject)?["general"] as JsonObject)?["playlists"])
            .OfType<JsonArray>().SelectMany(x => x).OfType<JsonObject>().ToList() ?? new();
    }

    /// <summary>For the menu's import card: names of WE playlists that aren't here yet and have something that can play.</summary>
    object WePlaylistsDto()
    {
        try
        {
            bool CanPlay(JsonObject l) => (l["items"] as JsonArray ?? new()).Any(x => x is JsonValue v && v.TryGetValue<string>(out var path)
                && library.FindByPath(path) is { Apply: { Type: "scene" or "video" } });
            var names = (ReadWePlaylists() ?? new()).Where(CanPlay).Select(l => (l["name"] as JsonValue)?.TryGetValue<string>(out var n) == true ? n.Trim() : "")
                .Where(n => n.Length > 0 && config.FindPlaylist(n) == null).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            return new { names };
        }
        catch (Exception ex) { Log.Write($"playlist: reading Wallpaper Engine's playlists: {ex.Message}"); return new { names = new List<string>() }; }
    }

    /// <summary>Copies Wallpaper Engine's playlists (its config.json is only read). Each wallpaper comes with the
    /// settings WE saved for it; ones that can't play here are left out, and a playlist already here (same name) is
    /// skipped. WE's delay is in minutes (its UI sets it as 60 × hours + minutes).</summary>
    object ImportWePlaylists()
    {
        var lists = ReadWePlaylists() ?? throw new InvalidOperationException("Wallpaper Engine's config.json wasn't found.");
        if (lists.Count == 0) throw new InvalidOperationException("Wallpaper Engine has no playlists.");
        SyncPlaylists();
        var report = new List<string>();
        int imported = 0;
        foreach (var l in lists)
        {
            var name = (l["name"]?.GetValue<string>() ?? "").Trim();
            if (name.Length == 0) continue;
            if (config.FindPlaylist(name) != null) { report.Add($"{name}: already here"); continue; }
            var s = l["settings"] as JsonObject;
            double Num(string k, double def) { try { return s?[k]?.GetValue<double>() ?? def; } catch { return def; } }
            var p = new PlaylistConfig
            {
                Name = name, Minutes = Num("delay", 60),
                Order = s?["order"]?.GetValue<string>() == "random" ? "shuffle" : "inOrder",
                CountWhilePaused = s?["updateonpause"]?.GetValueKind() == JsonValueKind.True,
            };
            int skipped = 0;
            foreach (var x in (l["items"] as JsonArray) ?? new JsonArray())
            {
                var path = x is JsonValue v && v.TryGetValue<string>(out var sp) ? sp : null;
                if (path == null || library.FindByPath(path) is not { Apply: { } ap } item || ap.Type is not ("scene" or "video")) { skipped++; continue; }
                var it = new PlaylistItem { Type = ap.Type, Path = ap.Path };
                if (ap.Type == "scene")
                {
                    var schema = Settings.ReadSchema(item.Folder);
                    if (Settings.FromWallpaperEngine(config.WallpaperEngineDir, item.Folder, schema) is { } we)
                    {
                        it.Properties = Settings.Merge(schema, null, we.Props).Stored;
                        it.Picture = we.Picture;
                    }
                }
                if (p.Items.Any(y => SamePath(y.Path, it.Path))) continue;
                p.Items.Add(it);
            }
            if (p.Items.Count == 0) { report.Add($"{name}: none of its {skipped} wallpaper(s) can play here; skipped"); continue; }
            p.Clean();
            (config.Playlists ??= new()).Add(p);
            imported++;
            var mode = s?["mode"]?.GetValue<string>();
            report.Add($"{name}: {p.Items.Count} wallpaper(s){(skipped > 0 ? $", {skipped} left out (can't play here)" : "")}{(mode is not (null or "timer") ? $"; changes on a timer here (WE: {mode})" : "")}");
        }
        if (imported > 0) SaveNow();
        Log.Write($"playlist: imported from Wallpaper Engine: {string.Join(" | ", report)}");
        return new { state = State(), imported, report };
    }
}
