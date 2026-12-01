using Microsoft.Data.Sqlite;
using PostFold.Core.Storage;

namespace PostFold.Core.Accounts;

public sealed class Account
{
    public string Id { get; set; } = "";
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string Color { get; set; } = "#3b82f6";
    public string ImapHost { get; set; } = "";
    public int ImapPort { get; set; } = 993;
    public string ImapSecurity { get; set; } = "ssl"; // ssl | starttls | plain
    public string SmtpHost { get; set; } = "";
    public int SmtpPort { get; set; } = 465;
    public string SmtpSecurity { get; set; } = "ssl";
    public string Username { get; set; } = "";
    public string Auth { get; set; } = "password"; // password | oauth
    public string OauthProvider { get; set; } = ""; // google | microsoft
    public string Signature { get; set; } = "";
    public long Position { get; set; }
    public bool AllowInsecure { get; set; }

    public string User => string.IsNullOrEmpty(Username) ? Email : Username;

    public static Account FromRow(SqliteDataReader r) => new()
    {
        Id = r.GetString(r.GetOrdinal("id")),
        Email = r.GetString(r.GetOrdinal("email")),
        Name = r.GetString(r.GetOrdinal("name")),
        Color = r.GetString(r.GetOrdinal("color")),
        ImapHost = r.GetString(r.GetOrdinal("imap_host")),
        ImapPort = r.GetInt32(r.GetOrdinal("imap_port")),
        ImapSecurity = r.GetString(r.GetOrdinal("imap_security")),
        SmtpHost = r.GetString(r.GetOrdinal("smtp_host")),
        SmtpPort = r.GetInt32(r.GetOrdinal("smtp_port")),
        SmtpSecurity = r.GetString(r.GetOrdinal("smtp_security")),
        Username = r.GetString(r.GetOrdinal("username")),
        Auth = r.GetString(r.GetOrdinal("auth")),
        OauthProvider = r.GetString(r.GetOrdinal("oauth_provider")),
        Signature = r.GetString(r.GetOrdinal("signature")),
        Position = r.GetInt64(r.GetOrdinal("position")),
        AllowInsecure = r.GetInt32(r.GetOrdinal("allow_insecure")) != 0,
    };
}

public static class AccountStore
{
    public static List<Account> All(PostFoldDb db) => db.With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT * FROM accounts ORDER BY position, created_at";
        using var r = cmd.ExecuteReader();
        var list = new List<Account>();
        while (r.Read()) list.Add(Account.FromRow(r));
        return list;
    });

    public static Account Get(PostFoldDb db, string id) => db.With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT * FROM accounts WHERE id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) throw new InvalidOperationException($"Unknown account {id}");
        return Account.FromRow(r);
    });

    public static void Save(PostFoldDb db, Account a) => db.With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO accounts(id,email,name,color,imap_host,imap_port,imap_security,smtp_host,smtp_port,smtp_security,username,auth,oauth_provider,signature,position,created_at,allow_insecure)
            VALUES($id,$email,$name,$color,$ih,$ip,$is,$sh,$sp,$ss,$u,$auth,$op,$sig,$pos,$ca,$ai)
            ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name,color=excluded.color,imap_host=excluded.imap_host,
            imap_port=excluded.imap_port,imap_security=excluded.imap_security,smtp_host=excluded.smtp_host,smtp_port=excluded.smtp_port,
            smtp_security=excluded.smtp_security,username=excluded.username,auth=excluded.auth,oauth_provider=excluded.oauth_provider,
            signature=excluded.signature,position=excluded.position,allow_insecure=excluded.allow_insecure
            """;
        cmd.Parameters.AddWithValue("$id", a.Id);
        cmd.Parameters.AddWithValue("$email", a.Email);
        cmd.Parameters.AddWithValue("$name", a.Name);
        cmd.Parameters.AddWithValue("$color", a.Color);
        cmd.Parameters.AddWithValue("$ih", a.ImapHost);
        cmd.Parameters.AddWithValue("$ip", a.ImapPort);
        cmd.Parameters.AddWithValue("$is", a.ImapSecurity);
        cmd.Parameters.AddWithValue("$sh", a.SmtpHost);
        cmd.Parameters.AddWithValue("$sp", a.SmtpPort);
        cmd.Parameters.AddWithValue("$ss", a.SmtpSecurity);
        cmd.Parameters.AddWithValue("$u", a.Username);
        cmd.Parameters.AddWithValue("$auth", a.Auth);
        cmd.Parameters.AddWithValue("$op", a.OauthProvider);
        cmd.Parameters.AddWithValue("$sig", a.Signature);
        cmd.Parameters.AddWithValue("$pos", a.Position);
        cmd.Parameters.AddWithValue("$ca", PostFoldDb.Now());
        cmd.Parameters.AddWithValue("$ai", a.AllowInsecure ? 1 : 0);
        cmd.ExecuteNonQuery();
    });

    public static void Delete(PostFoldDb db, string id) => db.With(c =>
    {
        foreach (var sql in new[]
        {
            "DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE account_id=$id)",
            "DELETE FROM messages WHERE account_id=$id",
            "DELETE FROM folders WHERE account_id=$id",
            "DELETE FROM events WHERE account_id=$id",
            "DELETE FROM calendars WHERE account_id=$id",
            "DELETE FROM tasks WHERE account_id=$id",
            "DELETE FROM task_lists WHERE account_id=$id",
            "DELETE FROM outbox WHERE account_id=$id",
            "DELETE FROM accounts WHERE id=$id",
        })
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = sql;
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    });
}
