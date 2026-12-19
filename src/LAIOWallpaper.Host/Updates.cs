using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

namespace LAIOWallpaper.Host;

/// <summary>
/// Updates from GitHub Releases. The release script (tools\release.ps1) puts latest.json next to each release's zip:
/// <c>{ "version": "1.0.1", "url": "https://github.com/…/LAIOWallpaper-1.0.1.zip", "sha256": "…", "size": 123, "notes": "…" }</c>.
/// GitHub's ".../releases/latest/download/latest.json" always gives the newest release's copy. The host asks for it a
/// little after it starts and then once a day ("checkForUpdates", on by default), and says when a newer version is out.
/// A newer version found by the check at start is installed by itself ("autoUpdate", on by default); otherwise, and for
/// one found later, installing is a click (the tray, Program settings). Installing:
/// 1. The zip is downloaded to %LOCALAPPDATA%\LAIOWallpaper\update, its size and SHA-256 checked, and only its app folder
///    unpacked.
/// 2. The new exe is started from there with <c>--apply-update &lt;install folder&gt; &lt;host pid&gt; &lt;host arguments&gt;</c>
///    and the host exits the normal way (so its crash watchdog ends too instead of starting it again).
/// 3. The new exe (Apply) waits for the old program to be gone, moves the install folder to "app.old" (which only works
///    once nothing in it is in use), copies itself in, starts the new program and deletes app.old. If the copy fails,
///    app.old goes back and the old version starts again.
/// Only the installed copy (%LOCALAPPDATA%\LAIOWallpaper\app, where Setup puts it) updates itself; any other copy (a
/// build folder, an unzipped release) is told where to download the new one instead.
/// Tests: <c>--update-feed &lt;url&gt;</c> uses another latest.json (plain http allowed) and lets any copy update itself.
/// </summary>
internal sealed class Updater
{
    public const string ApplyArg = "--apply-update", FeedArg = "--update-feed", UpdatedFromArg = "--updated-from";
    const string DefaultFeed = "https://github.com/LukaszZabW/LAIOWallpaper/releases/latest/download/latest.json";
    public const string ReleasesPage = "https://github.com/LukaszZabW/LAIOWallpaper/releases/latest";
    const long MaxZip = 300L * 1024 * 1024;

    static string LocalData => Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    /// <summary>Where Setup installs the program.</summary>
    public static string InstallDir => Path.Combine(LocalData, "LAIOWallpaper", "app");
    static string StageRoot => Path.Combine(LocalData, "LAIOWallpaper", "update");

    public sealed record Manifest(string Version, string Url, string Sha256, long Size, string? Notes);

    readonly string feed;
    readonly bool testFeed;
    static readonly HttpClient Http = MakeClient();

    /// <summary>idle (not checked yet), checking, current (nothing newer), none (no release published yet), available,
    /// downloading, installing, error.</summary>
    public string State { get; private set; } = "idle";
    public Manifest? Latest { get; private set; }
    public string? Error { get; private set; }
    public DateTime? CheckedAt { get; private set; }
    public int Percent { get; private set; }
    /// <summary>Raised on the thread that changed it (the UI thread: every call here comes from it).</summary>
    public event Action? Changed;

    public Updater(string? feedOverride)
    {
        testFeed = !string.IsNullOrWhiteSpace(feedOverride);
        feed = testFeed ? feedOverride!.Trim() : DefaultFeed;
    }

    /// <summary>Whether this copy can replace itself: it is the installed copy (or a test said so).</summary>
    public bool CanInstall => testFeed || SameFolder(AppContext.BaseDirectory, InstallDir);
    public bool Busy => State is "checking" or "downloading" or "installing";

    static HttpClient MakeClient()
    {
        var h = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = true, MaxAutomaticRedirections = 10 }) { Timeout = Timeout.InfiniteTimeSpan };
        h.DefaultRequestHeaders.UserAgent.ParseAdd($"LAIOWallpaper/{Program.Version}");
        return h;
    }

    static bool SameFolder(string a, string b) =>
        string.Equals(Path.GetFullPath(a).TrimEnd('\\', '/'), Path.GetFullPath(b).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);

    static Version? Parse(string? v) => System.Version.TryParse(v, out var x) ? new Version(x.Major, x.Minor, Math.Max(0, x.Build)) : null;

    void Set(string state, string? error = null)
    {
        State = state; Error = error;
        Changed?.Invoke();
    }

    /// <summary>Asks the feed for the newest release. Never throws: the outcome is in State (and Error).</summary>
    public async Task CheckAsync()
    {
        if (Busy) return;
        Set("checking");
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            using var res = await Http.GetAsync(feed, HttpCompletionOption.ResponseContentRead, cts.Token);
            CheckedAt = DateTime.Now;
            if (res.StatusCode == System.Net.HttpStatusCode.NotFound) { Latest = null; Log.Write("update: no release published yet"); Set("none"); return; }
            res.EnsureSuccessStatusCode();
            var m = Validate(JsonSerializer.Deserialize<Manifest>(await res.Content.ReadAsStringAsync(cts.Token), new JsonSerializerOptions { PropertyNameCaseInsensitive = true }));
            var mine = Parse(Program.Version);
            if (mine == null) throw new InvalidOperationException("this build has no version");
            Latest = m;
            bool newer = Parse(m.Version) > mine;
            Log.Write($"update: latest {m.Version}, this is {Program.Version}{(newer ? ": newer one available" : "")}");
            Set(newer ? "available" : "current");
        }
        catch (Exception ex)
        {
            CheckedAt = DateTime.Now;
            var why = ex is TaskCanceledException ? "GitHub didn't answer in time" : ex.Message;
            Log.Write($"update: check failed: {why}");
            Set("error", $"Couldn't check: {why}");
        }
    }

    Manifest Validate(Manifest? m)
    {
        if (m == null || Parse(m.Version) == null) throw new InvalidDataException("latest.json has no version");
        if (!Uri.TryCreate(m.Url, UriKind.Absolute, out var u) || !(u.Scheme == "https" || (testFeed && u.Scheme == "http")))
            throw new InvalidDataException("latest.json has no https download address");
        if (m.Sha256 is not { Length: 64 } || !m.Sha256.All(Uri.IsHexDigit)) throw new InvalidDataException("latest.json has no SHA-256");
        if (m.Size is <= 0 or > MaxZip) throw new InvalidDataException("latest.json has a wrong size");
        return m;
    }

    /// <summary>Downloads and checks the newest release, unpacks its app folder and starts it as the installer. The
    /// caller then closes the host. Throws with a message for people when anything is wrong; nothing installed is
    /// touched until the program has exited.</summary>
    public async Task<bool> DownloadAndStartAsync(string[] hostArgs)
    {
        if (Latest is not { } m || State != "available") throw new InvalidOperationException("There's no update to install.");
        if (!CanInstall) throw new InvalidOperationException("This copy isn't the installed one, so it can't update itself.");
        Percent = 0;
        Set("downloading");
        try
        {
            var stage = Path.Combine(StageRoot, m.Version);
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            Directory.CreateDirectory(stage);
            var zip = Path.Combine(stage, "release.zip");
            await DownloadAsync(m, zip);
            var app = Path.Combine(stage, "app");
            Unpack(zip, app);
            File.Delete(zip);
            var exe = Path.Combine(app, "LAIOWallpaper.exe");
            var fv = Parse(FileVersionInfo.GetVersionInfo(exe).FileVersion);
            if (fv != Parse(m.Version)) throw new InvalidDataException($"the downloaded program is version {fv?.ToString() ?? "?"}, not {m.Version}");

            var psi = new ProcessStartInfo(exe) { UseShellExecute = false, WorkingDirectory = app };
            psi.ArgumentList.Add(ApplyArg);
            psi.ArgumentList.Add(Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\', '/'));
            psi.ArgumentList.Add(Environment.ProcessId.ToString());
            psi.ArgumentList.Add(Program.Version);
            foreach (var a in hostArgs) psi.ArgumentList.Add(a);
            Process.Start(psi)?.Dispose();
            Log.Write($"update: {m.Version} downloaded and checked; installing it");
            Set("installing");
            return true;
        }
        catch (Exception ex)
        {
            var why = ex switch
            {
                TaskCanceledException => "the download took too long",
                HttpRequestException h => $"the download failed ({h.Message})",
                _ => ex.Message,
            };
            Log.Write($"update: {m.Version} not installed: {why}");
            try { Directory.Delete(Path.Combine(StageRoot, m.Version), true); } catch { }
            Set("available", $"Couldn't update: {why}");
            throw new InvalidOperationException($"Couldn't update: {why}.");
        }
    }

    async Task DownloadAsync(Manifest m, string to)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        using var res = await Http.GetAsync(m.Url, HttpCompletionOption.ResponseHeadersRead, cts.Token);
        res.EnsureSuccessStatusCode();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        long got = 0;
        await using (var src = await res.Content.ReadAsStreamAsync(cts.Token))
        await using (var dst = File.Create(to))
        {
            var buf = new byte[81920];
            int n, shown = -1;
            while ((n = await src.ReadAsync(buf, cts.Token)) > 0)
            {
                got += n;
                if (got > m.Size) throw new InvalidDataException("the download is bigger than it should be");
                hash.AppendData(buf, 0, n);
                await dst.WriteAsync(buf.AsMemory(0, n), cts.Token);
                var pct = (int)(got * 100 / m.Size);
                if (pct / 5 != shown) { shown = pct / 5; Percent = pct; Changed?.Invoke(); }
            }
        }
        if (got != m.Size) throw new InvalidDataException($"the download is {got} bytes, not {m.Size}");
        var sha = Convert.ToHexString(hash.GetHashAndReset());
        if (!string.Equals(sha, m.Sha256, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("the download's SHA-256 doesn't match latest.json");
    }

    /// <summary>Unpacks only "&lt;top folder&gt;/app/…" of the release zip, nothing outside the target folder.</summary>
    static void Unpack(string zip, string to)
    {
        using var z = ZipFile.OpenRead(zip);
        var root = Path.GetFullPath(to) + Path.DirectorySeparatorChar;
        int files = 0;
        foreach (var e in z.Entries)
        {
            var name = e.FullName.Replace('\\', '/');
            var slash = name.IndexOf('/');
            if (slash < 0 || !name[(slash + 1)..].StartsWith("app/", StringComparison.Ordinal)) continue;
            var rel = name[(slash + 1 + "app/".Length)..];
            if (rel.Length == 0 || rel.EndsWith('/')) continue;
            var path = Path.GetFullPath(Path.Combine(to, rel));
            if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("the zip has a file outside its folder");
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            e.ExtractToFile(path, overwrite: true);
            files++;
        }
        if (files == 0 || !File.Exists(Path.Combine(to, "LAIOWallpaper.exe"))) throw new InvalidDataException("the zip has no program in it");
    }

    /// <summary>Removes what an earlier update left (its download, the previous version's folder). Best effort.</summary>
    public static void CleanUp()
    {
        try { if (Directory.Exists(StageRoot)) Directory.Delete(StageRoot, true); } catch { }
        try
        {
            var old = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\', '/') + ".old";
            if (Directory.Exists(old)) Directory.Delete(old, true);
        }
        catch { }
    }

    // ---------------------------------------------------------------- the installer (the new version's exe)

    /// <summary>args: --apply-update &lt;install folder&gt; &lt;old host pid&gt; &lt;old version&gt; &lt;host arguments…&gt;.
    /// Runs from the unpacked update; never ends the old program itself (its watchdog would start it again).</summary>
    public static int Apply(string[] args, Func<string[], string> logPath)
    {
        if (args.Length < 4 || !int.TryParse(args[2], out var pid)) return 2;
        var dir = Path.GetFullPath(args[1]).TrimEnd('\\', '/');
        var from = args[3];
        var hostArgs = WithoutInternal(args[4..]).ToArray();
        Log.Init(logPath(hostArgs), rotate: false);
        var src = Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\', '/');
        Log.Write($"update: installing {Program.Version} over {from} in {dir}");
        if (SameFolder(src, dir)) { Log.Write("update: already running from the install folder; nothing to do"); return 2; }

        try { using var old = Process.GetProcessById(pid); if (!old.WaitForExit(60000)) { Log.Write("update: the program didn't exit within a minute; not installed"); return 1; } }
        catch (ArgumentException) { } // already gone

        // Its watchdog ends a moment after it, and WebView2 lets go of its files: moving the folder only works once
        // nothing in it is in use, so try for a while.
        var old_ = dir + ".old";
        try { if (Directory.Exists(old_)) Directory.Delete(old_, true); } catch { }
        Exception? last = null;
        for (int i = 0; i < 120; i++)
        {
            try { Directory.Move(dir, old_); last = null; break; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { last = ex; Thread.Sleep(500); }
        }
        if (last != null)
        {
            Log.Write($"update: the program folder is still in use ({last.Message}); not installed, starting {from} again");
            Start(dir, hostArgs, null);
            return 1;
        }
        try
        {
            Copy(src, dir);
        }
        catch (Exception ex)
        {
            Log.Write($"update: copying failed ({ex.Message}); putting {from} back");
            try { if (Directory.Exists(dir)) Directory.Delete(dir, true); Directory.Move(old_, dir); }
            catch (Exception ex2) { Log.Write($"update: couldn't put it back: {ex2.Message}. The previous version is in {old_}"); return 1; }
            Start(dir, hostArgs, null);
            return 1;
        }
        Start(dir, hostArgs, from);
        for (int i = 0; i < 10; i++)
        {
            try { Directory.Delete(old_, true); break; } catch { Thread.Sleep(500); } // the new host also tries, later
        }
        Log.Write($"update: {Program.Version} installed");
        return 0;
    }

    static void Copy(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (var f in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var dst = Path.Combine(to, Path.GetRelativePath(from, f));
            Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
            File.Copy(f, dst, overwrite: true);
        }
    }

    static void Start(string dir, string[] hostArgs, string? updatedFrom)
    {
        try
        {
            var psi = new ProcessStartInfo(Path.Combine(dir, "LAIOWallpaper.exe")) { UseShellExecute = false, WorkingDirectory = dir };
            foreach (var a in hostArgs) psi.ArgumentList.Add(a);
            if (updatedFrom != null) { psi.ArgumentList.Add(UpdatedFromArg); psi.ArgumentList.Add(updatedFrom); }
            Process.Start(psi)?.Dispose();
        }
        catch (Exception ex) { Log.Write($"update: couldn't start the program: {ex.Message}"); }
    }

    /// <summary>The host's arguments without the ones only one run should see (the watchdog's pid, "just updated").</summary>
    public static IEnumerable<string> WithoutInternal(IEnumerable<string> args)
    {
        using var e = args.GetEnumerator();
        while (e.MoveNext())
        {
            if (e.Current is Watchdog.WatchedArg or UpdatedFromArg) { e.MoveNext(); continue; }
            yield return e.Current;
        }
    }
}

internal sealed partial class HostController
{
    Updater? updater;
    readonly System.Windows.Forms.Timer updateTimer = new();
    ToolStripMenuItem? updateItem;
    string? toldAbout;
    bool cleanedUp, startCheck = true, autoInstalling;
    static readonly TimeSpan UpdateEvery = TimeSpan.FromHours(24);

    /// <summary>Called once the wallpapers are up: the first check comes 30 s later, then once a day. With
    /// "autoUpdate", a newer version found by that first check is installed without asking (once per start).</summary>
    void StartUpdates()
    {
        updater = new Updater(Program.UpdateFeed);
        updater.Changed += OnUpdateChanged;
        if (Program.UpdatedFrom is { } from)
        {
            Log.Write($"update: now running {Program.Version} (was {from})");
            balloonFor = null;
            tray.ShowBalloonTip(8000, "LAIOWallpaper", $"Updated to version {Program.Version}.", ToolTipIcon.Info);
        }
        updateTimer.Interval = 30_000;
        updateTimer.Tick += async (_, _) =>
        {
            updateTimer.Interval = 60 * 60 * 1000; // then look every hour whether a day has passed (also after sleep)
            if (closing || updater.Busy) return;
            if (!cleanedUp) { cleanedUp = true; Updater.CleanUp(); } // what the last update left, once it has surely exited
            bool atStart = startCheck;
            startCheck = false;
            if (!config.CheckForUpdates) return;
            if (!atStart && updater.CheckedAt is { } t && DateTime.Now - t < UpdateEvery) return;
            autoInstalling = atStart && config.AutoUpdate && updater.CanInstall;
            await updater.CheckAsync();
            if (!autoInstalling) return;
            if (updater.State != "available" || updater.Latest is not { } m || closing) { autoInstalling = false; return; }
            Log.Write($"update: installing {m.Version} by itself (autoUpdate)");
            balloonFor = null;
            tray.ShowBalloonTip(8000, "LAIOWallpaper", $"Updating to version {m.Version}…", ToolTipIcon.Info);
            try { await InstallUpdateAsync(fromTray: false); }
            catch (Exception ex)
            {
                autoInstalling = false;
                toldAbout = m.Version;
                balloonFor = "update";
                tray.ShowBalloonTip(10000, "LAIOWallpaper", $"{ex.Message} Click to try again.", ToolTipIcon.Warning);
                OnUpdateChanged();
            }
        };
        updateTimer.Start();
    }

    void OnUpdateChanged()
    {
        if (closing || updater == null) return;
        var u = updater;
        if (updateItem != null)
        {
            updateItem.Visible = u.State is "available" or "downloading" && u.Latest != null;
            updateItem.Enabled = u.State == "available";
            updateItem.Text = u.State == "downloading" ? $"Downloading {u.Latest?.Version}… {u.Percent}%" : $"Update to {u.Latest?.Version}…";
        }
        if (u.State == "available" && u.Latest is { } m && toldAbout != m.Version && !autoInstalling)
        {
            toldAbout = m.Version;
            balloonFor = "update";
            tray.ShowBalloonTip(10000, "LAIOWallpaper", $"Version {m.Version} is out (you have {Program.Version}). Click to update.", ToolTipIcon.Info);
        }
        menu?.Push("update", UpdateDto());
    }

    void AddUpdateTrayItem(ContextMenuStrip menu)
    {
        updateItem = new ToolStripMenuItem("Update…", null, (_, _) => AskToUpdate()) { Visible = false, Font = new Font(menu.Font, FontStyle.Bold) };
        menu.Items.Insert(1, updateItem);
        tray.BalloonTipClicked += (_, _) => { if (balloonFor == "update" && updater?.State == "available") AskToUpdate(); };
    }

    void AskToUpdate()
    {
        if (updater?.Latest is not { } m || updater.State != "available") return;
        if (!updater.CanInstall)
        {
            if (MessageBox.Show($"Version {m.Version} is out (you have {Program.Version}).\n\nThis copy isn't the installed one ({Updater.InstallDir}), so it can't update itself. Open the download page?",
                    "LAIOWallpaper update", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) Shell(Updater.ReleasesPage);
            return;
        }
        var notes = string.IsNullOrWhiteSpace(m.Notes) ? "" : $"\n\nWhat's new:\n{(m.Notes.Length > 800 ? m.Notes[..800] + "…" : m.Notes)}";
        if (MessageBox.Show($"Update LAIOWallpaper from {Program.Version} to {m.Version}?\n\nThe wallpapers go away for a few seconds while it updates, then come back.{notes}",
                "LAIOWallpaper update", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        _ = InstallUpdateAsync(fromTray: true);
    }

    async Task<object?> InstallUpdateAsync(bool fromTray)
    {
        if (updater == null) return null;
        try
        {
            if (await updater.DownloadAndStartAsync(Program.Args)) BeginInvoke(Close); // the installer waits for this exit
        }
        catch (Exception ex)
        {
            if (fromTray) MessageBox.Show(ex.Message, "LAIOWallpaper update", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            else throw;
        }
        return UpdateDto();
    }

    object UpdateDto() => updater is not { } u ? new { on = config.CheckForUpdates, auto = config.AutoUpdate, current = Program.Version } : new
    {
        on = config.CheckForUpdates,
        auto = config.AutoUpdate,
        current = Program.Version,
        state = u.State,
        latest = u.Latest?.Version,
        notes = u.State is "available" or "downloading" ? u.Latest?.Notes : null,
        error = u.Error,
        percent = u.Percent,
        checkedAt = u.CheckedAt?.ToString("HH:mm"),
        checkedToday = u.CheckedAt?.Date == DateTime.Today,
        canInstall = u.CanInstall,
        installDir = Updater.InstallDir,
    };

    async Task<object?> CheckUpdateNowAsync()
    {
        if (updater != null) await updater.CheckAsync();
        return UpdateDto();
    }
}
