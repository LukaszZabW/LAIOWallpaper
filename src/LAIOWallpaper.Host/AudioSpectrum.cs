using NAudio.CoreAudioApi;
using NAudio.Dsp;
using NAudio.Wave;

namespace LAIOWallpaper.Host;

/// <summary>
/// What the speakers play, as 64 frequency bands per channel (0..1), the shape Wallpaper Engine's audio-reactive
/// scenes expect and WebWallGL's AudioSource takes. WASAPI loopback capture of the chosen output device (or the
/// default one, followed when it changes; a chosen device that is gone falls back to the default);
/// a 2048-point FFT per channel. Bands and levels follow Wallpaper Engine's, as measured against it on the same music
/// (see <see cref="BandCentreHz"/> and <see cref="Level"/>): one 23.4 Hz bin per band up to band 29, then wider bands
/// up to about 14 kHz; 60 dB from 0 to 1, the high bands boosted. No smoothing between updates (WE's bars jump
/// as much up as down from frame to frame). Silence (WASAPI sends nothing) decays to zero.
/// Runs only while some wallpaper needs it.
/// With "Spotify only" (<see cref="SetDevice"/>), what Spotify plays instead, and nothing else (a video, a game, a
/// call): a process-loopback capture of Spotify's processes (<see cref="ProcessLoopback"/>), on any output. Found again
/// when Spotify restarts; nothing (still bands) while it isn't running. On Windows before build 20348, which can't, the
/// output as before. Measured on the same music, Spotify alone: the same level as the output's capture.
/// </summary>
internal sealed class AudioSpectrum : IDisposable
{
    public const int Bands = 64;
    const int N = 2048, M = 11; // FFT size, log2(N)
    const float Decay = 0.82f;

    /// <summary>Centre of band <paramref name="b"/> (0..63) in Hz. Measured: the FFT bin of 2048 at 48 kHz whose level
    /// tracks WE's band best was band + 1 up to band 29 and 4.774e-5 x band^3.95 above (band 40: bin ~100, 2.3 kHz;
    /// band 63: bin ~610, 14 kHz).</summary>
    static double BandCentreHz(double b) => 48000.0 / 2048 * (b <= 0 ? b + 1 : Math.Max(b + 1, 4.774e-5 * Math.Pow(b, 3.95)));

    /// <summary>A band's 0..1 value from its peak level (dB, a full-scale sine = 0): 0 at -65 dB, 1 at -5 dB, both
    /// 1.15 dB lower for each band above 29 (-104 dB to -44 dB at band 63), which boosts the treble. Fitted side by side with WE on
    /// the same music: first by matching each band's spread of values to its spread of levels, then so that each group of
    /// 8 bands has about WE's average (WE's bars still swing further).</summary>
    static float Level(int b, double db) => (float)Math.Clamp((db - (-65 - 1.15 * Math.Max(0, b - 29))) / 60, 0, 1);

    readonly object gate = new();
    readonly float[][] ring = { new float[N], new float[N] };
    readonly float[][] bands = { new float[Bands], new float[Bands] };
    readonly float[] window = new float[N];
    readonly Complex[] fft = new Complex[N];
    readonly System.Threading.Timer deviceCheck;
    WasapiLoopbackCapture? capture;
    string? deviceId;
    int pos, sampleRate = 48000;
    long lastData;
    bool active;

    public AudioSpectrum()
    {
        for (int i = 0; i < N; i++) window[i] = (float)(0.5 - 0.5 * Math.Cos(2 * Math.PI * i / (N - 1)));
        deviceCheck = new System.Threading.Timer(_ => CheckDevice(), null, Timeout.Infinite, Timeout.Infinite);
    }

    string? preferred;
    bool spotifyOnly;
    ProcessLoopback? proc;
    int procPid;          // the Spotify process captured (0: none found)
    bool procDead;        // the process capture ended by itself: the next check starts it again
    bool warnedOld;

    /// <summary>The output device to follow (an endpoint id), or null for the default output; or only Spotify's sound.</summary>
    public void SetDevice(string? id, bool spotifyOnly = false)
    {
        if (id == preferred && spotifyOnly == this.spotifyOnly) return;
        preferred = id;
        this.spotifyOnly = spotifyOnly;
        if (active) { Log.Write("audio: source setting changed; restarting capture"); Stop(); Start(); }
    }

    bool SpotifyMode
    {
        get
        {
            if (!spotifyOnly) return false;
            if (ProcessLoopback.Supported) return true;
            if (!warnedOld) { warnedOld = true; Log.Write($"audio: \"Spotify only\" needs Windows build {ProcessLoopback.MinBuild} or later; capturing the output"); }
            return false;
        }
    }

    /// <summary>Spotify's first process (the one the others were started by), or 0.</summary>
    static int SpotifyRoot()
    {
        var all = OtherSound.Processes();
        foreach (var (pid, (parent, name)) in all)
            if (name.Equals("Spotify.exe", StringComparison.OrdinalIgnoreCase)
                && !(all.TryGetValue(parent, out var p) && p.Name.Equals("Spotify.exe", StringComparison.OrdinalIgnoreCase)))
                return pid;
        return 0;
    }

    /// <summary>Active output devices, for the menu.</summary>
    public static List<(string Id, string Name)> Outputs()
    {
        var list = new List<(string, string)>();
        try
        {
            using var en = new MMDeviceEnumerator();
            foreach (var d in en.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active)) { list.Add((d.ID, d.FriendlyName)); d.Dispose(); }
        }
        catch (Exception ex) { Log.Write($"audio: cannot list devices: {ex.Message}"); }
        return list;
    }

    /// <summary>The device to capture now: the chosen one while it is active, otherwise the default output.</summary>
    MMDevice Target(MMDeviceEnumerator en)
    {
        if (preferred != null)
        {
            try { var d = en.GetDevice(preferred); if (d.State == DeviceState.Active) return d; d.Dispose(); }
            catch { }
        }
        return en.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
    }

    public void SetActive(bool on)
    {
        lock (gate)
        {
            if (on == active) return;
            active = on;
        }
        if (on) { Start(); deviceCheck.Change(3000, 3000); }
        else { deviceCheck.Change(Timeout.Infinite, Timeout.Infinite); Stop(); }
        Log.Write($"audio: loopback capture {(on ? "on" : "off")}");
    }

    void Start()
    {
        if (SpotifyMode) { StartSpotify(); return; }
        try
        {
            using var en = new MMDeviceEnumerator();
            var dev = Target(en); // kept: the capture uses it
            deviceId = dev.ID;
            var c = new WasapiLoopbackCapture(dev);
            sampleRate = c.WaveFormat.SampleRate;
            if (c.WaveFormat.Encoding != WaveFormatEncoding.IeeeFloat || c.WaveFormat.BitsPerSample != 32)
                Log.Write($"audio: unexpected mix format {c.WaveFormat}; spectrum may be wrong");
            c.DataAvailable += OnData;
            // A capture that dies (device unplugged, exclusive mode, driver reset) is restarted by the next device check.
            c.RecordingStopped += (_, e) => { if (e.Exception != null) { Log.Write($"audio: capture stopped: {e.Exception.Message}; retrying"); deviceId = null; } };
            c.StartRecording();
            capture = c;
            Log.Write($"audio: capturing \"{dev.FriendlyName}\" {c.WaveFormat.SampleRate} Hz {c.WaveFormat.Channels} ch");
        }
        catch (Exception ex) { Log.Write($"audio: cannot capture: {ex.Message}"); capture = null; }
    }

    void StartSpotify()
    {
        procDead = false;
        procPid = SpotifyRoot();
        if (procPid == 0) { Log.Write("audio: Spotify only: Spotify isn't running; waiting for it"); return; }
        try
        {
            proc = ProcessLoopback.Start(procPid, (buf, frames) => Feed(buf, frames, ProcessLoopback.Channels),
                ex => { Log.Write($"audio: Spotify capture stopped: {ex.Message}; retrying"); procDead = true; });
            sampleRate = ProcessLoopback.Rate;
            Log.Write($"audio: capturing Spotify only (pid {procPid}) {ProcessLoopback.Rate} Hz {ProcessLoopback.Channels} ch");
        }
        catch (Exception ex) { Log.Write($"audio: cannot capture Spotify: {ex.Message}"); proc = null; procDead = true; }
    }

    void Stop()
    {
        var p = proc; proc = null;
        p?.Dispose();
        var c = capture; capture = null;
        if (c != null) try { c.DataAvailable -= OnData; c.StopRecording(); c.Dispose(); } catch { }
        lock (gate) { foreach (var b in bands) Array.Clear(b); }
    }

    void CheckDevice()
    {
        if (SpotifyMode)
        {
            // Spotify started, quit or restarted (a new process), or its capture ended: start again.
            if (active && (procDead || SpotifyRoot() != procPid)) { Stop(); Start(); }
            return;
        }
        try
        {
            using var en = new MMDeviceEnumerator();
            using var dev = Target(en);
            if (dev.ID != deviceId && active) { Log.Write("audio: output device changed; restarting capture"); Stop(); Start(); }
        }
        catch { }
    }

    void OnData(object? s, WaveInEventArgs e)
    {
        var c = capture;
        if (c == null || e.BytesRecorded == 0) return;
        int ch = c.WaveFormat.Channels, frames = e.BytesRecorded / 4 / ch;
        lock (gate)
        {
            for (int f = 0; f < frames; f++)
            {
                int o = f * ch * 4;
                float l = BitConverter.ToSingle(e.Buffer, o);
                float r = ch > 1 ? BitConverter.ToSingle(e.Buffer, o + 4) : l;
                ring[0][pos] = l; ring[1][pos] = r;
                pos = (pos + 1) % N;
            }
            lastData = Environment.TickCount64;
        }
    }

    /// <summary>Interleaved float samples from the Spotify capture.</summary>
    void Feed(float[] buf, int frames, int ch)
    {
        lock (gate)
        {
            for (int f = 0; f < frames; f++)
            {
                float l = buf[f * ch], r = ch > 1 ? buf[f * ch + 1] : l;
                ring[0][pos] = l; ring[1][pos] = r;
                pos = (pos + 1) % N;
            }
            lastData = Environment.TickCount64;
        }
    }

    /// <summary>Advances the analysis (call ~30 times a second) and returns copies of the current bands.</summary>
    public (float[] Left, float[] Right) Update()
    {
        lock (gate)
        {
            bool silent = Environment.TickCount64 - lastData > 150;
            for (int c = 0; c < 2; c++)
            {
                var b = bands[c];
                if (silent) { for (int i = 0; i < Bands; i++) b[i] *= Decay; continue; }
                for (int i = 0; i < N; i++)
                {
                    var x = ring[c][(pos + i) % N] * window[i];
                    fft[i].X = x; fft[i].Y = 0;
                }
                FastFourierTransform.FFT(true, M, fft); // forward FFT, result scaled by 1/N
                double hzPerBin = (double)sampleRate / N;
                for (int i = 0; i < Bands; i++)
                {
                    // The bins between this band's centre and its neighbours' (midpoints); a narrow band takes the bin
                    // nearest its centre.
                    double lo = (BandCentreHz(i - 1) + BandCentreHz(i)) / 2, hi = (BandCentreHz(i) + BandCentreHz(i + 1)) / 2;
                    int k0 = (int)Math.Ceiling(lo / hzPerBin), k1 = (int)Math.Floor(hi / hzPerBin);
                    if (k1 < k0) k0 = k1 = (int)Math.Round(BandCentreHz(i) / hzPerBin);
                    k0 = Math.Clamp(k0, 1, N / 2 - 1); k1 = Math.Clamp(k1, k0, N / 2 - 1);
                    double peak = 0;
                    for (int k = k0; k <= k1; k++) peak = Math.Max(peak, Math.Sqrt(fft[k].X * fft[k].X + fft[k].Y * fft[k].Y));
                    double amp = peak * 4; // 1/N scaling * 2 (one-sided) / 0.5 (Hann gain) -> sine amplitude
                    b[i] = Level(i, 20 * Math.Log10(amp + 1e-12));
                }
            }
            return ((float[])bands[0].Clone(), (float[])bands[1].Clone());
        }
    }

    public void Dispose() { deviceCheck.Dispose(); Stop(); }
}
