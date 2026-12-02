using System.Text.Json;
using Microsoft.Data.Sqlite;
using PostFold.Core.Storage;

namespace PostFold.Core.Mail;

public sealed record ListQuery(
    string? AccountId = null,
    string? Role = null,
    string? Folder = null,
    string? Search = null,
    string? View = null,
    string? Tag = null,
    int Limit = 100,
    int Offset = 0);

public static class MailStore
{
    public static string MessageKey(string accountId, string folder, long uid) => $"{accountId}:{folder}:{uid}";

    /// <summary>
    /// Insert a parsed message or update flags when it exists — port of the Rust store_message.
    /// Returns a NewMail when the message is unseen (for notifications), with empty Id when seen.
    /// </summary>
    public static NewMail? StoreMessage(
        PostFoldDb db, string acct, string folder, long uid, ParsedMessage p,
        long size, bool seen, bool flagged, bool answered, bool draft,
        string tag = "", string action = "")
    {
        var id = MessageKey(acct, folder, uid);
        var tid = MessageParser.ThreadIdOf(p, id);
        // Bodies and attachment metadata are always stored in full — the old 64 KiB cutoff
        // silently dropped HTML bodies for exactly the mails that have them (newsletters),
        // and nothing ever completed them later.
        var complete = true;
        var hasAttach = p.Attachments.Any(a => !a.Inline);
        var toJson = JsonSerializer.Serialize(p.To);
        var ccJson = JsonSerializer.Serialize(p.Cc);

        db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = """
                INSERT INTO messages(id,account_id,folder,uid,message_id,in_reply_to,refs,thread_id,subject,from_name,from_addr,to_json,cc_json,reply_to,date,size,snippet,
                    seen,flagged,answered,draft,has_attach,body_text,body_html,body_loaded,tag,action,classified,list_unsub)
                VALUES($id,$acct,$folder,$uid,$mid,$irt,$refs,$tid,$subj,$fn,$fa,$to,$cc,$rt,$date,$size,$snip,
                    $seen,$flagged,$answered,$draft,$ha,$bt,$bh,$bl,$tag,$action,1,$lu)
                ON CONFLICT(account_id,folder,uid) DO UPDATE SET seen=excluded.seen, flagged=excluded.flagged, answered=excluded.answered, draft=excluded.draft
                """;
            cmd.Parameters.AddWithValue("$id", id);
            cmd.Parameters.AddWithValue("$acct", acct);
            cmd.Parameters.AddWithValue("$folder", folder);
            cmd.Parameters.AddWithValue("$uid", uid);
            cmd.Parameters.AddWithValue("$mid", p.MessageId);
            cmd.Parameters.AddWithValue("$irt", p.InReplyTo);
            cmd.Parameters.AddWithValue("$refs", p.Refs);
            cmd.Parameters.AddWithValue("$tid", tid);
            cmd.Parameters.AddWithValue("$subj", p.Subject);
            cmd.Parameters.AddWithValue("$fn", p.From.Name);
            cmd.Parameters.AddWithValue("$fa", p.From.Address);
            cmd.Parameters.AddWithValue("$to", toJson);
            cmd.Parameters.AddWithValue("$cc", ccJson);
            cmd.Parameters.AddWithValue("$rt", p.ReplyTo);
            cmd.Parameters.AddWithValue("$date", p.Date);
            cmd.Parameters.AddWithValue("$size", size);
            cmd.Parameters.AddWithValue("$snip", p.Snippet);
            cmd.Parameters.AddWithValue("$seen", seen ? 1 : 0);
            cmd.Parameters.AddWithValue("$flagged", flagged ? 1 : 0);
            cmd.Parameters.AddWithValue("$answered", answered ? 1 : 0);
            cmd.Parameters.AddWithValue("$draft", draft ? 1 : 0);
            cmd.Parameters.AddWithValue("$ha", hasAttach ? 1 : 0);
            cmd.Parameters.AddWithValue("$bt", p.BodyText);
            cmd.Parameters.AddWithValue("$bh", complete ? p.BodyHtml : "");
            cmd.Parameters.AddWithValue("$bl", complete ? 1 : 0);
            cmd.Parameters.AddWithValue("$tag", tag);
            cmd.Parameters.AddWithValue("$action", action);
            cmd.Parameters.AddWithValue("$lu", p.ListUnsub);
            cmd.ExecuteNonQuery();

            if (complete)
            {
                using var del = c.CreateCommand();
                del.CommandText = "DELETE FROM attachments WHERE message_id=$id";
                del.Parameters.AddWithValue("$id", id);
                del.ExecuteNonQuery();
                for (var i = 0; i < p.Attachments.Count; i++)
                {
                    var a = p.Attachments[i];
                    using var ins = c.CreateCommand();
                    ins.CommandText = "INSERT INTO attachments(message_id,idx,filename,mime,size,content_id,inline) VALUES($id,$i,$f,$m,$s,$cid,$inl)";
                    ins.Parameters.AddWithValue("$id", id);
                    ins.Parameters.AddWithValue("$i", i);
                    ins.Parameters.AddWithValue("$f", a.Filename);
                    ins.Parameters.AddWithValue("$m", a.Mime);
                    ins.Parameters.AddWithValue("$s", a.Size);
                    ins.Parameters.AddWithValue("$cid", a.ContentId);
                    ins.Parameters.AddWithValue("$inl", a.Inline ? 1 : 0);
                    ins.ExecuteNonQuery();
                }
            }
        });

        var nm = new NewMail { Subject = p.Subject, Snippet = p.Snippet };
        if (!seen)
        {
            nm.Id = id;
            nm.From = string.IsNullOrEmpty(p.From.Name) ? p.From.Address : p.From.Name;
        }
        return nm;
    }

    /// <summary>Local mirror of a server move. Uids are per-folder: pass the server's
    /// source→destination uid map (from COPYUID). Rows are rewritten inside one transaction
    /// together with their attachment rows. Mappings that are missing delete the row —
    /// the next sync re-fetches it at its true uid; a wrong key is worse than no key.</summary>
    public static void MoveLocal(PostFoldDb db, string accountId, string folder, IReadOnlyList<(long srcUid, long destUid)> moves, string target)
    {
        db.With(c =>
        {
            foreach (var (srcUid, destUid) in moves)
            {
                var oldId = MessageKey(accountId, folder, srcUid);
                var newId = MessageKey(accountId, target, destUid);
                using (var cmd = c.CreateCommand())
                {
                    cmd.CommandText = "UPDATE messages SET id=$nid, folder=$t, uid=$du WHERE id=$oid";
                    cmd.Parameters.AddWithValue("$nid", newId);
                    cmd.Parameters.AddWithValue("$t", target);
                    cmd.Parameters.AddWithValue("$du", destUid);
                    cmd.Parameters.AddWithValue("$oid", oldId);
                    cmd.ExecuteNonQuery();
                }
                using (var cmd = c.CreateCommand())
                {
                    cmd.CommandText = "UPDATE attachments SET message_id=$nid WHERE message_id=$oid";
                    cmd.Parameters.AddWithValue("$nid", newId);
                    cmd.Parameters.AddWithValue("$oid", oldId);
                    cmd.ExecuteNonQuery();
                }
            }
            return 0;
        });
    }

    /// <summary>Drop rows whose server move could not be mapped — resync restores them correctly.</summary>
    public static void DeleteLocal(PostFoldDb db, string accountId, string folder, IReadOnlyList<long> uids)
    {
        db.With(c =>
        {
            foreach (var uid in uids)
            {
                var id = MessageKey(accountId, folder, uid);
                foreach (var sql in new[] { "DELETE FROM attachments WHERE message_id=$id", "DELETE FROM messages WHERE id=$id" })
                {
                    using var cmd = c.CreateCommand();
                    cmd.CommandText = sql;
                    cmd.Parameters.AddWithValue("$id", id);
                    cmd.ExecuteNonQuery();
                }
            }
            return 0;
        });
    }

    public static void SetSeenLocal(PostFoldDb db, string accountId, string folder, IReadOnlyList<long> uids, bool seen)
    {
        db.With(c =>
        {
            foreach (var uid in uids)
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = "UPDATE messages SET seen=$s WHERE account_id=$a AND folder=$f AND uid=$u";
                cmd.Parameters.AddWithValue("$s", seen ? 1 : 0);
                cmd.Parameters.AddWithValue("$a", accountId);
                cmd.Parameters.AddWithValue("$f", folder);
                cmd.Parameters.AddWithValue("$u", uid);
                cmd.ExecuteNonQuery();
            }
            return 0;
        });
    }

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    private static List<Addr> ReadAddrs(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<List<Addr>>(json, JsonOpts) ?? [];
        }
        catch
        {
            return [];
        }
    }

    /// <summary>Scope WHERE clause builder — direct port of the Rust scope() with the same role/search semantics.</summary>
    private static string Scope(ListQuery q, SqliteCommand cmd)
    {
        var w = new List<string>();
        var n = 0;
        string Bind(string val)
        {
            var name = $"$p{n++}";
            cmd.Parameters.AddWithValue(name, val);
            return name;
        }

        if (q.AccountId is { } acct) w.Add($"m.account_id={Bind(acct)}");
        var role = q.Role ?? "";
        if (role != "drafts" && q.Folder is null) w.Add("m.draft=0");
        w.Add(role == "snoozed" ? "m.snoozed_until>0" : "m.snoozed_until=0");

        if (q.Folder is { } folder)
        {
            w.Add($"m.folder={Bind(folder)}");
        }
        else if (role == "starred")
        {
            w.Add("m.flagged=1 AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk'))");
        }
        else if (role is "snoozed" or "all-mail")
        {
            w.Add("NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk','drafts'))");
        }
        else if (role.Length > 0)
        {
            w.Add($"EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role={Bind(role)})");
        }
        else if (q.Search is null)
        {
            w.Add("EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role='inbox')");
        }
        else
        {
            w.Add("NOT EXISTS (SELECT 1 FROM folders f WHERE f.account_id=m.account_id AND f.path=m.folder AND f.role IN ('trash','junk'))");
        }

        if (q.Search?.Trim() is { Length: > 0 } s)
        {
            var fts = new List<string>();
            foreach (var tok in s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            {
                if (tok.StartsWith("from:"))
                {
                    var v = $"%{tok[5..]}%";
                    w.Add($"(m.from_addr LIKE {Bind(v)} OR m.from_name LIKE {Bind(v)})");
                }
                else if (tok == "is:unread") w.Add("m.seen=0");
                else if (tok == "is:starred") w.Add("m.flagged=1");
                else if (tok == "has:attachment") w.Add("m.has_attach=1");
                else
                {
                    var clean = new string(tok.Where(c => char.IsLetterOrDigit(c) || c is '@' or '.' or '-' or '_').ToArray());
                    if (clean.Length > 0) fts.Add($"\"{clean}\"*");
                }
            }
            if (fts.Count > 0)
            {
                w.Add($"m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH {Bind(string.Join(' ', fts))})");
            }
        }
        return string.Join(" AND ", w);
    }

    private const string Cte = """
        WITH scoped AS (SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.account_id, m.thread_id ORDER BY m.date DESC, m.uid DESC) rn,
            COUNT(*) OVER (PARTITION BY m.account_id, m.thread_id) cnt,
            SUM(CASE WHEN m.seen=0 THEN 1 ELSE 0 END) OVER (PARTITION BY m.account_id, m.thread_id) unread_cnt,
            GROUP_CONCAT(m.id, char(30)) OVER (PARTITION BY m.account_id, m.thread_id) ids
         FROM messages m WHERE {0})
        """;

    public static List<ThreadRow> ListThreads(PostFoldDb db, ListQuery q) => db.With(c =>
    {
        using var cmd = c.CreateCommand();
        var where = Scope(q, cmd);
        var top = new List<string> { "rn=1" };
        switch (q.View)
        {
            case "needs": top.Add("((action<>'' AND answered=0) OR flagged=1)"); break;
            case "vip": top.Add("lower(from_addr) IN (SELECT email FROM contacts WHERE vip=1)"); break;
            case "unread": top.Add("unread_cnt>0"); break;
            case "tag":
                var name = $"$vt{cmd.Parameters.Count}";
                cmd.Parameters.AddWithValue(name, q.Tag ?? "");
                top.Add($"tag={name}");
                break;
        }
        var limit = q.Limit <= 0 ? 100 : q.Limit;
        cmd.CommandText = string.Format(Cte, where) + $"""
             SELECT id, account_id, folder, thread_id, subject, snippet, from_name, from_addr, to_json, date, cnt, unread_cnt, flagged, answered, has_attach, tag, action, snoozed_until, draft, ids
             FROM scoped WHERE {string.Join(" AND ", top)} ORDER BY date DESC LIMIT {limit} OFFSET {Math.Max(0, q.Offset)}
            """;

        var rows = new List<ThreadRow>();
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            rows.Add(new ThreadRow
            {
                Id = r.GetString(0),
                AccountId = r.GetString(1),
                Folder = r.GetString(2),
                ThreadId = r.GetString(3),
                Subject = r.GetString(4),
                Snippet = r.GetString(5),
                FromName = r.GetString(6),
                FromAddr = r.GetString(7),
                To = ReadAddrs(r.GetString(8)),
                Date = r.GetInt64(9),
                Count = r.GetInt32(10),
                UnreadCount = r.GetInt32(11),
                Flagged = r.GetInt32(12) != 0,
                Answered = r.GetInt32(13) != 0,
                HasAttach = r.GetInt32(14) != 0,
                Tag = r.GetString(15),
                Action = r.GetString(16),
                SnoozedUntil = r.GetInt64(17),
                Draft = r.GetInt32(18) != 0,
                Ids = r.GetString(19).Split('\u001e').ToList(),
            });
        }
        return rows;
    });

    public static List<MailMessage> GetThread(PostFoldDb db, string accountId, string threadId) => db.With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            SELECT id, account_id, folder, thread_id, message_id, refs, in_reply_to, subject, from_name, from_addr, to_json, cc_json, reply_to, date, seen, flagged, answered, draft, body_text, body_html, body_loaded, list_unsub
            FROM messages WHERE account_id=$a AND thread_id=$t ORDER BY date, uid
            """;
        cmd.Parameters.AddWithValue("$a", accountId);
        cmd.Parameters.AddWithValue("$t", threadId);
        var list = new List<MailMessage>();
        using (var r = cmd.ExecuteReader())
        {
            while (r.Read()) list.Add(ReadMessage(r));
        }
        // attachment metadata in one query — content is fetched on demand, names/sizes are cheap
        if (list.Count > 0)
        {
            using var ac = c.CreateCommand();
            ac.CommandText = "SELECT message_id, filename, mime, size FROM attachments WHERE inline=0 AND message_id IN ("
                + string.Join(",", list.Select((_, i) => "$m" + i)) + ")";
            for (var i = 0; i < list.Count; i++) ac.Parameters.AddWithValue("$m" + i, list[i].Id);
            using var ar = ac.ExecuteReader();
            var byMsg = new Dictionary<string, List<AttachmentInfo>>();
            while (ar.Read())
            {
                var mid = ar.GetString(0);
                if (!byMsg.TryGetValue(mid, out var l)) byMsg[mid] = l = new List<AttachmentInfo>();
                l.Add(new AttachmentInfo { Filename = ar.GetString(1), Mime = ar.GetString(2), Size = ar.GetInt64(3) });
            }
            foreach (var msg in list)
                if (byMsg.TryGetValue(msg.Id, out var found)) msg.Attachments = found;
        }
        return list;
    });

    internal static MailMessage ReadMessage(SqliteDataReader r) => new()
    {
        Id = r.GetString(0),
        AccountId = r.GetString(1),
        Folder = r.GetString(2),
        ThreadId = r.GetString(3),
        MessageId = r.GetString(4),
        Refs = r.GetString(5),
        InReplyTo = r.GetString(6),
        Subject = r.GetString(7),
        FromName = r.GetString(8),
        FromAddr = r.GetString(9),
        To = ReadAddrs(r.GetString(10)),
        Cc = ReadAddrs(r.GetString(11)),
        ReplyTo = r.GetString(12),
        Date = r.GetInt64(13),
        Seen = r.GetInt32(14) != 0,
        Flagged = r.GetInt32(15) != 0,
        Answered = r.GetInt32(16) != 0,
        Draft = r.GetInt32(17) != 0,
        BodyText = r.GetString(18),
        BodyHtml = r.GetString(19),
        BodyLoaded = r.GetInt32(20) != 0,
        ListUnsub = r.GetString(21),
    };
}
