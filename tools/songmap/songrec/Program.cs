using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LAIOWallpaper.Host;
using Windows.Media.Control;

// Records what Spotify plays (process loopback, the app's own capture) to one mono 24 kHz WAV per song, with a sidecar
// of numbers: a hash of the song (never its name), its length, and Windows' media-control position readings against
// the sample count, so a song position can be put on every sample. Prints numbers only.
// songrec <outDir> [maxMinutes]; stops at maxMinutes, on Ctrl+C, or when <outDir>\stop exists.
var outDir = args.Length > 0 ? args[0] : ".";
var maxMin = args.Length > 1 ? double.Parse(args[1], System.Globalization.CultureInfo.InvariantCulture) : 60;
Directory.CreateDirectory(outDir);
const int Rate = 24000;

var sp = Process.GetProcessesByName("Spotify");
var root = sp.FirstOrDefault(p => p.MainWindowHandle != IntPtr.Zero) ?? sp.OrderBy(p => { try { return p.StartTime; } catch { return DateTime.MaxValue; } }).FirstOrDefault();
if (root == null) { Console.WriteLine("Spotify isn't running"); return; }
var mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
GlobalSystemMediaTransportControlsSession? Sess() => mgr.GetSessions().FirstOrDefault(x => x.SourceAppUserModelId.Contains("Spotify", StringComparison.OrdinalIgnoreCase));

var gate = new object();
Song? cur = null; int n = 0;
var sw = Stopwatch.StartNew();
string key = "", pendingKey = ""; double durMs = 0;
bool quit = false; var playingNow = false;
Console.CancelKeyPress += (_, e) => { e.Cancel = true; quit = true; };

void Open()
{
    n++;
    cur = new Song(Path.Combine(outDir, $"song{n}.wav"), n, key, durMs);
    Console.WriteLine($"{DateTime.Now:HH:mm:ss} song {n} started ({durMs / 1000:F0} s long)");
}
void Close()
{
    if (cur == null) return;
    cur.Finish();
    Console.WriteLine($"{DateTime.Now:HH:mm:ss} song {cur.N} saved: {cur.Samples / (double)Rate:F0} s recorded, {cur.Marks.Count} position readings");
    cur = null;
}

float carry = 0; bool half = false;
using var cap = ProcessLoopback.Start(root.Id, (buf, frames) =>
{
    lock (gate)
    {
        if (cur == null || !playingNow) return;
        var w = sw.Elapsed.TotalMilliseconds;
        if (cur.FirstWall < 0) cur.FirstWall = w - frames * 1000.0 / ProcessLoopback.Rate;
        for (int i = 0; i < frames; i++)
        {
            float m = (buf[2 * i] + buf[2 * i + 1]) * 0.5f;
            if (!half) { carry = m; half = true; } else { cur.Write((carry + m) * 0.5f); half = false; }
        }
        cur.LastWall = w;
    }
}, ex => { Console.WriteLine($"capture stopped: {ex.GetType().Name}"); quit = true; });
Console.WriteLine($"recording Spotify (pid {root.Id}) to {outDir}; stop with Ctrl+C or a file named stop there");

DateTimeOffset lastUpd = default; var end = DateTime.Now.AddMinutes(maxMin);
while (!quit && DateTime.Now < end && !File.Exists(Path.Combine(outDir, "stop")))
{
    try
    {
        var s = Sess();
        if (s != null)
        {
            var p = await s.TryGetMediaPropertiesAsync();
            var k = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{p.Artist}\n{p.Title}")))[..10].ToLowerInvariant();
            var tl = s.GetTimelineProperties();
            playingNow = s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            lock (gate)
            {
                if (k != key && !string.IsNullOrEmpty(p.Title))
                {
                    if (k == pendingKey) { Close(); key = k; durMs = tl.EndTime.TotalMilliseconds; Open(); lastUpd = default; }
                    else pendingKey = k; // the same new song on two reads in a row
                }
                if (cur != null && tl.LastUpdatedTime != lastUpd && cur.FirstWall >= 0)
                {
                    lastUpd = tl.LastUpdatedTime;
                    // The wall time of that reading, on our clock: how long ago it was, from now.
                    var ago = (DateTimeOffset.Now - tl.LastUpdatedTime).TotalMilliseconds;
                    var atWall = sw.Elapsed.TotalMilliseconds - ago;
                    var playing = s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    cur.Marks.Add(new[] { Math.Round(cur.Samples - (cur.LastWall - atWall) * Rate / 1000.0), tl.Position.TotalMilliseconds, playing ? 1 : 0 });
                }
            }
        }
    }
    catch (Exception ex) { Console.WriteLine($"media controls: {ex.GetType().Name}"); }
    await Task.Delay(100);
}
lock (gate) Close();
Console.WriteLine("done");

sealed class Song
{
    readonly FileStream fs; readonly BinaryWriter bw; readonly string path;
    public readonly int N; public readonly string Key; public readonly double DurMs;
    public long Samples; public double FirstWall = -1, LastWall;
    public readonly List<double[]> Marks = new();
    long lastHdr;
    public Song(string path, int n, string key, double durMs)
    {
        this.path = path; N = n; Key = key; DurMs = durMs;
        fs = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.Read); bw = new BinaryWriter(fs);
        Header();
    }
    void Header()
    {
        long data = Samples * 2; var at = fs.Position; fs.Position = 0;
        bw.Write("RIFF"u8); bw.Write((int)(36 + data)); bw.Write("WAVEfmt "u8); bw.Write(16); bw.Write((short)1); bw.Write((short)1);
        bw.Write(24000); bw.Write(48000); bw.Write((short)2); bw.Write((short)16); bw.Write("data"u8); bw.Write((int)data);
        if (at > 44) fs.Position = at;
    }
    public void Write(float v)
    {
        bw.Write((short)Math.Clamp(v * 32767f, -32768f, 32767f)); Samples++;
        if (Samples - lastHdr > 48000) { lastHdr = Samples; Header(); bw.Flush(); Side(); }
    }
    void Side() => File.WriteAllText(Path.ChangeExtension(path, ".json"), JsonSerializer.Serialize(new { n = N, key = Key, durMs = DurMs, rate = 24000, samples = Samples, marks = Marks }));
    public void Finish() { Header(); bw.Flush(); fs.Dispose(); Side(); }
}
