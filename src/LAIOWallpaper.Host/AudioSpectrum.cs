using NAudio.CoreAudioApi;
using NAudio.Dsp;
using NAudio.Wave;

namespace LAIOWallpaper.Host;

/// <summary>
/// What the speakers play, as 64 frequency bands per channel (0..1), the shape Wallpaper Engine's audio-reactive
/// scenes expect and WebWallGL's AudioSource takes. WASAPI loopback capture of the chosen output device (or the
/// default one, followed when it changes; a chosen device that is gone falls back to the default);
/// a 2048-point FFT per channel; bands log-spaced from 40 Hz to 16 kHz; -60..-10 dBFS mapped to 0..1;
/// instant attack and a short decay so bars fall smoothly. Silence (WASAPI sends nothing) decays to zero.
/// Runs only while some wallpaper needs it.
/// </summary>
internal sealed class AudioSpectrum : IDisposable
{
    public const int Bands = 64;
    const int N = 2048, M = 11; // FFT size, log2(N)
    const float MinHz = 40, MaxHz = 16000, FloorDb = -60, CeilDb = -10, Decay = 0.82f;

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

    /// <summary>The output device to follow (an endpoint id), or null for the default output.</summary>
    public void SetDevice(string? id)
    {
        preferred = id;
        if (active) { Log.Write("audio: device setting changed; restarting capture"); Stop(); Start(); }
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

    void Stop()
    {
        var c = capture; capture = null;
        if (c == null) return;
        try { c.DataAvailable -= OnData; c.StopRecording(); c.Dispose(); } catch { }
        lock (gate) { foreach (var b in bands) Array.Clear(b); }
    }

    void CheckDevice()
    {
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
                    double lo = MinHz * Math.Pow(MaxHz / MinHz, (double)i / Bands), hi = MinHz * Math.Pow(MaxHz / MinHz, (double)(i + 1) / Bands);
                    // Bins whose centre lies in [lo, hi); a band narrower than a bin (the low end: a bin is ~23 Hz)
                    // takes the bin nearest its centre, so it is never read from a bin below the band.
                    int k0 = (int)Math.Ceiling(lo / hzPerBin), k1 = (int)Math.Ceiling(hi / hzPerBin) - 1;
                    if (k1 < k0) k0 = k1 = (int)Math.Round(Math.Sqrt(lo * hi) / hzPerBin);
                    k0 = Math.Clamp(k0, 1, N / 2 - 1); k1 = Math.Clamp(k1, k0, N / 2 - 1);
                    double peak = 0;
                    for (int k = k0; k <= k1; k++) peak = Math.Max(peak, Math.Sqrt(fft[k].X * fft[k].X + fft[k].Y * fft[k].Y));
                    double amp = peak * 4; // 1/N scaling * 2 (one-sided) / 0.5 (Hann gain) -> sine amplitude
                    double db = 20 * Math.Log10(amp + 1e-12);
                    float v = (float)Math.Clamp((db - FloorDb) / (CeilDb - FloorDb), 0, 1);
                    b[i] = Math.Max(v, b[i] * Decay);
                }
            }
            return ((float[])bands[0].Clone(), (float[])bands[1].Clone());
        }
    }

    public void Dispose() { deviceCheck.Dispose(); Stop(); }
}
