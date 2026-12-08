using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LAIOWallpaper.Host;

/// <summary>
/// The Wallpapers menu: an ordinary window (not on the desktop) showing web/menu/index.html. The page talks to the
/// host with JSON messages {id, cmd, args}; the reply is {id, ok, result | error}. The host can also push
/// {event, data}. Only this window's own page is listened to, so a wallpaper page can never change wallpapers.
/// </summary>
internal sealed class MenuWindow : Form
{
    const string Origin = "https://" + WallpaperWindow.AppHost;
    // Previews come from their own host name, not mapped to a folder: on a mapped host WebView2 answers from the
    // folder and the request never reaches WebResourceRequested.
    const string PreviewPrefix = "https://preview.laiowallpaper.example/";
    readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(255, 15, 18, 23) };
    readonly Func<string, JsonElement, Task<object?>> handle;
    readonly Library library;
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public MenuWindow(Func<string, JsonElement, Task<object?>> handle, Library library, Icon icon)
    {
        this.handle = handle; this.library = library;
        Text = "LAIOWallpaper";
        Icon = icon;
        BackColor = Color.FromArgb(15, 18, 23);
        StartPosition = FormStartPosition.CenterScreen;
        var wa = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1600, 1000);
        Size = new Size(Math.Min(LogicalToDeviceUnits(1320), wa.Width - 80), Math.Min(LogicalToDeviceUnits(880), wa.Height - 80));
        MinimumSize = new Size(LogicalToDeviceUnits(760), LogicalToDeviceUnits(520));
        Controls.Add(view);
    }

    public async Task InitAsync(CoreWebView2Environment env)
    {
        await view.EnsureCoreWebView2Async(env);
        var core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = Program.DevTools;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = Program.DevTools;
        core.SetVirtualHostNameToFolderMapping(WallpaperWindow.AppHost, Path.Combine(AppContext.BaseDirectory, "web"), CoreWebView2HostResourceAccessKind.DenyCors);
        core.AddWebResourceRequestedFilter(PreviewPrefix + "*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, a) => { try { ServePreview(core, a); } catch (Exception ex) { Log.Write($"menu: preview {a.Request.Uri}: {ex}"); } };
        // Links never leave the menu.
        core.NewWindowRequested += (_, a) => a.Handled = true;
        core.NavigationStarting += (_, a) => { if (!a.Uri.StartsWith(Origin + "/menu/", StringComparison.Ordinal)) a.Cancel = true; };
        core.WebMessageReceived += async (_, a) => await OnMessage(a);
        core.Navigate(Origin + "/menu/index.html");
    }

    /// <summary>Sends an event to the page (e.g. "library" after a download, "state" after a change elsewhere).</summary>
    public void Push(string name, object? data)
    {
        if (IsDisposed || view.CoreWebView2 == null) return;
        try { view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event = name, data }, Json)); } catch { }
    }

    async Task OnMessage(CoreWebView2WebMessageReceivedEventArgs a)
    {
        if (!a.Source.StartsWith(Origin + "/menu/", StringComparison.Ordinal)) return;
        JsonElement id = default;
        string reply;
        try
        {
            using var doc = JsonDocument.Parse(a.WebMessageAsJson);
            var m = doc.RootElement;
            id = m.GetProperty("id").Clone();
            var cmd = m.GetProperty("cmd").GetString() ?? "";
            var args = m.TryGetProperty("args", out var x) ? x.Clone() : default;
            var result = await handle(cmd, args);
            reply = JsonSerializer.Serialize(new { id, ok = true, result }, Json);
        }
        catch (Exception ex)
        {
            Log.Write($"menu: {ex.Message}");
            reply = JsonSerializer.Serialize(new { id, ok = false, error = ex.Message }, Json);
        }
        if (!IsDisposed && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(reply);
    }

    /// <summary>preview host /{key}: the item's preview image. Keys only, so the page can't read arbitrary files.</summary>
    void ServePreview(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs a)
    {
        var key = Uri.UnescapeDataString(a.Request.Uri[PreviewPrefix.Length..].Split('?')[0]);
        var file = library.Find(key)?.PreviewFile;
        if (file == null || !File.Exists(file)) { a.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", ""); return; }
        var type = Path.GetExtension(file).ToLowerInvariant() switch { ".gif" => "image/gif", ".png" => "image/png", ".webp" => "image/webp", _ => "image/jpeg" };
        try
        {
            var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            a.Response = core.Environment.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {type}\r\nCache-Control: max-age=3600");
        }
        catch (Exception ex) { Log.Write($"menu: preview {key}: {ex.Message}"); a.Response = core.Environment.CreateWebResourceResponse(null, 404, "Not Found", ""); }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        view.Dispose();
        base.OnFormClosed(e);
    }
}
