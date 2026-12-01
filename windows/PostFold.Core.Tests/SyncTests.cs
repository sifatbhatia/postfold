using PostFold.Core.Accounts;
using PostFold.Core.Mail;
using PostFold.Core.Storage;
using Xunit;

namespace PostFold.Core.Tests;

/// <summary>
/// Integration tests against a local GreenMail server (no TLS, test passwords).
/// Start it first: java -jar greenmail-standalone.jar, seed with the seed script.
/// These tests are opt-in: they skip silently when GreenMail isn't reachable.
/// </summary>
public class SyncTests
{
    private const string ImapHost = "127.0.0.1";
    private const int ImapPort = 3143;

    private static bool GreenMailUp()
    {
        try
        {
            using var tcp = new System.Net.Sockets.TcpClient();
            tcp.Connect(ImapHost, ImapPort);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static Account TestAccount() => new()
    {
        Id = "test1",
        Email = "alice@example.com",
        Name = "Alice",
        ImapHost = ImapHost,
        ImapPort = ImapPort,
        ImapSecurity = "plain",
        SmtpHost = ImapHost,
        SmtpPort = 3025,
        SmtpSecurity = "plain",
        Auth = "password",
        AllowInsecure = true,
    };

    [Fact]
    public async Task Sync_populates_folders_messages_threads()
    {
        if (!GreenMailUp()) return; // server not running; treat as environmental skip
        using var db = PostFoldDb.OpenInMemory();
        var acct = TestAccount();
        AccountStore.Save(db, acct);

        using var sync = new ImapSync(db, _ => Task.FromResult("alice"));
        await sync.SyncAccountAsync(acct, full: true);

        var folders = sync.FolderList(acct.Id);
        Assert.NotEmpty(folders);

        var rows = MailStore.ListThreads(db, new ListQuery(AccountId: acct.Id, Role: "inbox"));
        Assert.NotEmpty(rows);

        // Every row must carry its thread's id list, and counts must be consistent.
        foreach (var row in rows)
        {
            Assert.NotEmpty(row.Ids);
            Assert.True(row.Count >= 1);
            Assert.True(row.UnreadCount <= row.Count);
        }

        // Thread lookup returns full messages for a thread we can see.
        var first = rows[0];
        var msgs = MailStore.GetThread(db, first.AccountId, first.ThreadId);
        Assert.NotEmpty(msgs);
        Assert.All(msgs, m => Assert.False(string.IsNullOrEmpty(m.Id)));
    }

    [Fact]
    public void Parser_threadid_and_snippet()
    {
        var p = new ParsedMessage
        {
            Refs = "<a@x> <b@x>",
            InReplyTo = "<b@x>",
            MessageId = "<c@x>",
        };
        Assert.Equal("<a@x>", MessageParser.ThreadIdOf(p, "fb"));
        p.Refs = "";
        Assert.Equal("<b@x>", MessageParser.ThreadIdOf(p, "fb"));
        p.InReplyTo = "";
        Assert.Equal("<c@x>", MessageParser.ThreadIdOf(p, "fb"));

        var snip = MessageParser.MakeSnippet("hello there\n> quoted line\nmore text\nOn Tue, x wrote:\n> stuff");
        Assert.Equal("hello there more text", snip);
    }

    [Fact]
    public void Store_and_query_roundtrip()
    {
        using var db = PostFoldDb.OpenInMemory();
        var parsed = new ParsedMessage
        {
            MessageId = "<m1@x>",
            Subject = "Hi there",
            From = new Addr("Dana", "dana@x.io"),
            Date = PostFoldDb.Now(),
            BodyText = "body of the message",
            Snippet = "body of the message",
        };
        MailStore.StoreMessage(db, "a1", "INBOX", 1, parsed, 500, seen: false, flagged: false, answered: false, draft: false);
        // Inbox role must exist for the default scope; create it.
        db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "INSERT INTO folders(account_id,path,name,role) VALUES('a1','INBOX','Inbox','inbox')";
            cmd.ExecuteNonQuery();
        });
        var rows = MailStore.ListThreads(db, new ListQuery(AccountId: "a1"));
        Assert.Single(rows);
        Assert.Equal("Hi there", rows[0].Subject);
        Assert.Equal(1, rows[0].UnreadCount);

        // FTS search finds it.
        var found = MailStore.ListThreads(db, new ListQuery(AccountId: "a1", Search: "dana"));
        Assert.Single(found);
        var none = MailStore.ListThreads(db, new ListQuery(AccountId: "a1", Search: "zzzqqq"));
        Assert.Empty(none);
    }
}
