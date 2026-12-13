using System.Runtime.InteropServices;

namespace LAIOWallpaper.Host;

/// <summary>
/// Notices when another program is making sound ("muteWhenOtherSound"): four times a second, on a thread of its own, it
/// reads the peak meter of every active output and, on one that is sounding, of each audio session on it, skipping
/// Windows' system sounds and this program's own processes (the wallpapers' WebView2 audio runs in a child of a child of
/// the host). A program counts once it has been heard for half a second (a second while the wallpapers are heard; a
/// notification ding doesn't), and <see cref="Playing"/> names it until it has been quiet for <see cref="Quiet"/>, so
/// the gap between two songs doesn't bring the wallpapers back for a moment.
/// A program that records the output (this host's own visualiser capture, Discord, OBS) also has a session there, whose
/// meter shows the mix, the wallpapers' own sound included: at the output's level (measured: this host's capture) or at
/// the loudest session's (measured: Discord). While the wallpapers are heard, a session within a quarter of either is
/// taken for such a recording and skipped; otherwise the wallpapers would mute themselves, come back 3 s later, and
/// mute again. Another program as loud as the wallpapers may then take a sample or two longer to count.
/// Core Audio is called directly, and every object released at once: NAudio's wrappers leave theirs to the finalizer,
/// and at this rate the host gained 26 handles a second (measured).
/// </summary>
internal sealed class OtherSound : IDisposable
{
    const float Threshold = 0.01f; // peak meter, 0-1: -40 dB. Discord's idle hiss sits near -80 dB.
    const int Sustain = 2;         // samples in a row (250 ms apart) before a program counts: half a second
    const int SustainOverOurs = 4; // the same while the wallpapers are heard: a second
    static readonly TimeSpan Quiet = TimeSpan.FromSeconds(3);

    readonly SynchronizationContext ui;
    readonly Action<string?> changed;
    Thread? thread;
    volatile bool stop;
    int generation;

    /// <summary>The program heard (its file name, e.g. "Spotify.exe"; a best guess, as a program recording the output
    /// sounds exactly like what it records), or null. Set on the UI thread.</summary>
    public string? Playing { get; private set; }
    public bool Running => thread != null;

    public OtherSound(Action<string?> changed)
    {
        this.changed = changed;
        ui = SynchronizationContext.Current ?? new System.Windows.Forms.WindowsFormsSynchronizationContext();
    }

    public void Start()
    {
        if (thread != null) return;
        stop = false;
        int g = ++generation;
        thread = new Thread(() => Loop(g)) { IsBackground = true, Name = "OtherSound" };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
        Log.Write("other sound: watching");
    }

    public void Stop()
    {
        if (thread == null) return;
        stop = true; generation++;
        thread.Join(2000);
        thread = null;
        Log.Write("other sound: off");
        if (Playing != null) { Playing = null; changed(null); }
    }

    void Loop(int g)
    {
        IMMDeviceEnumerator? devices = null;
        var recorders = new HashSet<int>(); // sessions seen at a recording's level: named last
        DateTime heard = DateTime.MinValue;
        string? who = null, reported = null;
        bool failedOnce = false;
        int streak = 0;
        try
        {
            devices = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            while (!stop)
            {
                try
                {
                    var (now, oursHeard) = Find(devices, recorders);
                    // While the wallpapers are heard, a recording can miss the level check now and then: ask for longer.
                    if (now != null) { if (++streak >= (oursHeard ? SustainOverOurs : Sustain)) { who = now; heard = DateTime.UtcNow; } }
                    else streak = 0;
                }
                catch (Exception ex) { if (!failedOnce) { failedOnce = true; Log.Write($"other sound: {ex.Message}"); } }
                var state = DateTime.UtcNow - heard < Quiet ? who : null;
                if (state != reported)
                {
                    reported = state;
                    ui.Post(_ =>
                    {
                        if (g != generation) return;
                        Playing = state;
                        changed(state);
                    }, null);
                }
                for (int i = 0; i < 5 && !stop; i++) Thread.Sleep(50);
            }
        }
        catch (Exception ex) { Log.Write($"other sound: can't watch: {ex.Message}"); }
        finally { Release(devices); }
    }

    /// <summary>A program other than this one whose sound is above the threshold now (its file name, or null), and
    /// whether the wallpapers themselves are heard.</summary>
    static (string? Name, bool OursHeard) Find(IMMDeviceEnumerator devices, HashSet<int> recorders)
    {
        Dictionary<int, (int Parent, string Name)>? procs = null;
        HashSet<int>? mine = null;
        int self = Environment.ProcessId;
        bool anyOurs = false;
        string? found = null;
        Check(devices.EnumAudioEndpoints(0 /* eRender */, 1 /* DEVICE_STATE_ACTIVE */, out var list));
        try
        {
            Check(list.GetCount(out uint count));
            for (uint d = 0; d < count; d++)
            {
                IMMDevice? dev = null; object? meterObj = null, managerObj = null; IAudioSessionEnumerator? sessions = null;
                try
                {
                    Check(list.Item(d, out dev));
                    var iid = typeof(IAudioMeterInformation).GUID;
                    Check(dev.Activate(ref iid, 1 /* CLSCTX_INPROC_SERVER */, IntPtr.Zero, out meterObj));
                    Check(((IAudioMeterInformation)meterObj).GetPeakValue(out float output));
                    if (output < Threshold) continue; // nothing sounding here: skip its sessions
                    iid = typeof(IAudioSessionManager2).GUID;
                    Check(dev.Activate(ref iid, 1, IntPtr.Zero, out managerObj));
                    Check(((IAudioSessionManager2)managerObj).GetSessionEnumerator(out sessions));
                    Check(sessions.GetCount(out int n));
                    var loud = new List<(int Pid, float Peak)>();
                    for (int i = 0; i < n; i++)
                    {
                        IAudioSessionControl2? s = null;
                        try
                        {
                            if (sessions.GetSession(i, out s) != 0 || s == null) continue;
                            if (s.IsSystemSoundsSession() == 0) continue; // S_OK: it is
                            if (s.GetState(out int st) != 0 || st != 1 /* AudioSessionStateActive */) continue;
                            if (((IAudioMeterInformation)s).GetPeakValue(out float peak) != 0 || peak < Threshold) continue;
                            if (s.GetProcessId(out uint pid) != 0) continue;
                            loud.Add(((int)pid, peak));
                        }
                        finally { Release(s); }
                    }
                    if (loud.Count == 0) continue;
                    procs ??= Processes();
                    mine ??= Descendants(procs, self);
                    // The host's own session is its visualiser capture; the wallpapers' sound is in its WebView2 children.
                    float ours = loud.Where(x => x.Pid != self && mine.Contains(x.Pid)).Select(x => x.Peak).DefaultIfEmpty(0).Max();
                    anyOurs |= ours >= Threshold;
                    var others = loud.Where(x => x.Pid != 0 && !mine.Contains(x.Pid)).ToList();
                    if (ours >= Threshold)
                        foreach (var x in others.Where(x => Near(x.Peak, output) || Near(x.Peak, ours)).ToList()) { recorders.Add(x.Pid); others.Remove(x); }
                    // Name the source, not a recording of it (which, once the wallpapers are quiet, sits at the source's
                    // level, or at the output's): last the sessions caught at a recording's level before, then those at
                    // the output's level, then the quietest.
                    var first = others.OrderBy(x => recorders.Contains(x.Pid) ? 1 : 0).ThenBy(x => Near(x.Peak, output) ? 1 : 0).ThenBy(x => x.Peak).FirstOrDefault();
                    if (found == null && first.Pid != 0) found = procs.TryGetValue(first.Pid, out var p) ? p.Name : $"process {first.Pid}";
                }
                finally { Release(sessions); Release(managerObj); Release(meterObj); Release(dev); }
            }
        }
        finally { Release(list); }
        return (found, anyOurs);
    }

    static bool Near(float a, float b) => Math.Abs(a - b) <= 0.25f * b;
    static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }
    static void Release(object? o) { if (o != null && Marshal.IsComObject(o)) Marshal.ReleaseComObject(o); }

    static HashSet<int> Descendants(Dictionary<int, (int Parent, string Name)> procs, int root)
    {
        var set = new HashSet<int> { root };
        for (bool grew = true; grew;)
        {
            grew = false;
            foreach (var (pid, p) in procs)
                if (!set.Contains(pid) && set.Contains(p.Parent)) { set.Add(pid); grew = true; }
        }
        return set;
    }

    internal static Dictionary<int, (int Parent, string Name)> Processes()
    {
        var map = new Dictionary<int, (int, string)>();
        var snap = CreateToolhelp32Snapshot(2 /* TH32CS_SNAPPROCESS */, 0);
        if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return map;
        try
        {
            var e = new PROCESSENTRY32 { dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32>() };
            for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e))
                map[(int)e.th32ProcessID] = ((int)e.th32ParentProcessID, e.szExeFile);
        }
        finally { CloseHandle(snap); }
        return map;
    }

    public void Dispose() => Stop();

    // ---------------------------------------------------------------- Core Audio (only the methods used, in vtable order)

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int Item(uint index, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr sessionGuid, int flags, out IntPtr control);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr sessionGuid, int flags, out IntPtr volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        // IAudioSessionControl
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr name, IntPtr context);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr path, IntPtr context);
        [PreserveSig] int GetGroupingParam(out Guid group);
        [PreserveSig] int SetGroupingParam(IntPtr group, IntPtr context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr client);
        // IAudioSessionControl2
        [PreserveSig] int GetSessionIdentifier(out IntPtr id);
        [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float peak);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32
    {
        public uint dwSize, cntUsage, th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID, cntThreads, th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32 e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32 e);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
}
