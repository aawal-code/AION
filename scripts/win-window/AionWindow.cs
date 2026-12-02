// aion-window: minimal native WebView2 window for the AION app.
// Own process, own window - does not touch the user's browser or its tabs.
// Targets .NET Framework 4.8 (in-box on Windows 10/11), WebView2 Evergreen runtime.
using System;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

namespace AionWindow
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length > 0 && (args[0] == "--version" || args[0] == "-v"))
            {
                Console.WriteLine("aion-window 1.0.0");
                return 0;
            }

            string url = args.Length > 0 ? args[0] : "http://127.0.0.1:5050/";

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            var form = new Form
            {
                Text = "AION",
                Width = 1280,
                Height = 820,
                StartPosition = FormStartPosition.CenterScreen,
            };

            var webView = new WebView2 { Dock = DockStyle.Fill };
            form.Controls.Add(webView);

            form.Load += async (sender, e) =>
            {
                try
                {
                    string userData = System.IO.Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "AION", "webview2");
                    var env = await CoreWebView2Environment.CreateAsync(null, userData);
                    await webView.EnsureCoreWebView2Async(env);
                    webView.CoreWebView2.Navigate(url);
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "AION could not open its window: " + ex.Message,
                        "AION", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Application.Exit();
                }
            };

            Application.Run(form);
            return 0;
        }
    }
}
