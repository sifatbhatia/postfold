using System;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using PostFold_App.Models;
using PostFold_App.Services;
using PostFold_App.ViewModels;

namespace PostFold_App;

public sealed partial class MailPage : Page
{
    private const double WideBreakpoint = 900;

    public MailViewModel Vm { get; } = new();

    private bool _sidebarOpen = true;

    public MailPage()
    {
        InitAmbient();
        InitializeComponent();
        SizeChanged += OnSizeChanged;
        Loaded += async (_, _) =>
        {
            AppServices.MailChanged += OnMailChanged;
            await Vm.LoadAsync();
        };
        Unloaded += (_, _) => AppServices.MailChanged -= OnMailChanged;
    }

    private void OnMailChanged(string accountId)
    {
        Vm.RebuildSidebar();
        Vm.RefreshThreads();
    }

    // ----- sidebar collapse, narrow-window behaviour -----

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        var wide = e.NewSize.Width >= WideBreakpoint;
        if (wide != _sidebarOpen) SetSidebar(wide);
    }

    private void SetSidebar(bool open)
    {
        _sidebarOpen = open;
        SidebarColumn.Width = open ? new GridLength(264) : new GridLength(0);
        SidebarPane.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
        ShowSidebarButton.Visibility = open ? Visibility.Collapsed : Visibility.Visible;
    }

    private void OnToggleSidebar(object sender, RoutedEventArgs e) => SetSidebar(!_sidebarOpen);

    // ----- selection -----

    private void OnSidebarItemClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is SidebarRow row) Vm.SelectSidebar(row);
    }

    private void OnThreadSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (e.AddedItems.Count > 0 && e.AddedItems[0] is ThreadEntry entry)
            Vm.Selected = entry;
    }

    // ----- compose -----

    private void OnComposeClick(object sender, RoutedEventArgs e) => Vm.NewMessageCommand.Execute(null);

    protected override void OnKeyDown(KeyRoutedEventArgs e)
    {
        // ctrl+enter sends, but only while composing.
        if (e.Key == Windows.System.VirtualKey.Enter && Vm.Composing &&
            (Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(Windows.System.VirtualKey.Control).HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down)))
        {
            _ = Vm.SendAsync();
            e.Handled = true;
        }
        base.OnKeyDown(e);
    }

    // ----- onboarding -----

    private void OnboardPassword_Changed(object sender, RoutedEventArgs e) =>
        Vm.FormPassword = ((PasswordBox)sender).Password;

    private async void OnConnectClick(object sender, RoutedEventArgs e) => await Vm.AddAccountAsync();

    // ----- html bodies: render at the height of their content -----

    private async void OnHtmlBodyLoaded(object sender, RoutedEventArgs e)
    {
        if (sender is not WebView2 wv) return;
        var id = wv.Tag as string;
        var entry = Vm.Messages.FirstOrDefault(m => m.Id == id);
        if (entry is null || !entry.HasHtml) return; // plaintext messages never spin up a browser
        try
        {
            await wv.EnsureCoreWebView2Async();
            // mail HTML is hostile input: no script, no popups, ever. web messages stay
            // enabled ONLY because document script is fully disabled — hostile content
            // cannot call postMessage; the observer below is injected by the host.
            wv.CoreWebView2.Settings.IsScriptEnabled = false;
            wv.CoreWebView2.Settings.AreDefaultScriptDialogsEnabled = false;
            wv.CoreWebView2.Settings.AreDevToolsEnabled = false;
            wv.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            wv.CoreWebView2.Settings.IsGeneralAutofillEnabled = false;
            wv.CoreWebView2.Settings.IsPasswordAutosaveEnabled = false;
            wv.CoreWebView2.WebMessageReceived += (s, args) =>
            {
                if (double.TryParse(args.TryGetWebMessageAsString(), out var height) && height > 0)
                    wv.Height = Math.Min(height + 8, 8000);
            };
            wv.CoreWebView2.NavigationCompleted += async (s, args) =>
            {
                // host-invoked measurement: ExecuteScriptAsync runs despite IsScriptEnabled=false,
                // keeps reporting as images load and the window resizes, and is injected by us —
                // the mail's own markup never executes
                const string measure = """
                    (function() {
                        const full = () => Math.ceil(Math.max(
                            document.body ? document.body.scrollHeight : 0,
                            document.documentElement.scrollHeight,
                            document.body ? document.body.offsetHeight : 0));
                        const report = () => window.chrome.webview.postMessage(String(full()));
                        // observe the body — it grows with content; documentElement often does not
                        if (document.body) new ResizeObserver(report).observe(document.body);
                        report();
                        // images/fonts load after navigation — re-measure on a decaying schedule
                        [150, 500, 1200, 2500, 5000].forEach(ms => setTimeout(report, ms));
                    })()
                    """;
                try { await wv.CoreWebView2.ExecuteScriptAsync(measure); } catch { }
            };
            wv.CoreWebView2.NavigationStarting += (s, args) =>
            {
                // links never navigate the reading surface — they open in the real browser.
                // the initial NavigateToString content is not an http(s) uri so it passes through.
                if (args.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                    _ = Windows.System.Launcher.LaunchUriAsync(new Uri(args.Uri));
                }
                else if (args.Uri.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase))
                {
                    args.Cancel = true;
                    _ = Windows.System.Launcher.LaunchUriAsync(new Uri(args.Uri));
                }
            };
            wv.CoreWebView2.NavigateToString(BuildHtmlDocument(entry.HtmlBody));
        }
        catch
        {
            // WebView2 init is best-effort during fast scrolling; a reload re-renders.
        }
    }

    // ---------- ambient idle screen ----------

    private DateTimeOffset _lastInput = DateTimeOffset.Now;
    private DispatcherTimer? _ambientTimer;
    private string _weather = "";
    private DateTimeOffset _weatherFetched = DateTimeOffset.MinValue;

    private void InitAmbient()
    {
        AddHandler(PointerPressedEvent, new PointerEventHandler((s, e) => DismissAmbient()), true);
        AddHandler(PointerMovedEvent, new PointerEventHandler((s, e) => NoteInput()), true);
        AddHandler(KeyDownEvent, new KeyEventHandler((s, e) =>
        {
            if (AmbientOverlay.Visibility == Visibility.Visible) e.Handled = true;
            DismissAmbient();
        }), true);
        _ambientTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(15) };
        _ambientTimer.Tick += (s, e) => TickAmbient();
        _ambientTimer.Start();
    }

    private void NoteInput()
    {
        if (AmbientOverlay.Visibility == Visibility.Visible) DismissAmbient();
        else _lastInput = DateTimeOffset.Now;
    }

    private void DismissAmbient()
    {
        _lastInput = DateTimeOffset.Now;
        AmbientOverlay.Visibility = Visibility.Collapsed;
    }

    private void TickAmbient()
    {
        var idle = DateTimeOffset.Now - _lastInput;
        if (idle < TimeSpan.FromMinutes(5))
        {
            if (AmbientOverlay.Visibility == Visibility.Visible) AmbientOverlay.Visibility = Visibility.Collapsed;
            return;
        }
        if (_weatherFetched < DateTimeOffset.Now - TimeSpan.FromMinutes(30))
            _ = RefreshWeatherAsync();

        var now = DateTime.Now;
        var time = now.ToString("h:mm tt").ToLowerInvariant();
        AmbientLine1.Text = string.IsNullOrEmpty(_weather) ? time : $"{_weather}  {time}";
        AmbientLine2.Text = now.ToString("dddd, MMMM d").ToLowerInvariant();
        if (AmbientOverlay.Visibility != Visibility.Visible) AmbientOverlay.Visibility = Visibility.Visible;
    }

    private async Task RefreshWeatherAsync()
    {
        _weatherFetched = DateTimeOffset.Now;
        try
        {
            using var http = new System.Net.Http.HttpClient();
            http.Timeout = TimeSpan.FromSeconds(6);
            var locRaw = await http.GetStringAsync("https://ipapi.co/json/");
            using var loc = System.Text.Json.JsonDocument.Parse(locRaw);
            var lat = loc.RootElement.GetProperty("latitude").GetDouble();
            var lon = loc.RootElement.GetProperty("longitude").GetDouble();
            var wxRaw = await http.GetStringAsync(
                $"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code&temperature_unit=fahrenheit");
            using var wx = System.Text.Json.JsonDocument.Parse(wxRaw);
            var cur = wx.RootElement.GetProperty("current");
            var temp = (int)Math.Round(cur.GetProperty("temperature_2m").GetDouble());
            var word = cur.GetProperty("weather_code").GetInt32() switch
            {
                0 => "clear",
                1 or 2 => "partly cloudy",
                3 => "overcast",
                45 or 48 => "fog",
                >= 51 and <= 67 => "rain",
                >= 71 and <= 77 => "snow",
                >= 80 and <= 82 => "showers",
                >= 95 => "thunder",
                _ => "",
            };
            _weather = string.IsNullOrEmpty(word) ? $"{temp}°" : $"{temp}° {word}";
        }
        catch { /* weather is decorative — no line if offline */ }
    }

    /// <summary>The centered reading grid must fill the pane up to its MaxWidth — left to
    /// XAML's measure it shrinks to the email's own width (newsletters are fixed narrow
    /// tables), which made the reading column look tiny inside a wide pane.</summary>
    private void OnReadingSizeChanged(object sender, SizeChangedEventArgs e)
    {
        var available = e.NewSize.Width - 48; // horizontal padding
        if (available <= 0) return;
        ReadingContent.Width = Math.Min(880, available);
    }

    /// <summary>Adaptive sheet: sender-designed mail (explicit backgrounds) keeps a light
    /// sheet like every mail client; simple personal mail renders native-dark so a thread
    /// of actual correspondence reads as part of the app instead of a stack of white boxes.
    /// Mirrors Apple Mail's dark-mode treatment.</summary>
    private static string BuildHtmlDocument(string body)
    {
        // always a light sheet: senders constantly set explicit dark text colors with no
        // background, which is invisible on a dark sheet. generous padding so it reads
        // like paper, not glare — the card separation comes from the xaml template.
        var sheet = "#FFFFFF";
        var ink = "#1F1F1F";
        var link = "#2563EB";
        var quoteInk = "#6E6C65";
        var quoteRule = "#D8D4CC";
        return $$"""
        <!DOCTYPE html>
        <html><head><meta charset="utf-8">
        <style>
          html, body { margin: 0; padding: 0; background: {{sheet}}; }
          body { padding: 20px 32px 28px; box-sizing: border-box; }
          body { color: {{ink}}; font-family: 'Segoe UI Variable Text', 'Segoe UI', sans-serif; font-size: 15px; line-height: 1.55; }
          img { max-width: 100%; height: auto; }
          a { color: {{link}}; }
          pre { white-space: pre-wrap; font-family: inherit; }
          blockquote { margin: 0 0 0 12px; padding-left: 12px; border-left: 1px solid {{quoteRule}}; color: {{quoteInk}}; }
          /* the webview is sized to exact content height — it never scrolls itself */
          ::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
          html { scrollbar-width: none !important; }
        </style>
        </head><body>{{body}}</body></html>
        """;
    }
}
