using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using PostFold.Core.Accounts;

namespace PostFold.Core.Mail;

/// <summary>SMTP sending with MailKit — plain password or XOAUTH2, mirroring the Rust smtp.rs behavior.</summary>
public static class SmtpSender
{
    public static async Task SendAsync(Account a, string credential, MimeMessage message, CancellationToken ct = default)
    {
        using var client = new SmtpClient();
        if (a.AllowInsecure)
        {
            client.ServerCertificateValidationCallback = (_, _, _, _) => true;
        }
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(30));
        await client.ConnectAsync(a.SmtpHost, a.SmtpPort, ImapSync.SocketOptions(a.SmtpSecurity), cts.Token);
        if (a.Auth == "oauth")
        {
            await client.AuthenticateAsync(new SaslMechanismOAuth2(a.Email, credential), cts.Token);
        }
        else
        {
            await client.AuthenticateAsync(a.User, credential, cts.Token);
        }
        await client.SendAsync(message, cts.Token);
        await client.DisconnectAsync(true, cts.Token);
    }

    /// <summary>Build a simple outgoing message; threading headers keep replies inside their conversation.</summary>
    public static MimeMessage BuildMessage(Account a, IEnumerable<Addr> to, string subject, string textBody, string? htmlBody = null, string? inReplyTo = null, string? references = null, IEnumerable<Addr>? cc = null)
    {
        var msg = new MimeMessage();
        msg.From.Add(new MailboxAddress(a.Name, a.Email));
        foreach (var t in to) msg.To.Add(new MailboxAddress(t.Name, t.Address));
        foreach (var c in cc ?? []) msg.Cc.Add(new MailboxAddress(c.Name, c.Address));
        msg.Subject = subject;
        msg.MessageId = MimeKit.Utils.MimeUtils.GenerateMessageId();
        if (!string.IsNullOrEmpty(inReplyTo)) msg.InReplyTo = inReplyTo;
        if (!string.IsNullOrEmpty(references))
            foreach (var r in references.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
                msg.References.Add(r);
        if (!string.IsNullOrEmpty(inReplyTo) && !msg.References.Contains(inReplyTo)) msg.References.Add(inReplyTo);

        if (htmlBody is { Length: > 0 })
        {
            var builder = new BodyBuilder { TextBody = textBody, HtmlBody = htmlBody };
            msg.Body = builder.ToMessageBody();
        }
        else
        {
            msg.Body = new TextPart("plain") { Text = textBody };
        }
        return msg;
    }
}
