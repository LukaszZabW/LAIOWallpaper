using System.Text.Json;

namespace LAIOWallpaper.Host;

/// <summary>One wallpaper in the library (a folder with a Wallpaper Engine project.json).</summary>
/// <param name="Key">Stable id: "{root index}:{folder name}". The menu refers to items only by key, never by path.</param>
/// <param name="Type">"scene", "video", "web", "preset" or whatever else the project says.</param>
/// <param name="Apply">What a monitor entry needs to show it: type, path and (for presets) properties. Null when unsupported.</param>
internal sealed record LibraryItem(
    string Key, string Folder, string Title, string Type, string Source, string? PreviewFile, long AddedMs,
    string[] Tags, string? Note, (string Type, string Path, JsonElement? Properties)? Apply)
{
    public bool Supported => Apply != null;
    /// <summary>A preset's saved property values (project.json "preset").</summary>
    public JsonElement? PresetJson { get; init; }
}

/// <summary>
/// The wallpapers Wallpaper Engine has on disk: Workshop downloads and the projects folders. Scanned at start and
/// rescanned (debounced) whenever something changes in those folders, so a Workshop download shows up by itself.
/// </summary>
internal sealed class Library : IDisposable
{
    static readonly string[] VideoExt = { ".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v" };
    static readonly JsonDocumentOptions JsonOpts = new() { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip };

    volatile List<string> roots;
    readonly List<FileSystemWatcher> watchers = new();
    readonly object scanGate = new(); // a rescan and a change of folders never overlap
    readonly System.Threading.Timer debounce;
    volatile IReadOnlyList<LibraryItem> items = Array.Empty<LibraryItem>();

    /// <summary>Raised (on a worker thread) after a rescan that changed the list.</summary>
    public event Action? Changed;
    public IReadOnlyList<LibraryItem> Items => items;
    /// <summary>Set once the first scan has finished (until then the list is empty).</summary>
    public bool Scanned => scanned;
    volatile bool scanned;
    public IReadOnlyList<string> Roots => roots;

    public Library(IEnumerable<string> roots)
    {
        this.roots = Clean(roots);
        debounce = new System.Threading.Timer(_ => Rescan(), null, Timeout.Infinite, Timeout.Infinite);
    }

    /// <summary>Workshop content of Wallpaper Engine (app 431960), then its own and its sample projects.</summary>
    public static List<string> DefaultRoots(string weDir) => new()
    {
        Path.GetFullPath(Path.Combine(weDir, "..", "..", "workshop", "content", "431960")),
        Path.Combine(weDir, "projects", "myprojects"),
        Path.Combine(weDir, "projects", "defaultprojects"),
    };

    static List<string> Clean(IEnumerable<string> roots) => roots.Select(r => Path.GetFullPath(r)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    /// <summary>The menu changed the folders: stop watching the old ones, rescan, watch the new ones. Keys change with
    /// the folders' order, so the menu gets the new list (Changed).</summary>
    public void SetRoots(IEnumerable<string> next)
    {
        lock (scanGate)
        {
            foreach (var w in watchers) w.Dispose();
            watchers.Clear();
            roots = Clean(next);
            Log.Write($"library: folders now {string.Join(" | ", roots)}");
        }
        Start();
    }

    /// <summary>How many wallpapers the folder at this index holds (presets included).</summary>
    public int CountIn(int rootIndex) => items.Count(i => i.Key.StartsWith(rootIndex + ":", StringComparison.Ordinal));

    public void Start()
    {
        bool first = !scanned;
        Rescan();
        scanned = true;
        if (first && items.Count == 0) Changed?.Invoke(); // an empty library: the menu still hears the scan is done
        lock (scanGate)
        foreach (var r in roots.Where(Directory.Exists))
        {
            try
            {
                var w = new FileSystemWatcher(r)
                {
                    IncludeSubdirectories = true,
                    NotifyFilter = NotifyFilters.DirectoryName | NotifyFilters.FileName | NotifyFilters.LastWrite,
                };
                FileSystemEventHandler poke = (_, _) => debounce.Change(1500, Timeout.Infinite);
                w.Created += poke; w.Deleted += poke; w.Changed += poke;
                w.Renamed += (_, _) => debounce.Change(1500, Timeout.Infinite);
                w.Error += (_, e) => { Log.Write($"library: watcher error on {r}: {e.GetException().Message}"); debounce.Change(1500, Timeout.Infinite); };
                w.EnableRaisingEvents = true;
                watchers.Add(w);
            }
            catch (Exception ex) { Log.Write($"library: cannot watch {r}: {ex.Message}"); }
        }
    }

    public LibraryItem? Find(string key) => items.FirstOrDefault(i => i.Key == key);

    /// <summary>The item a configured path belongs to (a project folder, its project.json or its content file).
    /// With <paramref name="properties"/>, a preset of that item carrying exactly those values wins.</summary>
    public LibraryItem? FindByPath(string? path, JsonElement? properties = null)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        string full;
        try { full = Path.GetFullPath(path); } catch { return null; }
        var folder = Directory.Exists(full) ? full : Path.GetDirectoryName(full) ?? full;
        bool Here(string? p) => p != null && string.Equals(Directory.Exists(p) ? p : Path.GetDirectoryName(p), folder, StringComparison.OrdinalIgnoreCase);
        if (properties is { } props)
        {
            var node = System.Text.Json.Nodes.JsonNode.Parse(props.GetRawText());
            var preset = items.FirstOrDefault(i => i.Type == "preset" && i.Apply is { Properties: { } pp } a && Here(a.Path)
                && System.Text.Json.Nodes.JsonNode.DeepEquals(System.Text.Json.Nodes.JsonNode.Parse(pp.GetRawText()), node));
            if (preset != null) return preset;
        }
        return items.FirstOrDefault(i => i.Type != "preset" && string.Equals(i.Folder, folder, StringComparison.OrdinalIgnoreCase));
    }

    void Rescan()
    {
        lock (scanGate)
        try
        {
            var t0 = Environment.TickCount64;
            var list = new List<LibraryItem>();
            for (int r = 0; r < roots.Count; r++)
            {
                if (!Directory.Exists(roots[r])) continue;
                var source = SourceName(roots[r]);
                foreach (var dir in Directory.EnumerateDirectories(roots[r]))
                {
                    var item = Read(r, source, dir);
                    if (item != null) list.Add(item);
                }
            }
            ResolvePresets(list);
            list.Sort((a, b) => b.AddedMs.CompareTo(a.AddedMs));
            bool changed = list.Count != items.Count || list.Zip(items).Any(p => p.First != p.Second && !SameItem(p.First, p.Second));
            items = list;
            if (changed)
            {
                Log.Write($"library: {list.Count} wallpapers ({list.Count(i => i.Supported)} usable) in {roots.Count(Directory.Exists)} folder(s), scanned in {Environment.TickCount64 - t0} ms");
                Changed?.Invoke();
            }
        }
        catch (Exception ex) { Log.Write($"library: scan failed: {ex.Message}"); }
    }

    static bool SameItem(LibraryItem a, LibraryItem b) =>
        a.Key == b.Key && a.Title == b.Title && a.Type == b.Type && a.PreviewFile == b.PreviewFile && a.Supported == b.Supported;

    public static string SourceName(string root)
    {
        var r = root.Replace('/', '\\').ToLowerInvariant();
        if (r.Contains(@"\workshop\")) return "Workshop";
        if (r.EndsWith(@"\myprojects")) return "My projects";
        if (r.EndsWith(@"\defaultprojects")) return "Wallpaper Engine";
        return Path.GetFileName(root);
    }

    /// <summary>Reads one project folder. A folder without project.json (or still downloading) is skipped.</summary>
    static LibraryItem? Read(int rootIndex, string source, string dir)
    {
        var pj = Path.Combine(dir, "project.json");
        if (!File.Exists(pj)) return null;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(pj), JsonOpts);
            var root = doc.RootElement;
            string Str(string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            var key = $"{rootIndex}:{Path.GetFileName(dir)}";
            var title = Str("title").Trim();
            if (title.Length == 0) title = Path.GetFileName(dir);
            var file = Str("file");
            var type = Str("type").ToLowerInvariant();
            bool isPreset = root.TryGetProperty("preset", out var preset) && preset.ValueKind == JsonValueKind.Object && Str("dependency").Length > 0;
            if (type.Length == 0)
            {
                var ext = Path.GetExtension(file).ToLowerInvariant();
                type = isPreset ? "preset" : ext == ".json" ? "scene" : VideoExt.Contains(ext) ? "video" : ext is ".html" or ".htm" ? "web" : "unknown";
            }
            var preview = Str("preview");
            var previewFile = preview.Length > 0 && File.Exists(Path.Combine(dir, preview)) ? Path.Combine(dir, preview) : null;
            var tags = root.TryGetProperty("tags", out var t) && t.ValueKind == JsonValueKind.Array
                ? t.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToArray() : Array.Empty<string>();
            long added = new DateTimeOffset(Directory.GetCreationTimeUtc(dir)).ToUnixTimeMilliseconds();

            (string, string, JsonElement?)? apply = null;
            string? note = null;
            switch (type)
            {
                case "scene":
                    if (File.Exists(Path.Combine(dir, "scene.pkg")) || (file.Length > 0 && File.Exists(Path.Combine(dir, file)))) apply = ("scene", dir, null);
                    else note = "Scene file missing (still downloading?)";
                    break;
                case "video":
                    if (file.Length > 0 && File.Exists(Path.Combine(dir, file))) apply = ("video", dir, null);
                    else note = "Video file missing (still downloading?)";
                    break;
                case "preset":
                    note = "dependency:" + Str("dependency"); // resolved after the scan
                    return new LibraryItem(key, dir, title, type, source, previewFile, added, tags, note, null) { PresetJson = preset.Clone() };
                case "web": note = "Web wallpapers aren't supported yet"; break;
                default: note = $"\"{type}\" wallpapers aren't supported"; break;
            }
            return new LibraryItem(key, dir, title, type, source, previewFile, added, tags, note, apply);
        }
        catch (Exception ex)
        {
            return new LibraryItem($"{rootIndex}:{Path.GetFileName(dir)}", dir, Path.GetFileName(dir), "unknown", source, null, 0,
                Array.Empty<string>(), $"Unreadable project.json: {ex.Message}", null);
        }
    }

    /// <summary>A preset is another wallpaper (its "dependency", a Workshop id) with saved property values.</summary>
    static void ResolvePresets(List<LibraryItem> list)
    {
        for (int i = 0; i < list.Count; i++)
        {
            var p = list[i];
            if (p.Type != "preset" || p.Note?.StartsWith("dependency:") != true) continue;
            var dep = p.Note["dependency:".Length..];
            var target = list.FirstOrDefault(x => x.Type != "preset" && Path.GetFileName(x.Folder) == dep);
            list[i] = target is { Apply: { } a }
                ? p with { Note = $"Preset of \"{target.Title}\"", Apply = (a.Type, a.Path, p.PresetJson) }
                : p with { Note = $"Preset of Workshop item {dep}, which isn't downloaded" };
        }
    }

    public void Dispose()
    {
        foreach (var w in watchers) w.Dispose();
        debounce.Dispose();
    }
}
