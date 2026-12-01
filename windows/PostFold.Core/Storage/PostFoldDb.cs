using Microsoft.Data.Sqlite;

namespace PostFold.Core.Storage;

/// <summary>
/// SQLite storage for the whole app. Schema is a direct port of the Rust backend's
/// (src-tauri/src/db.rs) so both implementations share one proven design:
/// FTS5 search over messages with sync triggers, folder/message/thread model,
/// calendar, tasks, notes, contacts, outbox, settings.
/// </summary>
public sealed class PostFoldDb : IDisposable
{
    public const string Schema = """
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS accounts(
          id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#3b82f6',
          imap_host TEXT NOT NULL DEFAULT '', imap_port INTEGER NOT NULL DEFAULT 993, imap_security TEXT NOT NULL DEFAULT 'ssl',
          smtp_host TEXT NOT NULL DEFAULT '', smtp_port INTEGER NOT NULL DEFAULT 465, smtp_security TEXT NOT NULL DEFAULT 'ssl',
          username TEXT NOT NULL DEFAULT '', auth TEXT NOT NULL DEFAULT 'password', oauth_provider TEXT NOT NULL DEFAULT '',
          signature TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0,
          allow_insecure INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS folders(
          account_id TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', delim TEXT NOT NULL DEFAULT '/',
          uidvalidity INTEGER NOT NULL DEFAULT 0, highest_uid INTEGER NOT NULL DEFAULT 0, selectable INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY(account_id, path)
        );
        CREATE TABLE IF NOT EXISTS messages(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
          message_id TEXT NOT NULL DEFAULT '', in_reply_to TEXT NOT NULL DEFAULT '', refs TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL DEFAULT '',
          subject TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_addr TEXT NOT NULL DEFAULT '',
          to_json TEXT NOT NULL DEFAULT '[]', cc_json TEXT NOT NULL DEFAULT '[]', reply_to TEXT NOT NULL DEFAULT '',
          date INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, snippet TEXT NOT NULL DEFAULT '',
          seen INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
          has_attach INTEGER NOT NULL DEFAULT 0, body_text TEXT NOT NULL DEFAULT '', body_html TEXT NOT NULL DEFAULT '', body_loaded INTEGER NOT NULL DEFAULT 0,
          tag TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '', classified INTEGER NOT NULL DEFAULT 0, snoozed_until INTEGER NOT NULL DEFAULT 0,
          list_unsub TEXT NOT NULL DEFAULT '',
          UNIQUE(account_id, folder, uid)
        );
        CREATE INDEX IF NOT EXISTS idx_msg_folder_date ON messages(account_id, folder, date DESC);
        CREATE INDEX IF NOT EXISTS idx_msg_thread ON messages(account_id, thread_id);
        CREATE INDEX IF NOT EXISTS idx_msg_mid ON messages(account_id, message_id);
        CREATE TABLE IF NOT EXISTS attachments(
          message_id TEXT NOT NULL, idx INTEGER NOT NULL, filename TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '',
          size INTEGER NOT NULL DEFAULT 0, content_id TEXT NOT NULL DEFAULT '', inline INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(message_id, idx)
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(subject, from_name, from_addr, body_text, content='messages', content_rowid='rowid');
        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, subject, from_name, from_addr, body_text) VALUES (new.rowid, new.subject, new.from_name, new.from_addr, new.body_text);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, body_text) VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_addr, old.body_text);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, from_name, from_addr, body_text ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, subject, from_name, from_addr, body_text) VALUES ('delete', old.rowid, old.subject, old.from_name, old.from_addr, old.body_text);
          INSERT INTO messages_fts(rowid, subject, from_name, from_addr, body_text) VALUES (new.rowid, new.subject, new.from_name, new.from_addr, new.body_text);
        END;
        CREATE TABLE IF NOT EXISTS calendars(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
          color TEXT NOT NULL DEFAULT '#3b82f6', visible INTEGER NOT NULL DEFAULT 1, is_primary INTEGER NOT NULL DEFAULT 0, writable INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS events(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', calendar_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
          start INTEGER NOT NULL, end INTEGER NOT NULL, all_day INTEGER NOT NULL DEFAULT 0, attendees TEXT NOT NULL DEFAULT '[]',
          meet_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', rrule TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_events_start ON events(start);
        CREATE TABLE IF NOT EXISTS task_lists(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL DEFAULT '', list_id TEXT NOT NULL DEFAULT '', remote_id TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
          priority INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
          source_message TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS notes(
          id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
          created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS contacts(
          email TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', vip INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS outbox(
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """;

    private readonly SqliteConnection _conn;
    private readonly object _gate = new();

    private PostFoldDb(SqliteConnection conn) => _conn = conn;

    public static PostFoldDb Open(string path)
    {
        var cs = new SqliteConnectionStringBuilder { DataSource = path }.ToString();
        var conn = new SqliteConnection(cs);
        conn.Open();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = Schema;
            cmd.ExecuteNonQuery();
        }
        return new PostFoldDb(conn);
    }

    /// <summary>In-memory database for tests.</summary>
    public static PostFoldDb OpenInMemory()
    {
        var conn = new SqliteConnection("Data Source=:memory:");
        conn.Open();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = Schema;
            cmd.ExecuteNonQuery();
        }
        return new PostFoldDb(conn);
    }

    /// <summary>Run work inside the connection gate. SQLite is single-writer; all access funnels through here.</summary>
    public T With<T>(Func<SqliteConnection, T> f)
    {
        lock (_gate) return f(_conn);
    }

    public void With(Action<SqliteConnection> f)
    {
        lock (_gate) f(_conn);
    }

    public string? GetSetting(string key) => With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT value FROM settings WHERE key=$k";
        cmd.Parameters.AddWithValue("$k", key);
        return cmd.ExecuteScalar() as string;
    });

    public void SetSetting(string key, string value) => With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO settings(key,value) VALUES($k,$v) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
        cmd.Parameters.AddWithValue("$k", key);
        cmd.Parameters.AddWithValue("$v", value);
        cmd.ExecuteNonQuery();
    });

    public static long Now() => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    public void Dispose() => _conn.Dispose();
}
