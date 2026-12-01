using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using PostFold_App.Services;
using PostFold_App.ViewModels;

namespace PostFold_App;

public sealed partial class MailPage : Page
{
    public MailViewModel Vm { get; } = new();


    public MailPage()
    {
        InitializeComponent();
        Loaded += async (_, _) =>
        {
            AppServices.MailChanged += OnMailChanged;
            await Vm.LoadAsync();
        };
        Unloaded += (_, _) => AppServices.MailChanged -= OnMailChanged;
    }

    private void OnMailChanged(string accountId) => Vm.RefreshThreads();

    private void PasswordBox_PasswordChanged(object sender, RoutedEventArgs e) =>
        Vm.FormPassword = ((PasswordBox)sender).Password;

    private async void AddAccount_Click(object sender, RoutedEventArgs e) => await Vm.AddAccountAsync();

    private async void Sync_Click(object sender, RoutedEventArgs e) => await Vm.SyncNowAsync();

    private void ThreadList_SelectionChanged(object sender, SelectionChangedEventArgs e) =>
        Vm.Selected = e.AddedItems.Count > 0 ? e.AddedItems[0] as PostFold.Core.Mail.ThreadRow : null;

    private async void Body_Loaded(object sender, RoutedEventArgs e)
    {
        if (sender is not WebView2 wv) return;
        var id = wv.Tag as string;
        var msg = Vm.Messages.FirstOrDefault(m => m.Id == id);
        if (msg is null) return;
        try
        {
            await wv.EnsureCoreWebView2Async();
            var body = msg.HtmlBody is { Length: > 0 } ? msg.HtmlBody : $"<pre style=\"white-space:pre-wrap;font-family:inherit\">{System.Net.WebUtility.HtmlEncode(msg.TextBody ?? "")}</pre>";
            var theme = ActualTheme == ElementTheme.Dark
                ? "<style>body{color:#eee;background:transparent}pre{color:#eee}</style>"
                : "<style>body{color:#1a1a1a}</style>";
            var html = $"<!DOCTYPE html><html><head><meta charset=\"utf-8\">{theme}<style>body{{font-family:'Segoe UI',sans-serif;font-size:14px;margin:0}}img{{max-width:100%}}</style></head><body>{body}</body></html>";
            wv.NavigateToString(html);
        }
        catch
        {
            // WebView2 init is best-effort during fast scrolling; the body re-renders on reload.
        }
    }
}
