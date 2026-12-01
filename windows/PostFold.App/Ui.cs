using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Text;
using Windows.UI.Text;
using PostFold_App.Models;

namespace PostFold_App;

/// <summary>Small helpers x:Bind templates call. They live outside the page classes because
/// x:Bind only resolves static functions on a separate type — on the page itself they get
/// generated as instance access and break the build.</summary>
public static class Ui
{
    public static Visibility Show(bool value) => value ? Visibility.Visible : Visibility.Collapsed;
    public static Visibility Hide(bool value) => value ? Visibility.Collapsed : Visibility.Visible;
    public static bool Not(bool value) => !value;
    public static string Chevron(bool expanded) => expanded ? "" : "";

    private static readonly SolidColorBrush Clear = new(Microsoft.UI.Colors.Transparent);
    private static Brush Brush(string key) => (Brush)Application.Current.Resources[key];

    /// <summary>The 2px rule at a row's left edge: accent when active, invisible otherwise. No fills anywhere.</summary>
    public static Brush RowRule(bool active) => active ? Brush("PfAccent") : Clear;
    public static Brush RowText(bool active) => Brush(active ? "PfTextBright" : "PfTextDim");

    /// <summary>Unread mail rows read brighter, never dotted or badged.</summary>
    public static Brush ThreadText(bool unread) => Brush(unread ? "PfTextBright" : "PfText");
    public static FontWeight SenderWeight(bool unread) => unread ? FontWeights.SemiBold : FontWeights.Normal;

    public static string Today() => DateTime.Now.ToString("dddd d MMMM");

    public static string Short(string? text, int max) =>
        string.IsNullOrEmpty(text) ? "" : text.Length <= max ? text : text[..max] + "…";
}

/// <summary>Day headings vs. thread rows in the message list.</summary>
public sealed class MailListTemplateSelector : DataTemplateSelector
{
    public DataTemplate? Header { get; set; }
    public DataTemplate? Row { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item is MailDayHeader ? Header : Row;
    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}

/// <summary>Section headings vs. folder/section rows in the sidebar.</summary>
public sealed class SidebarTemplateSelector : DataTemplateSelector
{
    public DataTemplate? Header { get; set; }
    public DataTemplate? Row { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item is SidebarHeading ? Header : Row;
    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}
