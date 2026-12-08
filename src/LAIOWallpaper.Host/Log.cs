using System.Diagnostics;

namespace LAIOWallpaper.Host;

/// <summary>Append-only log file; rotated to host.log.1 once it passes 5 MB.</summary>
internal static class Log
{
    static readonly object Gate = new();
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    public static string File { get; private set; } = "";

    public static void Init(string path)
    {
        File = path;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        try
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
        lock (Gate) { try { System.IO.File.AppendAllText(File, line + Environment.NewLine); } catch { } }
    }
}
