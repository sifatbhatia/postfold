using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace PostFold_App;

public sealed partial class MainPage : Page
{
    public MainPage()
    {
        InitializeComponent();
        Loaded += (_, _) =>
        {
            Nav.SelectedItem = Nav.MenuItems[0];
            ContentFrame.Navigate(typeof(MailPage));
        };
    }

    private void Nav_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItem is not NavigationViewItem item) return;
        var tag = item.Tag as string;
        if (tag == "mail")
        {
            ContentFrame.Navigate(typeof(MailPage));
        }
        else
        {
            ContentFrame.Navigate(typeof(PlaceholderPage), tag);
        }
    }
}

/// <summary>Temporary stand-in for the sections still being ported.</summary>
public sealed partial class PlaceholderPage : Page
{
    public PlaceholderPage()
    {
        var text = new TextBlock
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            FontSize = 16,
            Opacity = 0.6,
        };
        Content = text;
        _text = text;
    }

    private readonly TextBlock _text;

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        var name = e.Parameter as string ?? "";
        _text.Text = $"{char.ToUpperInvariant(name[0])}{name[1..]} — coming with the Core port";
    }
}
