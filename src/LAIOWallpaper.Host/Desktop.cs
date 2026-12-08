using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>Finds Explorer's desktop windows and parents a window behind the desktop icons.</summary>
internal static class Desktop
{
    /// <param name="Raised">Windows 11 24H2+: Progman is a layered (no redirection bitmap) window that holds DefView and WorkerW.</param>
    /// <param name="Parent">The window wallpapers become children of.</param>
    /// <param name="InsertAfter">Z-order anchor: wallpapers go directly below this (the icons) when Raised.</param>
    public sealed record Layout(IntPtr Progman, bool Raised, IntPtr DefView, IntPtr ListView, IntPtr WorkerW, IntPtr Parent, IntPtr InsertAfter, string Mode);

    public static Layout Discover()
    {
        var progman = FindWindow("Progman", null);
        // Ask Explorer to create the WorkerW behind the icons (both known variants of the message).
        SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), SMTO_NORMAL, 1000, out _);
        SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, SMTO_NORMAL, 1000, out _);
        bool raised = (Ex(progman) & WS_EX_NOREDIRECTIONBITMAP) != 0;
        if (raised)
        {
            var defView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            var workerW = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
            var lv = defView != IntPtr.Zero ? FindWindowEx(defView, IntPtr.Zero, "SysListView32", null) : IntPtr.Zero;
            return new Layout(progman, true, defView, lv, workerW, progman, defView, "24H2 layered Progman");
        }
        // Legacy: the WorkerW sibling that follows the top-level window hosting SHELLDLL_DefView.
        IntPtr host = IntPtr.Zero;
        EnumWindows((h, _) => { if (FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) { host = h; return false; } return true; }, IntPtr.Zero);
        var worker = FindWindowEx(IntPtr.Zero, host, "WorkerW", null);
        var dv = host != IntPtr.Zero ? FindWindowEx(host, IntPtr.Zero, "SHELLDLL_DefView", null) : IntPtr.Zero;
        var lv2 = dv != IntPtr.Zero ? FindWindowEx(dv, IntPtr.Zero, "SysListView32", null) : IntPtr.Zero;
        return new Layout(progman, false, dv, lv2, worker, worker, IntPtr.Zero, "legacy WorkerW");
    }

    /// <summary>True once Explorer has a desktop again (after a restart).</summary>
    public static bool IsReady()
    {
        var pm = FindWindow("Progman", null);
        if (pm == IntPtr.Zero) return false;
        if (FindWindowEx(pm, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return true;
        return (Ex(pm) & WS_EX_NOREDIRECTIONBITMAP) == 0; // legacy layout: DefView lives in a WorkerW
    }

    public static string Describe(Layout l)
    {
        var lines = new List<string> { $"desktop mode={l.Mode} progman={l.Progman} defview={l.DefView} listview={l.ListView} workerw={l.WorkerW}" };
        foreach (var c in DirectChildren(l.Progman))
        {
            GetWindowRect(c, out var r);
            lines.Add($"  progman child (z-order) {c} {Cls(c)} pid={Pid(c)} vis={IsWindowVisible(c)} {r}");
        }
        return string.Join(Environment.NewLine, lines);
    }

    /// <summary>Parents <paramref name="hwnd"/> behind the icons and positions it over <paramref name="screenRect"/> (physical px).</summary>
    public static void Attach(IntPtr hwnd, Layout l, Rectangle screenRect)
    {
        var style = (long)GetWindowLongPtr(hwnd, GWL_STYLE);
        style &= ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
        style |= WS_CHILD;
        SetWindowLongPtr(hwnd, GWL_STYLE, (IntPtr)style);
        if (l.Raised)
        {
            // Microsoft's guidance for children of a WS_EX_NOREDIRECTIONBITMAP parent: layered, constant alpha 255, set BEFORE SetParent.
            var ex = Ex(hwnd) | WS_EX_LAYERED;
            ex &= ~WS_EX_APPWINDOW;
            SetWindowLongPtr(hwnd, GWL_EXSTYLE, (IntPtr)ex);
            SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
        }
        SetParent(hwnd, l.Parent);
        Position(hwnd, l, screenRect);
    }

    /// <summary>Moves an attached wallpaper to <paramref name="screenRect"/> without re-parenting (display changes).</summary>
    public static void Position(IntPtr hwnd, Layout l, Rectangle screenRect)
    {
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

    /// <summary>True when the window under the cursor belongs to the desktop (icons or wallpaper), so mouse input is the wallpaper's.</summary>
    public static bool IsDesktopAt(POINT pt, Layout l)
    {
        var h = WindowFromPoint(pt);
        var cls = Cls(h);
        if (cls is "SysListView32" or "SHELLDLL_DefView" or "WorkerW" or "Progman") return true;
        var root = GetAncestor(h, GA_ROOT);
        return root == l.Progman || (l.WorkerW != IntPtr.Zero && root == l.WorkerW);
    }
}
