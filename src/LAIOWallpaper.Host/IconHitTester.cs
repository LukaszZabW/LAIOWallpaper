using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// Asks Explorer's desktop icon list (a SysListView32 in explorer.exe) whether a screen point is on an icon.
/// LVM_HITTEST takes a pointer to an LVHITTESTINFO, which must live in Explorer's address space,
/// so one small buffer is allocated there and reused until Explorer or the list view changes.
/// </summary>
internal sealed class IconHitTester : IDisposable
{
    IntPtr listView, process, remote;
    uint pid;
    const int Size = 24; // LVHITTESTINFO: POINT pt; UINT flags; int iItem; int iSubItem; int iGroup

    public void Reset(IntPtr newListView)
    {
        Free();
        listView = newListView;
        if (listView == IntPtr.Zero) return;
        pid = Pid(listView);
        process = OpenProcess(PROCESS_VM_OPERATION | PROCESS_VM_WRITE | PROCESS_VM_READ, false, pid);
        if (process == IntPtr.Zero) { Log.Write($"icons: OpenProcess(explorer {pid}) failed, error {System.Runtime.InteropServices.Marshal.GetLastWin32Error()}; clicks on icons will also reach the wallpaper"); return; }
        remote = VirtualAllocEx(process, IntPtr.Zero, (UIntPtr)Size, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (remote == IntPtr.Zero) Log.Write($"icons: VirtualAllocEx failed, error {System.Runtime.InteropServices.Marshal.GetLastWin32Error()}");
    }

    /// <summary>Index of the icon at <paramref name="screenPt"/>, or -1 (no icon, or the check is unavailable).</summary>
    public int IconAt(POINT screenPt)
    {
        if (remote == IntPtr.Zero || !IsWindow(listView) || !IsWindowVisible(listView)) return -1;
        var p = screenPt;
        ScreenToClient(listView, ref p);
        var buf = new byte[Size];
        BitConverter.TryWriteBytes(buf.AsSpan(0, 4), p.X);
        BitConverter.TryWriteBytes(buf.AsSpan(4, 4), p.Y);
        if (!WriteProcessMemory(process, remote, buf, (UIntPtr)Size, out _)) return -1;
        // 50 ms ceiling: never let a busy Explorer stall input handling.
        if (SendMessageTimeout(listView, LVM_HITTEST, IntPtr.Zero, remote, SMTO_ABORTIFHUNG, 50, out var result) == IntPtr.Zero) return -1;
        return (int)(long)result;
    }

    void Free()
    {
        if (remote != IntPtr.Zero && process != IntPtr.Zero) VirtualFreeEx(process, remote, UIntPtr.Zero, MEM_RELEASE);
        if (process != IntPtr.Zero) CloseHandle(process);
        remote = process = IntPtr.Zero;
    }

    public void Dispose() => Free();
}
