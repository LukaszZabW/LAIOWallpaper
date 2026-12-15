namespace LAIOWallpaper.Host;

/// <summary>
/// The time-of-day schedule ("schedule" in the config): at a set time a monitor starts a playlist, or goes back to the
/// Windows wallpaper (a web monitor: to the page's own background). Each change happens once, when its time comes; a wallpaper chosen by hand afterwards stays until
/// the next one. Changes that came due while the program wasn't running (the PC was off at 22:00) are caught up when it
/// starts: per monitor, the latest one. "scheduleDone" in the config marks how far the schedule has been carried out.
/// </summary>
internal sealed partial class HostController
{
    /// <summary>The latest time in (<paramref name="from"/>, <paramref name="to"/>] at which the rule comes due, if any.
    /// Looks back at most 8 days: after a longer gap, the last week decides.</summary>
    static DateTime? LastDue(ScheduleRule r, DateTime from, DateTime to, SunPlace place)
    {
        for (var day = to.Date; day >= from.Date && day > to.Date.AddDays(-8); day = day.AddDays(-1))
        {
            if (r.On(day, place) is not { } t || t > to) continue; // no sunset there that day, or not yet
            if (t <= from) return null;
            if (r.OnDay(day.DayOfWeek)) return t;
        }
        return null;
    }

    /// <summary>Runs from the playlist timer, once a second: carries out what has come due since the last tick.</summary>
    async Task ScheduleTickAsync()
    {
        if (stepping || rebuilding || closing || !library.Scanned) return; // a playlist needs the library to know what can play
        var now = DateTime.Now;
        if (config.Schedule == null || config.ScheduleDone is not { } done) { config.ScheduleDone = now; return; } // nothing to catch up
        if (now <= done) { if (done - now > TimeSpan.FromMinutes(5)) config.ScheduleDone = now; return; } // the clock went back
        var displays = Displays.Enumerate();
        var due = new Dictionary<string, (ScheduleRule Rule, DateTime At, Display D)>();
        foreach (var r in config.Schedule)
        {
            var d = displays.FirstOrDefault(x => Displays.Matches(r.Monitor, x));
            if (d == null || LastDue(r, done, now, config.SunPlace) is not { } t) continue;
            if (!due.TryGetValue(d.DeviceName, out var cur) || t > cur.At) due[d.DeviceName] = (r, t, d);
        }
        config.ScheduleDone = now;
        if (due.Count == 0) return;
        foreach (var (r, at, d) in due.Values.OrderBy(x => x.At))
        {
            var late = now - at > TimeSpan.FromMinutes(1) ? $", due {at:ddd HH:mm}" : "";
            try
            {
                var e = EntryFor(config, d);
                if (r.Off)
                {
                    // A web monitor keeps its page and drops the background; any other goes back to the Windows wallpaper.
                    if (e == null || (e.Type == "web" && e.Background == null)) continue;
                    Log.Write($"schedule: {d.Model} -> {(e.Type == "web" ? "the page's own background" : "Windows wallpaper")} ({r.Label(at)}{late})");
                    await ClearAsync(d.DeviceName, e.Type == "web" ? "background" : "monitor");
                }
                else if (e != null && string.Equals(e.Playlist, r.Playlist, StringComparison.OrdinalIgnoreCase))
                    Log.Write($"schedule: {d.Model} already plays \"{r.Playlist}\" ({r.Label(at)}{late})");
                else
                {
                    Log.Write($"schedule: {d.Model} -> playlist \"{r.Playlist}\" ({r.Label(at)}{late})");
                    await StepAsync(d, "schedule", r.Playlist);
                }
            }
            catch (Exception ex) { Log.Write($"schedule: {d.Model}: {ex.Message}"); }
        }
        config.ScheduleDone = now;
        try { SaveNow(); } catch (Exception ex) { Log.Write($"schedule: not saved: {ex.Message}"); }
        menu?.Push("state", State());
    }

    /// <summary>For the program settings: the rules, and what they can name.</summary>
    object ScheduleDto()
    {
        var displays = Displays.Enumerate();
        var pairs = Displays.Assign(config.Monitors, displays, log: false);
        return new
        {
            rules = (config.Schedule ?? new()).Select(r => new { at = r.At, today = r.Sun == null ? null : r.On(DateTime.Today, config.SunPlace)?.ToString("HH:mm"), days = r.Days, monitor = r.Monitor, playlist = r.Playlist, off = r.Off }),
            place = config.Location == null ? "Vienna" : string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{config.Location.Lat:0.##}, {config.Location.Lon:0.##}"),
            monitors = displays.Select(d => new
            {
                match = Displays.MatchFor(d, displays), label = MonitorLabel(d),
                web = pairs.FirstOrDefault(p => p.Display.DeviceName == d.DeviceName).Config is { Type: "web" },
            }),
            playlists = (config.Playlists ?? new()).Select(p => p.Name),
        };
    }

    static string MonitorLabel(Display d) => $"{(d.Model.Length > 0 ? d.Model : d.DeviceName.TrimStart('\\', '.'))} ({d.Bounds.Width}×{d.Bounds.Height}{(d.Primary ? ", main" : "")})";

    /// <summary>Replaces the schedule (the program settings send the whole list). Nothing that was due before now runs.</summary>
    void SetSchedule(System.Text.Json.JsonElement list)
    {
        var rules = new List<ScheduleRule>();
        foreach (var x in list.EnumerateArray())
        {
            string S(string n) => x.TryGetProperty(n, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() ?? "" : "";
            var r = new ScheduleRule { At = S("at"), Days = S("days"), Monitor = S("monitor"), Playlist = S("playlist"), Off = x.TryGetProperty("off", out var o) && o.ValueKind == System.Text.Json.JsonValueKind.True };
            if (!r.Clean()) throw new InvalidOperationException("Each change needs a time (or sunrise or sunset), a monitor and a playlist (or Windows wallpaper).");
            if (!r.Off && config.FindPlaylist(r.Playlist) == null) throw new InvalidOperationException($"There's no playlist called \"{r.Playlist}\".");
            rules.Add(r);
        }
        config.Schedule = rules.Count == 0 ? null : rules;
        config.ScheduleDone = DateTime.Now;
    }
}
