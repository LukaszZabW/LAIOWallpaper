using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace LAIOWallpaper.Host;

/// <summary>
/// Crash recovery ("restartAfterCrash", on by default). The host starts a second copy of itself with
/// <c>--watchdog &lt;host pid&gt; &lt;host's arguments&gt;</c>, which waits for the host to end. A normal exit (the tray's
/// Exit, signing out, a config error) sets a named event first, and the watchdog then ends too. Any other end (a crash,
/// Task Manager) starts the host again with the same arguments, as does a host that hasn't answered Windows for a
/// minute (it is ended first). At most 3 restarts in 10 minutes; after that the watchdog gives up and logs why.
/// The restarted host is told the watchdog's pid (<c>--watched</c>), so there is only ever one, and the host starts a new
/// watchdog if that one goes away.
/// </summary>
internal static class Watchdog
{
    public const string Arg = "--watchdog", WatchedArg = "--watched";
    const int MaxRestarts = 3;
    static readonly TimeSpan RestartWindow = TimeSpan.FromMinutes(10), HangLimit = TimeSpan.FromSeconds(60);

    /// <summary>The event a host sets when it exits normally (one per WebView2 data folder, like the instance mutex).</summary>
    public static string CleanExitEvent(string instance) => $@"Local\LAIOWallpaper.CleanExit.{instance}";

    // ---------------------------------------------------------------- in the host

    static Process? current;

    /// <summary>The watchdog that started this host (its pid came with --watched), if it still runs.</summary>
    public static void Adopt(int pid)
    {
        try { current = Process.GetProcessById(pid); } catch { current = null; }
    }

    /// <summary>Starts a watchdog when there should be one and none runs, or ends it when the option is off. Called at
    /// start and every few seconds.</summary>
    public static void Ensure(bool on, string[] hostArgs)
    {
        bool running = current is { } c && !HasExited(c);
        if (on && !running)
        {
            try
            {
                var psi = new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false };
                psi.ArgumentList.Add(Arg);
                psi.ArgumentList.Add(Environment.ProcessId.ToString());
                foreach (var a in WithoutWatched(hostArgs)) psi.ArgumentList.Add(a);
                current = Process.Start(psi);
                Log.Write($"watchdog: started (pid {current?.Id})");
            }
            catch (Exception ex) { Log.Write($"watchdog: couldn't start: {ex.Message}"); current = null; }
        }
        else if (!on && running)
        {
            try { current!.Kill(); Log.Write("watchdog: stopped (restart after a crash is off)"); } catch { }
            current = null;
        }
    }

    static bool HasExited(Process p) { try { return p.HasExited; } catch { return true; } }

    static IEnumerable<string> WithoutWatched(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == WatchedArg) { i++; continue; }
            yield return args[i];
        }
    }

    // ---------------------------------------------------------------- the watchdog process

    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    const uint SMTO_ABORTIFHUNG = 0x2;
    /// <summary>Whether the host's UI thread takes a message within 5 s. (IsHungAppWindow doesn't work here: it says
    /// "not hung" for a hidden window even when its thread is suspended.)</summary>
    static bool Answers(IntPtr w) => SendMessageTimeout(w, 0 /* WM_NULL */, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, 5000, out _) != IntPtr.Zero;
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    const int SM_SHUTTINGDOWN = 0x2000;
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);

    /// <summary>The host's hidden controller window (it pumps the UI thread's messages), or zero before it exists.</summary>
    static IntPtr ControllerWindow(int pid)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, _) =>
        {
            GetWindowThreadProcessId(h, out var p);
            if (p != pid) return true;
            var sb = new StringBuilder(64);
            GetWindowText(h, sb, sb.Capacity);
            if (sb.ToString() != HostController.WindowTitle) return true;
            found = h; return false;
        }, IntPtr.Zero);
        return found;
    }

    /// <summary>args: --watchdog &lt;pid&gt; &lt;host arguments…&gt;</summary>
    public static int Run(string[] args, Func<string[], (string Log, string Instance)> paths)
    {
        if (args.Length < 2 || !int.TryParse(args[1], out var pid)) return 2;
        var hostArgs = WithoutWatched(args[2..]).ToArray();
        var (log, instance) = paths(hostArgs);
        Log.Init(log, rotate: false);
        using var cleanExit = new EventWaitHandle(false, EventResetMode.ManualReset, CleanExitEvent(instance));
        var restarts = new Queue<DateTime>();
        while (true)
        {
            Process? host = null;
            try { host = Process.GetProcessById(pid); _ = host.Handle; } catch { } // the handle, opened now, keeps the exit code readable
            var hungSince = (DateTime?)null;
            while (host != null && !host.WaitForExit(5000))
            {
                var w = ControllerWindow(pid);
                if (w != IntPtr.Zero && !Answers(w))
                {
                    hungSince ??= DateTime.Now;
                    if (DateTime.Now - hungSince < HangLimit) continue;
                    Log.Write($"watchdog: the host (pid {pid}) hasn't answered for {HangLimit.TotalSeconds:0} s; ending it");
                    try { host.Kill(); host.WaitForExit(10000); } catch { }
                    break;
                }
                hungSince = null;
            }
            if (cleanExit.WaitOne(0)) return 0; // the host exited normally (it logs that itself)
            if (GetSystemMetrics(SM_SHUTTINGDOWN) != 0) return 0;
            string code = "";
            try { if (host != null) code = $", exit code 0x{host.ExitCode:X8}"; } catch { }
            var now = DateTime.Now;
            while (restarts.Count > 0 && now - restarts.Peek() > RestartWindow) restarts.Dequeue();
            if (restarts.Count >= MaxRestarts)
            {
                Log.Write($"watchdog: the host (pid {pid}) ended again{code}; {MaxRestarts} restarts in {RestartWindow.TotalMinutes:0} min, giving up");
                return 1;
            }
            restarts.Enqueue(now);
            try
            {
                var psi = new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false };
                foreach (var a in hostArgs) psi.ArgumentList.Add(a);
                psi.ArgumentList.Add(WatchedArg);
                psi.ArgumentList.Add(Environment.ProcessId.ToString());
                var p = Process.Start(psi) ?? throw new InvalidOperationException("no process");
                Log.Write($"watchdog: the host (pid {pid}) ended without exiting{code}; started it again (pid {p.Id}, restart {restarts.Count} of {MaxRestarts} in {RestartWindow.TotalMinutes:0} min)");
                pid = p.Id;
            }
            catch (Exception ex) { Log.Write($"watchdog: couldn't restart the host: {ex.Message}"); return 1; }
        }
    }
}
