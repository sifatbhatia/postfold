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

        // caption buttons that belong to the theme, not to stock windows chrome
        var tb = AppWindow.TitleBar;
        var ink = new Windows.UI.Color { A = 0xFF, R = 0x9A, G = 0x97, B = 0x8D };
        var bright = new Windows.UI.Color { A = 0xFF, R = 0xEF, G = 0xEB, B = 0xDF };
        var hover = new Windows.UI.Color { A = 0xFF, R = 0x23, G = 0x22, B = 0x20 };
        var press = new Windows.UI.Color { A = 0xFF, R = 0x2B, G = 0x2A, B = 0x27 };
        tb.ButtonBackgroundColor = Microsoft.UI.Colors.Transparent;
        tb.ButtonInactiveBackgroundColor = Microsoft.UI.Colors.Transparent;
        tb.ButtonForegroundColor = ink;
        tb.ButtonInactiveForegroundColor = new Windows.UI.Color { A = 0xFF, R = 0x6E, G = 0x6C, B = 0x65 };
        tb.ButtonHoverBackgroundColor = hover;
        tb.ButtonHoverForegroundColor = bright;
        tb.ButtonPressedBackgroundColor = press;
        tb.ButtonPressedForegroundColor = bright;

        // Navigate the root frame to the main page on startup.
        RootFrame.Navigate(typeof(MainPage));
    }
}
