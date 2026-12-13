using System.Runtime.InteropServices;

namespace LAIOWallpaper.Host;

/// <summary>
/// What one program plays, and nothing else: a WASAPI process-loopback capture (Windows 10 build 20348 and later) of a
/// process and its child processes, wherever their sound goes. The visualisers' "Spotify only" source
/// (<see cref="AudioSpectrum"/>). It asks for 48 kHz 32-bit float stereo (a process loopback has no mix format of its
/// own: Windows converts to what is asked). Runs on a thread of its own (an MTA one: Core Audio's objects are used
/// where they were made); <see cref="Data"/> gets the samples there, interleaved. Nothing comes while the program
/// plays nothing. Core Audio is called directly, and every object released at once (see OtherSound).
/// </summary>
internal sealed class ProcessLoopback : IDisposable
{
    public const int Rate = 48000, Channels = 2;
    /// <summary>The first Windows build that has process loopback.</summary>
    public const int MinBuild = 20348;
    public static bool Supported => OperatingSystem.IsWindowsVersionAtLeast(10, 0, MinBuild);

    readonly int pid;
    readonly Thread thread;
    readonly ManualResetEventSlim ready = new();
    readonly AutoResetEvent wake = new(false);
    volatile bool stop;
    Exception? failed;

    /// <summary>Samples (interleaved stereo floats) and how many frames, on the capture's thread.</summary>
    public event Action<float[], int>? Data;
    /// <summary>The capture ended by itself (the program's audio went away for good, or Windows stopped it).</summary>
    public event Action<Exception>? Stopped;

    ProcessLoopback(int pid)
    {
        this.pid = pid;
        thread = new Thread(Run) { IsBackground = true, Name = "process loopback" };
        thread.SetApartmentState(ApartmentState.MTA);
    }

    /// <summary>Starts capturing process <paramref name="pid"/> and its children. Throws when Windows refuses.</summary>
    public static ProcessLoopback Start(int pid, Action<float[], int> data, Action<Exception> stopped)
    {
        var p = new ProcessLoopback(pid);
        p.Data += data;
        p.Stopped += stopped;
        p.thread.Start();
        if (!p.ready.Wait(5000)) { p.Dispose(); throw new TimeoutException("process loopback: no answer from Windows"); }
        if (p.failed != null) { p.Dispose(); throw p.failed; }
        return p;
    }

    void Run()
    {
        IAudioClient? client = null;
        IAudioCaptureClient? cap = null;
        bool started = false;
        try
        {
            client = Activate(pid);
            var fmt = new WAVEFORMATEX { wFormatTag = 3, nChannels = Channels, nSamplesPerSec = Rate, wBitsPerSample = 32, nBlockAlign = Channels * 4, nAvgBytesPerSec = Rate * Channels * 4 };
            var pf = Marshal.AllocHGlobal(Marshal.SizeOf<WAVEFORMATEX>());
            try
            {
                Marshal.StructureToPtr(fmt, pf, false);
                Check(client.Initialize(0, LOOPBACK | EVENTCALLBACK | AUTOCONVERTPCM | SRC_DEFAULT_QUALITY, 200 * 10000, 0, pf, IntPtr.Zero), "Initialize");
            }
            finally { Marshal.FreeHGlobal(pf); }
            Check(client.SetEventHandle(wake.SafeWaitHandle.DangerousGetHandle()), "SetEventHandle");
            var iid = typeof(IAudioCaptureClient).GUID;
            Check(client.GetService(ref iid, out var svc), "GetService");
            cap = (IAudioCaptureClient)svc;
            Check(client.Start(), "Start");
            started = true;
        }
        catch (Exception ex) { failed = ex; }
        ready.Set();
        if (failed != null) { Release(cap); Release(client); return; }

        var buf = new float[4096];
        try
        {
            while (!stop)
            {
                wake.WaitOne(100);
                while (!stop)
                {
                    Check(cap!.GetNextPacketSize(out uint next), "GetNextPacketSize");
                    if (next == 0) break;
                    Check(cap.GetBuffer(out var p, out uint frames, out uint flags, out _, out _), "GetBuffer");
                    int n = (int)frames * Channels;
                    if (buf.Length < n) buf = new float[n];
                    if ((flags & SILENT) != 0) Array.Clear(buf, 0, n);
                    else Marshal.Copy(p, buf, 0, n);
                    Check(cap.ReleaseBuffer(frames), "ReleaseBuffer");
                    if (frames > 0) Data?.Invoke(buf, (int)frames);
                }
            }
        }
        catch (Exception ex) { if (!stop) Stopped?.Invoke(ex); }
        finally
        {
            if (started) try { client!.Stop(); } catch { }
            Release(cap); Release(client);
        }
    }

    static IAudioClient Activate(int pid)
    {
        var ap = new AUDIOCLIENT_ACTIVATION_PARAMS { ActivationType = 1 /* process loopback */, TargetProcessId = (uint)pid, ProcessLoopbackMode = 0 /* include the tree */ };
        int apSize = Marshal.SizeOf<AUDIOCLIENT_ACTIVATION_PARAMS>();
        var pAp = Marshal.AllocHGlobal(apSize);
        var pPv = Marshal.AllocHGlobal(Marshal.SizeOf<PROPVARIANT_BLOB>());
        IActivateAudioInterfaceAsyncOperation? op = null;
        try
        {
            Marshal.StructureToPtr(ap, pAp, false);
            Marshal.StructureToPtr(new PROPVARIANT_BLOB { vt = 65 /* VT_BLOB */, cbSize = (uint)apSize, pBlobData = pAp }, pPv, false);
            var done = new Completion();
            var iid = typeof(IAudioClient).GUID;
            Check(ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, pPv, done, out op), "ActivateAudioInterfaceAsync");
            if (!done.Event.Wait(5000)) throw new TimeoutException("process loopback: activation didn't finish");
            Check(op.GetActivateResult(out int hr, out var unk), "GetActivateResult");
            Check(hr, "activation");
            return (IAudioClient)unk;
        }
        finally
        {
            Release(op);
            Marshal.FreeHGlobal(pPv); Marshal.FreeHGlobal(pAp);
        }
    }

    static void Check(int hr, string what) { if (hr < 0) throw new COMException($"process loopback: {what} failed (0x{hr:X8})", hr); }
    static void Release(object? o) { if (o != null && Marshal.IsComObject(o)) Marshal.ReleaseComObject(o); }

    public void Dispose()
    {
        stop = true;
        wake.Set();
        if (thread.IsAlive && Thread.CurrentThread != thread) thread.Join(2000);
        Data = null; Stopped = null;
    }

    const uint LOOPBACK = 0x00020000, EVENTCALLBACK = 0x00040000, AUTOCONVERTPCM = 0x80000000, SRC_DEFAULT_QUALITY = 0x08000000, SILENT = 0x2;

    [ComVisible(true)]
    sealed class Completion : IActivateAudioInterfaceCompletionHandler, IAgileObject
    {
        public readonly ManualResetEventSlim Event = new();
        public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) { Event.Set(); return 0; }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_ACTIVATION_PARAMS { public int ActivationType; public uint TargetProcessId; public int ProcessLoopbackMode; }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPVARIANT_BLOB { public ushort vt, r1, r2, r3; public uint cbSize; public IntPtr pBlobData; }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    struct WAVEFORMATEX { public ushort wFormatTag, nChannels; public uint nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }

    [DllImport("Mmdevapi.dll", ExactSpelling = true)]
    static extern int ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid riid, IntPtr activationParams,
        IActivateAudioInterfaceCompletionHandler handler, out IActivateAudioInterfaceAsyncOperation op);

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler { [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op); }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation { [PreserveSig] int GetActivateResult(out int hr, [MarshalAs(UnmanagedType.IUnknown)] out object iface); }

    [ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject { }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, uint flags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint frames);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long def, out long min);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }
}
