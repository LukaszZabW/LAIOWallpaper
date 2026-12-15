namespace LAIOWallpaper.Host;

/// <summary>Sunrise and sunset for a place, for the schedule's "sunrise" and "sunset" times. The sunrise equation
/// (the NOAA simplification): within a minute or two of published tables at moderate latitudes.</summary>
internal static class Sun
{
    const double J2000 = 2451545.0;
    static readonly DateTime J2000Utc = new(2000, 1, 1, 12, 0, 0, DateTimeKind.Utc);
    static double Rad(double deg) => deg * Math.PI / 180;
    static double Deg(double rad) => rad * 180 / Math.PI;

    /// <summary>When the sun rises (<paramref name="rise"/>) or sets on that local day, in local time; null when it
    /// doesn't (polar day or night).</summary>
    public static DateTime? On(DateTime day, bool rise, double lat, double lon)
    {
        // Days since J2000 noon for this date, shifted to the place's solar noon.
        double n = Math.Round((DateTime.SpecifyKind(day.Date, DateTimeKind.Utc).AddHours(12) - J2000Utc).TotalDays);
        double jStar = n - lon / 360;
        double m = (357.5291 + 0.98560028 * jStar) % 360;
        double c = 1.9148 * Math.Sin(Rad(m)) + 0.02 * Math.Sin(Rad(2 * m)) + 0.0003 * Math.Sin(Rad(3 * m));
        double lambda = (m + c + 180 + 102.9372) % 360;
        double transit = J2000 + jStar + 0.0053 * Math.Sin(Rad(m)) - 0.0069 * Math.Sin(Rad(2 * lambda));
        double sinDec = Math.Sin(Rad(lambda)) * Math.Sin(Rad(23.4397));
        double cosDec = Math.Cos(Math.Asin(sinDec));
        // -0.833°: the sun's upper edge at the horizon, with refraction.
        double cosW = (Math.Sin(Rad(-0.833)) - Math.Sin(Rad(lat)) * sinDec) / (Math.Cos(Rad(lat)) * cosDec);
        if (cosW is < -1 or > 1) return null;
        double w = Deg(Math.Acos(cosW));
        double j = rise ? transit - w / 360 : transit + w / 360;
        return J2000Utc.AddDays(j - J2000).ToLocalTime();
    }
}

/// <summary>Where sunrise and sunset are worked out ("location" in the config). Left out = Vienna.</summary>
internal sealed class SunPlace
{
    public double Lat { get; set; }
    public double Lon { get; set; }

    public static readonly SunPlace Vienna = new() { Lat = 48.2082, Lon = 16.3738 };

    /// <summary>False when the numbers can't be a place.</summary>
    public bool Clean() => double.IsFinite(Lat) && double.IsFinite(Lon) && Math.Abs(Lat) <= 90 && Math.Abs(Lon) <= 180;
}
