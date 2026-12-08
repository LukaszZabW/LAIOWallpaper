using static DeskHost.Native;

namespace DeskHost;

/// <summary>Finds the desktop window layout and parents a window behind the desktop icons.</summary>
internal static class Desktop
{
    public record Layout(IntPtr Progman, bool Raised, IntPtr DefView, IntPtr WorkerW, IntPtr Parent, IntPtr InsertAfter, string Mode);

    public static Layout Discover()
    {
        var progman = FindWindow("Progman", null);
        // Ask Explorer to create the WorkerW behind the icons (both known variants).
        SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), SMTO_NORMAL, 1000, out _);
        SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, SMTO_NORMAL, 1000, out _);
        bool raised = (Ex(progman) & WS_EX_NOREDIRECTIONBITMAP) != 0;
        if (raised)
        {
            // Windows 11 24H2+: DefView and WorkerW are both children of Progman.
            var defView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            var workerW = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
            return new Layout(progman, true, defView, workerW, progman, defView, "24H2 layered Progman");
        }
        // Legacy: the WorkerW sibling that follows the top-level window hosting SHELLDLL_DefView.
        IntPtr host = IntPtr.Zero;
        EnumWindows((h, _) => { if (FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) { host = h; return false; } return true; }, IntPtr.Zero);
        var worker = FindWindowEx(IntPtr.Zero, host, "WorkerW", null);
        var dv = host != IntPtr.Zero ? FindWindowEx(host, IntPtr.Zero, "SHELLDLL_DefView", null) : IntPtr.Zero;
        return new Layout(progman, false, dv, worker, worker, IntPtr.Zero, "legacy WorkerW");
    }

    public static string Describe(Layout l)
    {
        var lines = new List<string> { $"mode={l.Mode} progman={l.Progman} raised={l.Raised} exstyle=0x{Ex(l.Progman):X8} defview={l.DefView} workerw={l.WorkerW}" };
        GetWindowRect(l.Progman, out var pr); lines.Add($"progman rect {pr}");
        foreach (var c in DirectChildren(l.Progman))
        {
            GetWindowRect(c, out var r);
            var proc = SafeProc(Pid(c));
            lines.Add($"  progman child (z-order) {c} {Cls(c)} proc={proc} ex=0x{Ex(c):X8} vis={IsWindowVisible(c)} {r}");
        }
        return string.Join(Environment.NewLine, lines);
    }

    static string SafeProc(uint pid) { try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return "?"; } }

    /// <summary>Parents <paramref name="hwnd"/> behind the icons and positions it over <paramref name="screenRect"/> (physical px).</summary>
    public static void Attach(IntPtr hwnd, Layout l, Rectangle screenRect)
    {
        var style = (long)GetWindowLongPtr(hwnd, GWL_STYLE);
        style &= ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
        style |= WS_CHILD;
        SetWindowLongPtr(hwnd, GWL_STYLE, (IntPtr)style);
        if (l.Raised)
        {
            // Microsoft's guidance: layered child with constant alpha 255, set BEFORE SetParent.
            var ex = Ex(hwnd) | WS_EX_LAYERED;
            ex &= ~WS_EX_APPWINDOW;
            SetWindowLongPtr(hwnd, GWL_EXSTYLE, (IntPtr)ex);
            SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
        }
        SetParent(hwnd, l.Parent);
        var r = new RECT { L = screenRect.Left, T = screenRect.Top, R = screenRect.Right, B = screenRect.Bottom };
        MapWindowPoints(IntPtr.Zero, l.Parent, ref r, 2);
        if (l.Raised)
        {
            SetWindowPos(hwnd, l.InsertAfter, r.L, r.T, r.W, r.H, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
            EnsureWorkerWAtBottom(l);
        }
        else
        {
            SetWindowPos(hwnd, IntPtr.Zero, r.L, r.T, r.W, r.H, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
        }
    }

    public static void EnsureWorkerWAtBottom(Layout l)
    {
        if (l.Raised && l.WorkerW != IntPtr.Zero && IsWindow(l.WorkerW))
            SetWindowPos(l.WorkerW, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    /// <summary>True when the window at the cursor is part of the desktop (icons or wallpaper), so input belongs to the wallpaper.</summary>
    public static bool IsDesktopAt(POINT pt, Layout l, out string cls)
    {
        var h = WindowFromPoint(pt);
        cls = Cls(h);
        if (cls is "SysListView32" or "SHELLDLL_DefView" or "WorkerW" or "Progman") return true;
        var root = GetAncestor(h, 2 /*GA_ROOT*/);
        return root == l.Progman || (l.WorkerW != IntPtr.Zero && root == l.WorkerW);
    }
}
