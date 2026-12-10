using System.Text.Json;
using Microsoft.Win32;

namespace LAIOWallpaper.Host;

/// <summary>
/// Notices a run that ended without exiting: ended in Task Manager, or a crash too sudden for the log. A small file
/// beside the log ("running.json") is written at start and refreshed once a minute, and deleted on a clean exit. If it
/// is still there at the next start, that run ended without exiting; the file says when it started and when it was
/// last seen alive. Windows signing out or shutting down is written into the file first, so it doesn't count.
/// </summary>
internal static class RunMarker
{
    static readonly object Gate = new();
    static string path = "";
    static DateTime started;
    static string state = "running";
    static System.Threading.Timer? beat;

    /// <summary>The previous run, when it ended without exiting: a sentence for the log and the tray. Else null.</summary>
    public static string? Previous { get; private set; }
    /// <summary>The same, short enough for a tray notification (255 characters at most).</summary>
    public static string? PreviousShort { get; private set; }

    /// <summary>Called once this run owns its data folder (after the single-instance check).</summary>
    public static void Begin(string dir)
    {
        path = Path.Combine(dir, "running.json");
        try
        {
            if (File.Exists(path))
            {
                var j = JsonDocument.Parse(File.ReadAllText(path)).RootElement;
                var was = j.GetProperty("state").GetString();
                var from = j.GetProperty("started").GetDateTime();
                var seen = j.GetProperty("seen").GetDateTime();
                int pid = j.GetProperty("pid").GetInt32();
                if (was == "running")
                    PreviousShort = $"It stopped without exiting, last seen running at {Stamp(seen)}: ended in Task Manager, or a crash. The log (tray menu, Open log) has the details.";
                if (was == "running")
                    Previous =$"The last run (pid {pid}, started {Stamp(from)}) ended without exiting; it was last seen running at {Stamp(seen)}, " +
                               $"{Span(seen - from)} after it started. Not a Windows sign-out or shut-down: ended from outside (Task Manager) or crashed.";
                else
                    Log.Write($"last run (pid {pid}, started {Stamp(from)}) ended with Windows ({was})");
            }
        }
        catch (Exception ex) { Log.Write($"last run: couldn't read {path}: {ex.Message}"); }
        if (Previous != null) Log.Write($"warning: {Previous}");
        started = DateTime.Now;
        Write();
        beat = new System.Threading.Timer(_ => Write(), null, 60_000, 60_000);
        SystemEvents.SessionEnding += OnSessionEnding;
    }

    static void OnSessionEnding(object? s, SessionEndingEventArgs e)
    {
        state = e.Reason == SessionEndReasons.Logoff ? "signed out" : "shut down";
        Write();
        Log.Write($"Windows is ending the session ({state})");
    }

    /// <summary>A clean exit: forget this run.</summary>
    public static void End()
    {
        SystemEvents.SessionEnding -= OnSessionEnding;
        beat?.Dispose(); beat = null;
        lock (Gate) { try { File.Delete(path); } catch { } }
    }

    static void Write()
    {
        if (path == "") return;
        lock (Gate)
        {
            try
            {
                File.WriteAllText(path, JsonSerializer.Serialize(new { pid = Environment.ProcessId, started, seen = DateTime.Now, state }));
            }
            catch { }
        }
    }

    static string Stamp(DateTime t) => t.Date == DateTime.Today ? t.ToString("HH:mm") : t.ToString("yyyy-MM-dd HH:mm");
    static string Span(TimeSpan d) => d.TotalHours >= 1 ? $"{(int)d.TotalHours} h {d.Minutes} min" : $"{Math.Max(0, (int)d.TotalMinutes)} min";
}
