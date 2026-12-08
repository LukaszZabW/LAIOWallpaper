using System.Globalization;
using System.Runtime.InteropServices;
using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>
/// Forwards the mouse to the wallpaper page while the cursor is over the desktop.
/// The wallpaper sits behind Explorer's icon list, so it never gets mouse messages of its own: the host listens to
/// Raw Input (RIDEV_INPUTSINK) and injects the events with the DevTools protocol (Input.dispatchMouseEvent).
/// Why not PostMessage to Chromium's input window: Chromium then asks Windows to track the mouse, and because the real
/// cursor is over Explorer's window, Windows reports a mouse-leave at once, so :hover never sticks (measured: a
/// hover-reveal card stayed hidden). A posted WM_MOUSEWHEEL never reaches the page at all (spike 1).
/// DevTools-injected events are trusted, keep hover until the next event, and count as user activation.
/// A left press on a desktop icon belongs to Explorer: it and everything up to the release are not forwarded,
/// so clicking, double-clicking and dragging icons work as usual. Right clicks always stay with Explorer.
/// </summary>
internal sealed class InputForwarder
{
    readonly Func<IReadOnlyList<WallpaperWindow>> walls;
    readonly Func<Desktop.Layout?> layout;
    readonly IconHitTester icons;
    readonly System.Windows.Forms.Timer flush = new() { Interval = 16 };
    readonly int doubleClickMs = SystemInformation.DoubleClickTime;
    readonly Size doubleClickSize = SystemInformation.DoubleClickSize;
    bool registered, pendingMove, iconPress;
    WallpaperWindow? pressTarget, hoverTarget;
    long lastMove, lastPressTime;
    POINT lastPressPt;
    int clickCount;
    public long Moves, Clicks, IconClicks, Wheels;

    public InputForwarder(Func<IReadOnlyList<WallpaperWindow>> walls, Func<Desktop.Layout?> layout, IconHitTester icons)
    {
        this.walls = walls; this.layout = layout; this.icons = icons;
        flush.Tick += (_, _) => { if (pendingMove) { pendingMove = false; Process(0, 0); } };
    }

    /// <summary>Registers for raw mouse input only while some wallpaper actually wants it (not paused, input on).</summary>
    public void SetActive(IntPtr sinkHwnd, bool active)
    {
        if (active == registered) return;
        var dev = new[] { new RAWINPUTDEVICE { UsagePage = 0x01, Usage = 0x02, Flags = active ? RIDEV_INPUTSINK : RIDEV_REMOVE, Target = active ? sinkHwnd : IntPtr.Zero } };
        var ok = RegisterRawInputDevices(dev, 1, (uint)Marshal.SizeOf<RAWINPUTDEVICE>());
        registered = active && ok;
        if (registered) flush.Start(); else { flush.Stop(); pendingMove = false; iconPress = false; pressTarget = null; hoverTarget = null; }
        Log.Write($"input: raw mouse input {(active ? "on" : "off")} (ok={ok})");
    }

    public unsafe void OnRawInput(IntPtr hRaw)
    {
        if (!registered) return;
        uint size = 0; int hdr = IntPtr.Size == 8 ? 24 : 16;
        GetRawInputData(hRaw, RID_INPUT, IntPtr.Zero, ref size, (uint)hdr);
        if (size == 0 || size > 256) return;
        byte* buf = stackalloc byte[(int)size];
        if (GetRawInputData(hRaw, RID_INPUT, (IntPtr)buf, ref size, (uint)hdr) != size) return;
        if (*(uint*)buf != RIM_TYPEMOUSE) return;
        ushort flags = *(ushort*)(buf + hdr + 4);
        short wheel = *(short*)(buf + hdr + 6);
        if ((flags & (RI_MOUSE_LEFT_DOWN | RI_MOUSE_LEFT_UP | RI_MOUSE_WHEEL)) == 0)
        {
            // Plain move (or a button we don't forward). Coalesce to one forwarded move per 16 ms.
            if (iconPress) return;
            var now = Environment.TickCount64;
            if (now - lastMove < 16) { pendingMove = true; return; }
            lastMove = now;
            flags = 0;
        }
        Process(flags, wheel);
    }

    void Process(ushort flags, short wheel)
    {
        var l = layout();
        if (l == null) return;
        GetCursorPos(out var pt);
        bool desktop = Desktop.IsDesktopAt(pt, l);
        var w = walls().FirstOrDefault(x => x.ForwardsInput && !x.Paused && x.Display.Bounds.Contains(pt.X, pt.Y));

        // Cursor left the desktop (onto a window) or onto another monitor: move the old page's pointer off-page,
        // so its hover states clear the way they would in a browser.
        var hover = desktop ? w : null;
        if (hoverTarget != null && hoverTarget != hover && pressTarget == null) Send(hoverTarget, "mouseMoved", null, "none", 0, 0);
        hoverTarget = hover;

        if ((flags & RI_MOUSE_LEFT_DOWN) != 0)
        {
            if (!desktop || w == null) return;
            if (icons.IconAt(pt) >= 0) { iconPress = true; IconClicks++; return; } // Explorer's click
            var now = Environment.TickCount64;
            bool sameSpot = Math.Abs(pt.X - lastPressPt.X) <= doubleClickSize.Width / 2 && Math.Abs(pt.Y - lastPressPt.Y) <= doubleClickSize.Height / 2;
            clickCount = now - lastPressTime <= doubleClickMs && sameSpot ? clickCount + 1 : 1;
            lastPressTime = now; lastPressPt = pt;
            pressTarget = w;
            Send(w, "mousePressed", pt, "left", 1, clickCount);
            Clicks++;
        }
        if ((flags & RI_MOUSE_LEFT_UP) != 0)
        {
            if (iconPress) { iconPress = false; return; }
            // Deliver the release to the page that got the press, wherever the cursor is now.
            if (pressTarget != null) { Send(pressTarget, "mouseReleased", pt, "left", 0, clickCount); pressTarget = null; }
            return;
        }
        if ((flags & RI_MOUSE_WHEEL) != 0)
        {
            if (desktop && w != null) Send(w, "mouseWheel", pt, "none", 0, 0, -wheel);
            Wheels++;
            return;
        }
        if (flags == 0 && !iconPress)
        {
            var to = pressTarget ?? (desktop ? w : null);
            if (to != null) { Send(to, "mouseMoved", pt, pressTarget != null ? "left" : "none", pressTarget != null ? 1 : 0, 0); Moves++; }
        }
    }

    /// <param name="screen">Cursor in screen pixels, or null for "off the page" (clears hover).</param>
    static void Send(WallpaperWindow w, string type, POINT? screen, string button, int buttons, int clickCount, int deltaY = 0)
    {
        if (!w.IsAlive()) return; // Explorer took the window down; the watchdog is rebuilding
        var core = w.View.CoreWebView2;
        if (core == null) return;
        double x = -1, y = -1;
        if (screen is { } s)
        {
            var cp = s;
            ScreenToClient(w.View.Handle, ref cp);
            double scale = w.View.DeviceDpi / 96.0; // DevTools coordinates are CSS pixels
            x = cp.X / scale; y = cp.Y / scale;
        }
        var json = string.Create(CultureInfo.InvariantCulture,
            $"{{\"type\":\"{type}\",\"x\":{x:0.##},\"y\":{y:0.##},\"button\":\"{button}\",\"buttons\":{buttons},\"clickCount\":{clickCount},\"deltaX\":0,\"deltaY\":{deltaY}}}");
        _ = core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", json);
    }
}
