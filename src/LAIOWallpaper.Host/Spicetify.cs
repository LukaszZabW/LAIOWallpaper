using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Windows.Media.Control;

namespace LAIOWallpaper.Host;

/// <summary>
/// Whether Spotify can run the LAIOWallpaper extension, and the fix when it can't. Spicetify patches Spotify's app
/// files (Apps\xpui.spa unpacked into Apps\xpui\); each Spotify update brings a fresh xpui.spa, which undoes the patch
/// until "spicetify backup apply" runs again. Read from the files only (no spicetify run), so it is cheap to ask often.
/// Only for the desktop Spotify in %APPDATA%\Spotify, the one Spicetify supports.
/// </summary>
internal static class Spicetify
{
    public const string ExtensionFile = "laiowallpaper.js";
    static readonly string SpotifyDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Spotify");
    /// <summary>The extension that comes with the program (copied next to it at build).</summary>
    static string Bundled => Path.Combine(AppContext.BaseDirectory, "extension", ExtensionFile);

    /// <summary>What was found. Kind: "ok"; "unpatched" (Spotify's app files are its own again: it updated);
    /// "noext" (Spicetify is there, the extension isn't in it); "none" (no Spicetify); "unknown" (no desktop
    /// Spotify here). FilesAt: when Spotify's own files last changed (an update), for "unpatched".</summary>
    public sealed record Check(string Kind, string? Exe, string? UserData, DateTime? FilesAt);

    /// <summary>spicetify.exe: on PATH, else where its installer puts it (PATH may be stale for a program started at login).</summary>
    public static string? Exe()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            try { var p = Path.Combine(dir, "spicetify.exe"); if (File.Exists(p)) return p; } catch (ArgumentException) { }
        }
        var local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "spicetify", "spicetify.exe");
        return File.Exists(local) ? local : null;
    }

    /// <summary>Spicetify's own folder (config-xpui.ini, Extensions): %APPDATA%\spicetify, or next to the exe (portable).</summary>
    static string? UserData(string exe)
    {
        foreach (var dir in new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "spicetify"), Path.GetDirectoryName(exe)! })
            if (File.Exists(Path.Combine(dir, "config-xpui.ini"))) return dir;
        return null;
    }

    public static bool SpotifyRunning(out DateTime? startedAt)
    {
        startedAt = null;
        var all = Process.GetProcessesByName("Spotify");
        try
        {
            foreach (var p in all)
                try { var t = p.StartTime; if (startedAt == null || t < startedAt) startedAt = t; } catch { } // (the first one: the app)
            return all.Length > 0;
        }
        finally { foreach (var p in all) p.Dispose(); }
    }

    public static Check Read()
    {
        var apps = Path.Combine(SpotifyDir, "Apps");
        if (!Directory.Exists(apps)) return new("unknown", null, null, null);
        var exe = Exe();
        if (exe == null) return new("none", null, null, null);
        var data = UserData(exe);
        if (data == null) return new("none", exe, null, null);
        // Spicetify's own rule (its spotifystatus): any .spa left in Apps means Spotify's own files are in use.
        var spa = Directory.GetFiles(apps, "*.spa");
        if (spa.Length > 0) return new("unpatched", exe, data, spa.Max(File.GetLastWriteTime));
        if (!HasExtension(exe, data)) return new("noext", exe, data, null);
        return new("ok", exe, data, null);
    }

    static bool HasExtension(string exe, string data) =>
        (File.Exists(Path.Combine(data, "Extensions", ExtensionFile)) || File.Exists(Path.Combine(Path.GetDirectoryName(exe)!, "Extensions", ExtensionFile)))
        && InConfig(data);

    static bool InConfig(string data)
    {
        try
        {
            foreach (var line in File.ReadLines(Path.Combine(data, "config-xpui.ini")))
            {
                var m = Regex.Match(line, @"^\s*extensions\s*=(.*)$");
                if (m.Success) return m.Groups[1].Value.Split('|').Any(x => x.Trim().Equals(ExtensionFile, StringComparison.OrdinalIgnoreCase));
            }
        }
        catch (IOException) { }
        return false;
    }

    /// <summary>Whether a Spotify media session is playing (any of Windows' media sessions, not only the one shown).</summary>
    public static async Task<bool> SpotifyPlayingAsync()
    {
        try
        {
            var m = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            return m.GetSessions().Any(s => s.SourceAppUserModelId.Contains("Spotify", StringComparison.OrdinalIgnoreCase)
                && s.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing);
        }
        catch (Exception) { return false; }
    }

    /// <summary>Puts Spotify right for the extension: the extension copied in and named in the config when it isn't (or
    /// is an older copy), then Spicetify applied again (Spotify restarts). Returns what to tell the user; throws with
    /// Spicetify's own words when it fails. Spicetify's rules (its source, 2.46): "backup apply" when Spotify's own
    /// files are in use (it backs up the new ones, then patches them); "apply" when patched already; "restore backup
    /// apply" when Spicetify itself was updated since ("Preprocessed Spotify data is outdated").</summary>
    public static async Task<string> FixAsync(CancellationToken stop)
    {
        var c = Read();
        var exe = c.Exe ?? Exe();
        var data = c.UserData ?? (exe != null ? UserData(exe) : null);
        if (exe == null || data == null) throw new InvalidOperationException("Spicetify isn't installed. Install it from spicetify.app, then run extension\\install-extension.ps1.");
        bool copied = false;
        if (File.Exists(Bundled))
        {
            var dest = Path.Combine(data, "Extensions", ExtensionFile);
            if (!File.Exists(dest) || !File.ReadAllBytes(dest).AsSpan().SequenceEqual(File.ReadAllBytes(Bundled)))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.Copy(Bundled, dest, overwrite: true);
                copied = true;
                Log.Write("spicetify: copied the extension in");
            }
        }
        if (!InConfig(data))
        {
            if (!File.Exists(Path.Combine(data, "Extensions", ExtensionFile)))
                throw new InvalidOperationException("The extension isn't in Spicetify. Run extension\\install-extension.ps1.");
            await RunAsync(exe, ["config", "extensions", ExtensionFile], stop);
        }
        var (code, output) = await RunAsync(exe, c.Kind == "unpatched" ? ["backup", "apply"] : ["apply"], stop);
        if (code != 0 && output.Contains("restore backup apply", StringComparison.OrdinalIgnoreCase))
            (code, output) = await RunAsync(exe, ["restore", "backup", "apply"], stop);
        if (code != 0) throw new InvalidOperationException($"Spicetify couldn't do it: {LastWords(output)}");
        var after = Read();
        if (after.Kind is not ("ok" or "unknown")) throw new InvalidOperationException($"Spicetify ran, but Spotify still isn't patched{(output.Length > 0 ? $": {LastWords(output)}" : ".")}");
        return copied ? "Done: the extension is updated and Spicetify applied again. Spotify restarted, and sends in a few seconds once a song plays."
            : "Done: Spicetify is applied again. Spotify restarted, and sends in a few seconds once a song plays.";
    }

    static string LastWords(string output)
    {
        var lines = output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var said = lines.Where(l => Regex.IsMatch(l, "error|fail|please|cannot|can.t|outdated|mismatch|reinstall|try again", RegexOptions.IgnoreCase)).TakeLast(3).ToList();
        var text = string.Join(" ", said.Count > 0 ? said : lines.TakeLast(2));
        return text.Length > 300 ? text[..300] + "…" : text.Length > 0 ? text : "no output";
    }

    /// <summary>Runs spicetify with no window and no input (its prompts take their defaults), for at most 3 minutes.</summary>
    static async Task<(int Code, string Output)> RunAsync(string exe, string[] args, CancellationToken stop)
    {
        var psi = new ProcessStartInfo(exe)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = Path.GetDirectoryName(exe)!,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("Spicetify didn't start.");
        p.StandardInput.Close();
        var outTask = p.StandardOutput.ReadToEndAsync(stop);
        var errTask = p.StandardError.ReadToEndAsync(stop);
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(stop);
        limit.CancelAfter(TimeSpan.FromMinutes(3));
        try { await p.WaitForExitAsync(limit.Token); }
        catch (OperationCanceledException)
        {
            try { p.Kill(entireProcessTree: true); } catch { }
            throw new InvalidOperationException("Spicetify took over 3 minutes and was stopped.");
        }
        // (a program it started, as Spotify, may hold its output open: what came in 5 s after it exited is enough)
        await Task.WhenAny(Task.WhenAll(outTask, errTask), Task.Delay(5000, stop));
        string Got(Task<string> t) => t.IsCompletedSuccessfully ? t.Result : "";
        var text = Regex.Replace(Got(outTask) + "\n" + Got(errTask), @"\x1B\[[0-9;?]*[A-Za-z]|\r", "");
        Log.Write($"spicetify: {string.Join(' ', args)}: exit {p.ExitCode}");
        return (p.ExitCode, text);
    }
}

internal sealed partial class HostController
{
    readonly System.Windows.Forms.Timer spicetifyTimer = new() { Interval = 30_000 };
    readonly long startedTick = Environment.TickCount64;
    DateTime? spotifyPlayingSince;
    /// <summary>What keeps Spotify from sending now (null: nothing): "unpatched", "noext", "none", "silent".</summary>
    string? spotifyProblem;
    bool spicetifyFixing, spicetifyChecking;
    DateTime? toldRun;          // the Spotify run (its start) a balloon was shown for
    string? spicetifyResult;
    bool spicetifyFailed;
    /// <summary>What the last balloon was about, for its click: "update" or "spicetify".</summary>
    string? balloonFor;

    void StartSpicetifyWatch()
    {
        spicetifyTimer.Tick += async (_, _) => await CheckSpotifyAsync();
        spicetifyTimer.Start();
        tray.BalloonTipClicked += (_, _) => { if (balloonFor == "spicetify" && spotifyProblem != null) AskToFixSpicetify(); };
    }

    // Every 30 s: Spotify open while its extension can't run (its files say so), or playing 2 minutes with nothing
    // heard. A problem found stays (a pause doesn't end it) until the extension is heard, Spotify closes, or songs
    // from Spotify are switched off; told by a balloon once per Spotify run ("none", no Spicetify at all: only the
    // note in Program settings, as many have Spotify without it). Not while a fix runs.
    async Task CheckSpotifyAsync()
    {
        if (closing || spicetifyChecking || spicetifyFixing) return;
        spicetifyChecking = true;
        try
        {
            string? problem = null;
            var now = DateTime.UtcNow;
            DateTime? run = null;
            if (config.SongPort > 0 && songFeed.Listening > 0 && Spicetify.SpotifyRunning(out var started))
            {
                run = started;
                bool playing = await Spicetify.SpotifyPlayingAsync();
                if (!playing) spotifyPlayingSince = null; else spotifyPlayingSince ??= now;
                var heard = songFeed.LastHeard;
                var c = await Task.Run(Spicetify.Read);
                bool up = Environment.TickCount64 - startedTick > 90_000; // (the extension has had time to post since the program started)
                bool heardLately = heard is { } h && now - h < TimeSpan.FromSeconds(60);
                if (up && !heardLately)
                {
                    // Spotify's own files: certain only once Spotify started after they changed (an update installed
                    // while it ran takes effect at its restart).
                    if (c.Kind == "unpatched" && c.FilesAt is { } f && started is { } s && s >= f.AddMinutes(-1)) problem = "unpatched";
                    else if (c.Kind == "noext") problem = "noext";
                    else if (spotifyPlayingSince is { } ps && now - ps >= TimeSpan.FromMinutes(2) && !(heard >= ps))
                        problem = c.Kind is "none" or "unpatched" ? c.Kind : c.Kind == "unknown" ? "silent-other" : "silent";
                    // (found while playing: kept through a pause, as long as nothing is heard)
                    if (problem == null && spotifyProblem is "silent" or "silent-other" or "none") problem = spotifyProblem;
                    // (Spotify's files patched again, outside: what remains is only whether it sends)
                    if (problem == null && spotifyProblem is "unpatched" or "noext" && c.Kind == "ok" && spotifyPlayingSince is { } ps2 && now - ps2 >= TimeSpan.FromMinutes(2)) problem = "silent";
                }
            }
            else spotifyPlayingSince = null;
            if (run == null) toldRun = null; // Spotify closed (or songs off): told again on its next run
            if (problem == spotifyProblem) return;
            if (problem == null) Log.Write($"spicetify: {(songFeed.LastHeard is { } lh && now - lh < TimeSpan.FromSeconds(60) ? "the extension is sending" : "Spotify closed")}; no more warning");
            else Log.Write($"spicetify: Spotify can't send here: {problem}");
            spotifyProblem = problem;
            if (problem != null && problem != "none" && toldRun != run)
            {
                toldRun = run;
                balloonFor = "spicetify";
                tray.ShowBalloonTip(15000, "LAIOWallpaper: no lyrics from Spotify", SpotifyProblemText(problem) + (CanFix(problem) ? " Click to fix it." : ""), ToolTipIcon.Warning);
            }
            menu?.Push("spicetify", SpicetifyDto());
        }
        finally { spicetifyChecking = false; }
    }

    static bool CanFix(string? problem) => problem is "unpatched" or "noext" or "silent";

    static string SpotifyProblemText(string problem) => problem switch
    {
        "unpatched" => "Spotify has updated, which undid Spicetify, so the LAIOWallpaper extension isn't running.",
        "noext" => "The LAIOWallpaper extension isn't installed in Spicetify, so Spotify can't send songs and lyrics.",
        "none" => "Spotify is playing, but Spicetify isn't installed, so it can't send songs and lyrics (turn off \"Get songs from Spotify\" if you don't want them).",
        "silent-other" => "Spotify is playing, but the LAIOWallpaper extension hasn't sent anything. Is Spicetify applied to this Spotify?",
        _ => "Spotify is playing, but the LAIOWallpaper extension hasn't sent anything.",
    };

    object SpicetifyDto() => new
    {
        problem = spotifyProblem, text = spotifyProblem != null ? SpotifyProblemText(spotifyProblem) : null,
        canFix = CanFix(spotifyProblem), fixing = spicetifyFixing, result = spicetifyResult, failed = spicetifyFailed,
    };

    void AskToFixSpicetify()
    {
        if (spicetifyFixing || !CanFix(spotifyProblem)) return;
        if (MessageBox.Show($"{SpotifyProblemText(spotifyProblem!)}\n\nApply Spicetify again now? Spotify closes and opens again, which takes a few seconds.",
                "LAIOWallpaper", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        _ = FixSpicetifyAsync();
    }

    async Task<object> FixSpicetifyAsync()
    {
        if (spicetifyFixing) return SpicetifyDto();
        spicetifyFixing = true; spicetifyResult = null; spicetifyFailed = false;
        menu?.Push("spicetify", SpicetifyDto());
        Log.Write("spicetify: fixing");
        try { spicetifyResult = await Spicetify.FixAsync(CancellationToken.None); }
        catch (Exception ex) { spicetifyResult = ex.Message; spicetifyFailed = true; Log.Write($"spicetify: fix failed: {ex.GetType().Name}"); }
        spicetifyFixing = false;
        if (!spicetifyFailed) { spotifyProblem = null; spotifyPlayingSince = null; } // (Spotify restarted: a new run, told again if it still can't send)
        if (!closing)
        {
            balloonFor = null;
            tray.ShowBalloonTip(8000, "LAIOWallpaper", spicetifyResult, spicetifyFailed ? ToolTipIcon.Warning : ToolTipIcon.Info);
        }
        menu?.Push("spicetify", SpicetifyDto());
        return SpicetifyDto();
    }
}
