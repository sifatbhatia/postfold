namespace PostFold.Core.Mail;

public sealed record Addr(string Name, string Address)
{
    public string Display => string.IsNullOrEmpty(Name) ? Address : Name;
}

public sealed class ParsedMessage
{
    public string MessageId { get; set; } = "";
    public string InReplyTo { get; set; } = "";
    public string Refs { get; set; } = "";
    public string Subject { get; set; } = "";
    public Addr From { get; set; } = new("", "");
    public List<Addr> To { get; set; } = [];
    public List<Addr> Cc { get; set; } = [];
    public string ReplyTo { get; set; } = "";
    public long Date { get; set; }
    public string Snippet { get; set; } = "";
    public string BodyText { get; set; } = "";
    public string BodyHtml { get; set; } = "";
    public List<AttachmentInfo> Attachments { get; set; } = [];
    public string ListUnsub { get; set; } = "";
}

public sealed class AttachmentInfo
{
    public string Filename { get; set; } = "";
    public string Mime { get; set; } = "";
    public long Size { get; set; }
    public string ContentId { get; set; } = "";
    public bool Inline { get; set; }
}

public sealed class NewMail
{
    public string Id { get; set; } = "";
    public string From { get; set; } = "";
    public string Subject { get; set; } = "";
    public string Snippet { get; set; } = "";
}

public sealed class FolderInfo
{
    public string AccountId { get; set; } = "";
    public string Path { get; set; } = "";
    public string Name { get; set; } = "";
    public string Role { get; set; } = ""; // inbox, sent, drafts, trash, junk, archive, all, flagged, or ""
    public string Delim { get; set; } = "/";
    public long UidValidity { get; set; }
    public long HighestUid { get; set; }
    public bool Selectable { get; set; } = true;
}

/// <summary>One row of the mail list: a thread collapsed to its latest message, mirroring the Rust list_threads query.</summary>
public sealed partial class ThreadRow
{
    public string Id { get; set; } = "";
    public string AccountId { get; set; } = "";
    public string Folder { get; set; } = "";
    public string ThreadId { get; set; } = "";
    public string Subject { get; set; } = "";
    public string Snippet { get; set; } = "";
    public string FromName { get; set; } = "";
    public string FromAddr { get; set; } = "";
    public List<Addr> To { get; set; } = [];
    public long Date { get; set; }
    public int Count { get; set; }
    public int UnreadCount { get; set; }
    public bool Flagged { get; set; }
    public bool Answered { get; set; }
    public bool HasAttach { get; set; }
    public string Tag { get; set; } = "";
    public string Action { get; set; } = "";
    public long SnoozedUntil { get; set; }
    public bool Draft { get; set; }
    /// <summary>All message ids in the thread (group_concat in sqlite, split here).</summary>
    public List<string> Ids { get; set; } = [];
}

public sealed partial class MailMessage
{
    public string Id { get; set; } = "";
    public string AccountId { get; set; } = "";
    public string Folder { get; set; } = "";
    public string ThreadId { get; set; } = "";
    public string MessageId { get; set; } = "";
    public string Refs { get; set; } = "";
    public string InReplyTo { get; set; } = "";
    public string Subject { get; set; } = "";
    public string FromName { get; set; } = "";
    public string FromAddr { get; set; } = "";
    public List<Addr> To { get; set; } = [];
    public List<Addr> Cc { get; set; } = [];
    public string ReplyTo { get; set; } = "";
    public long Date { get; set; }
    public bool Seen { get; set; }
    public bool Flagged { get; set; }
    public bool Answered { get; set; }
    public bool Draft { get; set; }
    public string BodyText { get; set; } = "";
    public string BodyHtml { get; set; } = "";
    public bool BodyLoaded { get; set; }
    public string ListUnsub { get; set; } = "";
    public List<AttachmentInfo> Attachments { get; set; } = new();

}

/// <summary>Display-friendly projections over the raw models — shared by every future front end.</summary>
public static class MailDisplay
{
    public static string WhenOf(long unixSeconds)
    {
        var local = DateTimeOffset.FromUnixTimeSeconds(unixSeconds).ToLocalTime();
        var now = DateTimeOffset.Now;
        if (local.Date == now.Date) return local.ToString("HH:mm");
        if (local.Date == now.Date.AddDays(-1)) return "Yesterday";
        if (local.Year == now.Year) return local.ToString("MMM d");
        return local.ToString("yyyy-MM-dd");
    }

    public static string AddrsOf(List<Addr> addrs) =>
        string.Join(", ", addrs.Select(a => string.IsNullOrEmpty(a.Name) ? a.Address : a.Name));
}

public sealed partial class ThreadRow
{
    public string DisplaySenders =>
        Count > 1
            ? $"{(string.IsNullOrEmpty(FromName) ? FromAddr : FromName)} +{Count - 1}"
            : string.IsNullOrEmpty(FromName) ? FromAddr : FromName;
    public string When => MailDisplay.WhenOf(Date);
    public bool IsUnread => UnreadCount > 0;
}

public sealed partial class MailMessage
{
    public string FromDisplay => string.IsNullOrEmpty(FromName) ? FromAddr : $"{FromName} <{FromAddr}>";
    public string ToDisplay => To.Count == 0 ? "" : $"to {MailDisplay.AddrsOf(To)}";
    public string FullDate => DateTimeOffset.FromUnixTimeSeconds(Date).ToLocalTime().ToString("f");
    public string HtmlBody => BodyHtml;
    public string TextBody => BodyText;
}
