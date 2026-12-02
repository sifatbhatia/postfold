using CommunityToolkit.Mvvm.ComponentModel;
using PostFold.Core.Mail;

namespace PostFold_App.Models;

// ---------- sidebar ----------

public abstract class SidebarEntry : ObservableObject;

public sealed class SidebarHeading(string label) : SidebarEntry
{
    public string Label { get; } = label;
    public override string ToString() => Label;
}

/// <summary>A folder or app section in the sidebar: plain text row, 2px rule when active.</summary>
public sealed partial class SidebarRow(string id, string title, string? meta) : SidebarEntry
{
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string? Meta { get; } = meta;
    public bool HasMeta => !string.IsNullOrEmpty(Meta);

    public override string ToString() => Title;

    [ObservableProperty]
    public partial bool Active { get; set; }
}

// ---------- message list ----------

public abstract class MailListEntry : ObservableObject;

public sealed class MailDayHeader(string label) : MailListEntry
{
    public string Label { get; } = label;
    public override string ToString() => Label;
}

/// <summary>One thread in the message list. Wraps the Core row with selection state;
/// equality drives the diffed (flicker-free) list updates.</summary>
public sealed partial class ThreadEntry(ThreadRow row) : MailListEntry
{
    public ThreadRow Row { get; } = row;

    public string Id => row.Id;
    public string Sender => row.DisplaySenders;
    public string Subject => string.IsNullOrWhiteSpace(row.Subject) ? "(no subject)" : row.Subject;
    public string Preview => row.Snippet;
    public string When => row.When;
    public bool Unread => row.IsUnread;
    public long Date => row.Date;

    public override string ToString() => $"{Sender}, {Subject}";

    [ObservableProperty]
    public partial bool Active { get; set; }

    public bool SameContent(ThreadEntry other) =>
        other.Row.Id == Row.Id &&
        other.Row.Subject == Row.Subject &&
        other.Row.Snippet == Row.Snippet &&
        other.Row.UnreadCount == Row.UnreadCount &&
        other.Row.Count == Row.Count &&
        other.Row.Date == Row.Date &&
        other.Row.DisplaySenders == Row.DisplaySenders;
}

// ---------- reading pane ----------

/// <summary>One message in the open conversation; the body renders as plain text or HTML.</summary>
public sealed class MessageEntry(MailMessage msg)
{
    public MailMessage Msg { get; } = msg;
    public string Id => msg.Id;
    public string FromDisplay => msg.FromDisplay;
    public string ToDisplay => msg.ToDisplay;
    public string FullDate => msg.FullDate;
    public string TextBody => msg.BodyText;
    public bool HasHtml => msg.BodyHtml is { Length: > 0 };
    public bool HasText => msg.BodyHtml is not { Length: > 0 } && msg.BodyText is { Length: > 0 };
    public string HtmlBody => msg.BodyHtml;
    public bool HasAttachments => msg.Attachments.Count > 0;
    public string AttachmentLine => string.Join("   ", msg.Attachments.Select(a =>
        $"{a.Filename} · {(a.Size > 1048576 ? $"{a.Size / 1048576.0:0.#} mb" : $"{Math.Max(1, a.Size / 1024)} kb")}"));
    public override string ToString() => $"message from {msg.FromDisplay}";
}
