using MimeKit;

namespace PostFold.Core.Mail;

/// <summary>MimeKit-based port of the Rust mail/parse.rs logic.</summary>
public static class MessageParser
{
    /// <summary>First non-quoted, non-empty lines of a plain body, space-collapsed, max 200 chars.</summary>
    public static string MakeSnippet(string text)
    {
        var sb = new System.Text.StringBuilder();
        foreach (var raw in text.Split('\n'))
        {
            var l = raw.Trim();
            if (l.Length == 0 || l.StartsWith('>')) continue;
            if (l.StartsWith("On ") && l.EndsWith("wrote:")) break;
            sb.Append(l).Append(' ');
            if (sb.Length > 400) break;
        }
        var collapsed = string.Join(' ', sb.ToString().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return collapsed.Length <= 200 ? collapsed : collapsed[..200];
    }

    public static string ThreadIdOf(ParsedMessage p, string fallback)
    {
        var firstRef = p.Refs.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        if (!string.IsNullOrEmpty(firstRef)) return firstRef;
        if (!string.IsNullOrEmpty(p.InReplyTo)) return p.InReplyTo;
        if (!string.IsNullOrEmpty(p.MessageId)) return p.MessageId;
        return fallback;
    }

    private static List<Addr> Addrs(InternetAddressList? list) =>
        list?.Mailboxes.Select(m => new Addr(m.Name ?? "", m.Address ?? "")).ToList() ?? [];

    public static ParsedMessage? Parse(byte[] raw, long fallbackDate)
    {
        MimeMessage msg;
        try
        {
            msg = MimeMessage.Load(new MemoryStream(raw));
        }
        catch
        {
            return null;
        }
        return FromMime(msg, fallbackDate);
    }

    public static ParsedMessage FromMime(MimeMessage msg, long fallbackDate)
    {
        var p = new ParsedMessage
        {
            MessageId = msg.MessageId ?? "",
            InReplyTo = msg.InReplyTo ?? "",
            Refs = string.Join(' ', msg.References),
            Subject = msg.Subject ?? "",
            ReplyTo = msg.ReplyTo?.Mailboxes.FirstOrDefault()?.Address ?? "",
            ListUnsub = msg.Headers["List-Unsubscribe"] ?? "",
        };
        var from = msg.From?.Mailboxes.FirstOrDefault();
        p.From = new Addr(from?.Name ?? "", from?.Address ?? "");
        p.To = Addrs(msg.To);
        p.Cc = Addrs(msg.Cc);
        p.Date = msg.Date != default ? msg.Date.ToUnixTimeSeconds() : fallbackDate;

        // Bodies: mirror the Rust behavior — body_html only when a real HTML part exists.
        p.BodyText = msg.TextBody ?? "";
        var hasHtml = msg.BodyParts.OfType<MimeKit.TextPart>().Any(tp => tp.IsHtml);
        // Multipart/alternative bodies don't enumerate as BodyParts top-levels; walk properly.
        if (!hasHtml) hasHtml = WalkParts(msg.Body).Any(tp => tp is MimeKit.TextPart t && t.IsHtml);
        p.BodyHtml = hasHtml ? (msg.HtmlBody ?? "") : "";

        foreach (var part in WalkParts(msg.Body))
        {
            if (part is MimeKit.TextPart) continue; // bodies, not attachments
            if (part is MessagePart) continue;
            var mime = $"{part.ContentType.MimeType}";
            var isAttachment = part.IsAttachment || part.ContentId != null || part is MimeKit.MimePart mp2 && mp2.FileName != null;
            if (!isAttachment) continue;
            var fileName = part.ContentDisposition?.FileName ?? (part as MimeKit.MimePart)?.FileName ?? "";
            var inline = part.ContentDisposition?.Disposition == MimeKit.ContentDisposition.Inline ||
                         (!string.IsNullOrEmpty(part.ContentId) && part.ContentDisposition == null);
            long size = 0;
            try
            {
                using var ms = new MemoryStream();
                if (part is MimeKit.MimePart mp) mp.Content.DecodeTo(ms);
                size = ms.Length;
            }
            catch { /* best-effort size */ }
            p.Attachments.Add(new AttachmentInfo
            {
                Filename = fileName,
                Mime = mime,
                Size = size,
                ContentId = part.ContentId?.Trim('<', '>') ?? "",
                Inline = inline,
            });
        }

        p.Snippet = MakeSnippet(p.BodyText);
        if (string.IsNullOrWhiteSpace(p.Snippet) && !string.IsNullOrWhiteSpace(p.BodyHtml))
        {
            // HTML-only mail: strip tags for a usable snippet.
            var stripped = System.Text.RegularExpressions.Regex.Replace(p.BodyHtml, "<[^>]+>", " ");
            stripped = System.Net.WebUtility.HtmlDecode(stripped);
            var collapsed = string.Join(' ', stripped.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            p.Snippet = collapsed.Length <= 200 ? collapsed : collapsed[..200];
        }
        return p;
    }

    private static IEnumerable<MimeEntity> WalkParts(MimeEntity? entity)
    {
        if (entity == null) yield break;
        if (entity is Multipart mp)
        {
            foreach (var child in mp)
                foreach (var e in WalkParts(child))
                    yield return e;
        }
        else if (entity is MessagePart mpart)
        {
            foreach (var e in WalkParts(mpart.Message?.Body))
                yield return e;
        }
        else
        {
            yield return entity;
        }
    }
}
