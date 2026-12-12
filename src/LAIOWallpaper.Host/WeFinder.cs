using Microsoft.Win32;
using System.Text.RegularExpressions;

namespace LAIOWallpaper.Host;

/// <summary>Finds Wallpaper Engine (Steam app 431960): the folder Steam's uninstall entry names, else wallpaper_engine
/// in each Steam library (steamapps\libraryfolders.vdf, any drive). Only reads the registry and those files.</summary>
internal static class WeFinder
{
    const string AppId = "431960";

    /// <summary>A folder with Wallpaper Engine in it (wallpaper32.exe or its assets), or null.</summary>
    public static string? Find()
    {
        foreach (var dir in Candidates())
        {
            try { if (IsWe(dir)) return Path.GetFullPath(dir); } catch { }
        }
        return null;
    }

    public static bool IsWe(string? dir) =>
        !string.IsNullOrWhiteSpace(dir) && Directory.Exists(dir) && (File.Exists(Path.Combine(dir, "wallpaper32.exe")) || Directory.Exists(Path.Combine(dir, "assets")));

    static IEnumerable<string> Candidates()
    {
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            string? loc = null;
            try
            {
                using var hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
                using var k = hklm.OpenSubKey($@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Steam App {AppId}");
                loc = k?.GetValue("InstallLocation") as string;
            }
            catch { }
            if (!string.IsNullOrWhiteSpace(loc)) yield return loc;
        }
        foreach (var lib in SteamLibraries()) yield return Path.Combine(lib, "steamapps", "common", "wallpaper_engine");
    }

    /// <summary>Steam's library folders: Steam's own, then the ones libraryfolders.vdf lists.</summary>
    static IEnumerable<string> SteamLibraries()
    {
        var steam = new List<string>();
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
            if (k?.GetValue("SteamPath") is string p && p.Length > 0) steam.Add(p.Replace('/', '\\'));
        }
        catch { }
        steam.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam"));
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in steam)
        {
            if (seen.Add(Path.GetFullPath(s))) yield return s;
            string vdf;
            try { vdf = File.ReadAllText(Path.Combine(s, "steamapps", "libraryfolders.vdf")); } catch { continue; }
            // "path"		"D:\\SteamLibrary"
            foreach (Match m in Regex.Matches(vdf, "\"path\"\\s+\"((?:[^\"\\\\]|\\\\.)*)\""))
            {
                var lib = m.Groups[1].Value.Replace("\\\\", "\\");
                if (lib.Length > 0 && seen.Add(Path.GetFullPath(lib))) yield return lib;
            }
        }
    }
}
