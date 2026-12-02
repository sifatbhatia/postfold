using Microsoft.UI.Xaml;

// To learn more about WinUI, the WinUI project structure,
// and more about our project templates, see: http://aka.ms/winui-project-info.

namespace PostFold_App;

/// <summary>
/// The application window. This hosts a Frame that displays pages. Add your
/// UI and logic to MainPage.xaml / MainPage.xaml.cs instead of here so you
/// can use Page features such as navigation events and the Loaded lifecycle.
/// </summary>
public sealed partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        AppWindow.SetIcon("Assets/AppIcon.ico");

        // edge-style chrome: the caption strip is one uniform #333 surface —
        // buttons transparent over it so there is no seam anywhere,
        // bright white glyphs like edge, slightly lighter hover
        var tb = AppWindow.TitleBar;
        var strip = new Windows.UI.Color { A = 0xFF, R = 0x33, G = 0x33, B = 0x33 };
        var white = new Windows.UI.Color { A = 0xFF, R = 0xFF, G = 0xFF, B = 0xFF };
        var inactive = new Windows.UI.Color { A = 0xFF, R = 0x9B, G = 0x9B, B = 0x9B };
        var hover = new Windows.UI.Color { A = 0xFF, R = 0x4C, G = 0x4C, B = 0x4C };
        var press = new Windows.UI.Color { A = 0xFF, R = 0x5E, G = 0x5E, B = 0x5E };
        tb.ButtonBackgroundColor = strip;
        tb.ButtonInactiveBackgroundColor = strip;
        tb.ButtonForegroundColor = white;
        tb.ButtonInactiveForegroundColor = inactive;
        tb.ButtonHoverBackgroundColor = hover;
        tb.ButtonHoverForegroundColor = white;
        tb.ButtonPressedBackgroundColor = press;
        tb.ButtonPressedForegroundColor = white;

        // Navigate the root frame to the main page on startup.
        RootFrame.Navigate(typeof(MainPage));
    }
}
