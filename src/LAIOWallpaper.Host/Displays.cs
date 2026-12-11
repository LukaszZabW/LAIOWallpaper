using static LAIOWallpaper.Host.Native;

namespace LAIOWallpaper.Host;

/// <summary>A connected monitor. Bounds are physical pixels in virtual-screen coordinates (the host is per-monitor DPI aware).</summary>
internal sealed record Display(string DeviceName, string Model, string DevicePath, Rectangle Bounds, bool Primary)
{
    public override string ToString() => $"{DeviceName} {Model} {Bounds.X},{Bounds.Y} {Bounds.Width}x{Bounds.Height}{(Primary ? " primary" : "")}";
}

internal static class Displays
{
    public static List<Display> Enumerate()
    {
        var list = new List<Display>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMon, IntPtr _, ref RECT _, IntPtr _) =>
        {
            var mi = new MONITORINFOEX { cbSize = System.Runtime.InteropServices.Marshal.SizeOf<MONITORINFOEX>() };
            if (!GetMonitorInfo(hMon, ref mi)) return true;
            var dd = new DISPLAY_DEVICE { cb = System.Runtime.InteropServices.Marshal.SizeOf<DISPLAY_DEVICE>() };
            string path = "", model = "";
            if (EnumDisplayDevices(mi.szDevice, 0, ref dd, EDD_GET_DEVICE_INTERFACE_NAME))
            {
                // e.g. \\?\DISPLAY#XMI27B2#5&59e2ee7&0&UID41219#{e6f07b5f-...}
                path = dd.DeviceID;
                var parts = path.Split('#');
                if (parts.Length > 1) model = parts[1];
            }
            list.Add(new Display(mi.szDevice, model, path, mi.rcMonitor.ToRectangle(), (mi.dwFlags & MONITORINFOF_PRIMARY) != 0));
            return true;
        }, IntPtr.Zero);
        return list;
    }

    /// <summary>Pairs each configured monitor with the display it matches. A display is used at most once.</summary>
    public static List<(MonitorConfig Config, Display Display)> Assign(IEnumerable<MonitorConfig> configs, List<Display> displays, bool log = true)
    {
        var result = new List<(MonitorConfig, Display)>();
        var used = new HashSet<string>();
        foreach (var c in configs)
        {
            var key = c.Match.Trim();
            var d = displays.FirstOrDefault(x => !used.Contains(x.DeviceName) && Matches(key, x));
            if (d == null) { if (log) Log.Write($"config: no connected monitor matches '{key}'; skipped"); continue; }
            used.Add(d.DeviceName);
            result.Add((c, d));
        }
        return result;
    }

    /// <summary>Whether a "match" value (model id, "primary" or DISPLAYn) names this display.</summary>
    public static bool Matches(string key, Display d)
    {
        if (key.Equals("primary", StringComparison.OrdinalIgnoreCase)) return d.Primary;
        if (key.Equals(d.Model, StringComparison.OrdinalIgnoreCase)) return true;
        var dev = d.DeviceName.TrimStart('\\', '.');
        return key.TrimStart('\\', '.').Equals(dev, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>The "match" value the menu writes for a display: its model id when no other connected display has the
    /// same one, else its DISPLAYn name.</summary>
    public static string MatchFor(Display d, List<Display> displays) =>
        d.Model.Length > 0 && displays.Count(x => x.Model == d.Model) == 1 ? d.Model : d.DeviceName.TrimStart('\\', '.');
}
