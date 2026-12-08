using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Wv2Host;

// Minimal WebView2 host for spike 2: opens a URL, exits when the page title starts with "DONE".
// args: url width height [extra browser args]
static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var url = args.Length > 0 ? args[0] : "http://127.0.0.1:8787/";
        int w = args.Length > 1 ? int.Parse(args[1]) : 1280, h = args.Length > 2 ? int.Parse(args[2]) : 720;
        var extra = args.Length > 3 ? args[3] : "";
        var form = new Form { Text = "spike2-wv2", StartPosition = FormStartPosition.Manual, Location = new System.Drawing.Point(0, 0), FormBorderStyle = FormBorderStyle.None };
        form.ClientSize = new System.Drawing.Size(w, h);
        var wv = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = System.Drawing.Color.Black };
        form.Controls.Add(wv);
        form.Load += async (_, _) =>
        {
            var udf = Path.Combine(AppContext.BaseDirectory, "udf");
            var env = await CoreWebView2Environment.CreateAsync(null, udf, new CoreWebView2EnvironmentOptions(extra));
            await wv.EnsureCoreWebView2Async(env);
            wv.CoreWebView2.DocumentTitleChanged += (_, _) =>
            {
                if (wv.CoreWebView2.DocumentTitle.StartsWith("DONE")) form.Close();
            };
            Console.WriteLine($"browserPid={wv.CoreWebView2.BrowserProcessId}");
            wv.CoreWebView2.Navigate(url);
        };
        Application.Run(form);
    }
}
