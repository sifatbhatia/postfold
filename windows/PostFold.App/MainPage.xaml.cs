using Microsoft.UI.Xaml.Controls;

namespace PostFold_App;

public sealed partial class MainPage : Page
{
    public MainPage()
    {
        InitializeComponent();
        Loaded += (_, _) => ContentFrame.Navigate(typeof(MailPage));
    }
}
