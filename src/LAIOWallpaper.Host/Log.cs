using System.Diagnostics;

namespace LAIOWallpaper.Host;

/// <summary>Append-only log file; rotated to host.log.1 once it passes 5 MB.</summary>
internal static class Log
{
    static readonly object Gate = new();
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    public static string File { get; private set; } = "";

    /// <summary>The watchdog shares the host's file and leaves rotating to the host.</summary>
    public static void Init(string path, bool rotate = true)
    {
        File = path;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (rotate) try
        {
            var fi = new FileInfo(path);
            if (fi.Exists && fi.Length > 5 * 1024 * 1024) System.IO.File.Move(path, path + ".1", overwrite: true);
        }
        catch { }
    }

    public static void Write(string s)
    {
        var line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} +{Clock.ElapsedMilliseconds,8}ms {s}";
        Debug.WriteLine(line);
        if (File == "") return;
        // Two processes write here (the host and its watchdog): retry briefly when the other one has the file open.
        lock (Gate)
            for (int i = 0; i < 5; i++)
            {
                try { System.IO.File.AppendAllText(File, line + Environment.NewLine); return; }
                catch (IOException) { Thread.Sleep(15); }
                catch { return; }
            }
    }
}
