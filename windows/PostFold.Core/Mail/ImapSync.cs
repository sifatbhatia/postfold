using MailKit;
using MailKit.Net.Imap;
using MailKit.Security;
using PostFold.Core.Accounts;
using PostFold.Core.Storage;

namespace PostFold.Core.Mail;

/// <summary>
/// IMAP sync engine — MailKit port of the Rust mail/imap.rs logic:
/// folder discovery with role detection, uidvalidity invalidation,
/// flag reconciliation, catch-up window fetching, IDLE watch loop.
/// </summary>
public sealed class ImapSync : IDisposable
{
    private readonly PostFoldDb _db;
    private readonly Func<Account, Task<string>> _getCredential;
    private ImapClient? _client;
    private string? _clientFor;

    public ImapSync(PostFoldDb db, Func<Account, Task<string>> getCredential)
    {
        _db = db;
        _getCredential = getCredential;
    }

    public static SecureSocketOptions SocketOptions(string security) => security switch
    {
        "ssl" => SecureSocketOptions.SslOnConnect,
        "starttls" => SecureSocketOptions.StartTls,
        "plain" => SecureSocketOptions.None,
        _ => SecureSocketOptions.Auto,
    };

    private async Task<ImapClient> ConnectAsync(Account a, CancellationToken ct)
    {
        var client = new ImapClient();
        if (a.AllowInsecure)
        {
            client.ServerCertificateValidationCallback = (_, _, _, _) => true;
        }
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(25));
        await client.ConnectAsync(a.ImapHost, a.ImapPort, SocketOptions(a.ImapSecurity), cts.Token);
        if (a.Auth == "oauth")
        {
            var token = await _getCredential(a);
            var oauth = new SaslMechanismOAuth2(a.Email, token);
            await client.AuthenticateAsync(oauth, cts.Token);
        }
        else
        {
            var password = await _getCredential(a);
            await client.AuthenticateAsync(a.User, password, cts.Token);
        }
        return client;
    }

    /// <summary>A live, authenticated client for the account, reusing an open one when possible.</summary>
    private readonly SemaphoreSlim _gate = new(1, 1);

    public async Task<ImapClient> SessionAsync(Account a, CancellationToken ct = default)
    {
        if (_client is { IsConnected: true, IsAuthenticated: true } && _clientFor == a.Id)
        {
            try
            {
                await _client.NoOpAsync(ct);
                return _client;
            }
            catch
            {
                _client.Dispose();
                _client = null;
            }
        }
        _client?.Dispose();
        _client = await ConnectAsync(a, ct);
        _clientFor = a.Id;
        return _client;
    }

    public void DropSession()
    {
        _client?.Dispose();
        _client = null;
        _clientFor = null;
    }

    public void Dispose() => _client?.Dispose();

    // ---------- folder discovery ----------

    public static string RoleFor(string path, FolderAttributes attrs)
    {
        if (attrs.HasFlag(FolderAttributes.Sent)) return "sent";
        if (attrs.HasFlag(FolderAttributes.Drafts)) return "drafts";
        if (attrs.HasFlag(FolderAttributes.Trash)) return "trash";
        if (attrs.HasFlag(FolderAttributes.Junk)) return "junk";
        if (attrs.HasFlag(FolderAttributes.Archive)) return "archive";
        if (attrs.HasFlag(FolderAttributes.All)) return "all";
        if (attrs.HasFlag(FolderAttributes.Flagged)) return "flagged";
        if (path.Equals("INBOX", StringComparison.OrdinalIgnoreCase)) return "inbox";
        var leaf = path.ToLowerInvariant().Split('/', '.').Last();
        return leaf switch
        {
            "sent" or "sent items" or "sent mail" or "sent messages" => "sent",
            "drafts" or "draft" => "drafts",
            "trash" or "deleted items" or "deleted messages" or "bin" => "trash",
            "junk" or "spam" or "junk email" or "junk e-mail" => "junk",
            "archive" or "archives" => "archive",
            _ => "",
        };
    }

    public async Task SyncFoldersAsync(Account a, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { await SyncFoldersCoreAsync(a, ct); }
        finally { _gate.Release(); }
    }

    private async Task SyncFoldersCoreAsync(Account a, CancellationToken ct = default)
    {
        var client = await SessionAsync(a, ct);
        var all = new List<IMailFolder>();
        foreach (var ns in client.PersonalNamespaces)
        {
            var root = await client.GetFoldersAsync(ns, cancellationToken: ct);
            all.AddRange(root);
        }
        // Some servers only return the top level; walk recursively.
        var flat = new List<IMailFolder>();
        async Task Walk(IMailFolder f)
        {
            flat.Add(f);
            try
            {
                foreach (var sub in await f.GetSubfoldersAsync(false, ct)) await Walk(sub);
            }
            catch { /* non-selectable or LIST errors on some servers */ }
        }
        foreach (var f in all) await Walk(f);

        var seen = new HashSet<string>();
        foreach (var f in flat)
        {
            if (f.FullName.Length == 0) continue; // namespace root placeholder
            var path = f.FullName;
            var selectable = !f.Attributes.HasFlag(FolderAttributes.NoSelect);
            var delim = f.DirectorySeparator == '\0' ? "/" : f.DirectorySeparator.ToString();
            var role = RoleFor(path, f.Attributes);
            var leaf = path.Split(delim[0]).Last();
            var name = role == "inbox" ? "Inbox" : leaf;
            seen.Add(path);
            _db.With(c =>
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = """
                    INSERT INTO folders(account_id,path,name,role,delim,selectable) VALUES($a,$p,$n,$r,$d,$s)
                    ON CONFLICT(account_id,path) DO UPDATE SET name=excluded.name, role=excluded.role, delim=excluded.delim, selectable=excluded.selectable
                    """;
                cmd.Parameters.AddWithValue("$a", a.Id);
                cmd.Parameters.AddWithValue("$p", path);
                cmd.Parameters.AddWithValue("$n", name);
                cmd.Parameters.AddWithValue("$r", role);
                cmd.Parameters.AddWithValue("$d", delim);
                cmd.Parameters.AddWithValue("$s", selectable ? 1 : 0);
                cmd.ExecuteNonQuery();
            });
        }

        // Drop folders that vanished server-side, with their messages.
        var existing = _db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT path FROM folders WHERE account_id=$a";
            cmd.Parameters.AddWithValue("$a", a.Id);
            using var r = cmd.ExecuteReader();
            var list = new List<string>();
            while (r.Read()) list.Add(r.GetString(0));
            return list;
        });
        foreach (var p in existing.Where(p => !seen.Contains(p)))
        {
            _db.With(c =>
            {
                foreach (var sql in new[]
                {
                    "DELETE FROM messages WHERE account_id=$a AND folder=$p",
                    "DELETE FROM folders WHERE account_id=$a AND path=$p",
                })
                {
                    using var cmd = c.CreateCommand();
                    cmd.CommandText = sql;
                    cmd.Parameters.AddWithValue("$a", a.Id);
                    cmd.Parameters.AddWithValue("$p", p);
                    cmd.ExecuteNonQuery();
                }
            });
        }
    }

    // ---------- message sync ----------

    public sealed class SyncResult
    {
        public List<NewMail> NewUnread { get; } = [];
        public int Added { get; set; }
    }

    public async Task<SyncResult> SyncFolderAsync(Account a, string path, int initial, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { return await SyncFolderCoreAsync(a, path, initial, ct); }
        finally { _gate.Release(); }
    }

    private async Task<SyncResult> SyncFolderCoreAsync(Account a, string path, int initial, CancellationToken ct = default)
    {
        var client = await SessionAsync(a, ct);
        var folder = await client.GetFolderAsync(path, ct);
        await folder.OpenAsync(FolderAccess.ReadWrite, ct);
        var validity = (long)folder.UidValidity;

        var (storedValidity, highestStored) = _db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT uidvalidity, highest_uid FROM folders WHERE account_id=$a AND path=$p";
            cmd.Parameters.AddWithValue("$a", a.Id);
            cmd.Parameters.AddWithValue("$p", path);
            using var r = cmd.ExecuteReader();
            return r.Read() ? (r.GetInt64(0), r.GetInt64(1)) : (0L, 0L);
        });
        var highest = (uint)Math.Max(0, highestStored);
        if (storedValidity != 0 && storedValidity != validity)
        {
            _db.With(c =>
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = "DELETE FROM messages WHERE account_id=$a AND folder=$p";
                cmd.Parameters.AddWithValue("$a", a.Id);
                cmd.Parameters.AddWithValue("$p", path);
                cmd.ExecuteNonQuery();
            });
            highest = 0;
        }

        var result = new SyncResult();
        if (folder.Count == 0)
        {
            _db.With(c =>
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = "UPDATE folders SET uidvalidity=$v, highest_uid=0 WHERE account_id=$a AND path=$p";
                cmd.Parameters.AddWithValue("$a", a.Id);
                cmd.Parameters.AddWithValue("$p", path);
                cmd.Parameters.AddWithValue("$v", validity);
                cmd.ExecuteNonQuery();
                using var del = c.CreateCommand();
                del.CommandText = "DELETE FROM messages WHERE account_id=$a AND folder=$p";
                del.Parameters.AddWithValue("$a", a.Id);
                del.Parameters.AddWithValue("$p", path);
                del.ExecuteNonQuery();
            });
            return result;
        }

        // Reconcile flags + deletions for what we already hold.
        var minLocal = _db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT MIN(uid) FROM messages WHERE account_id=$a AND folder=$p";
            cmd.Parameters.AddWithValue("$a", a.Id);
            cmd.Parameters.AddWithValue("$p", path);
            var v = cmd.ExecuteScalar();
            return v is long l ? (long?)l : null;
        });
        if (minLocal is { } min && min > 0)
        {
            var range = new UniqueIdRange(new UniqueId((uint)min), UniqueId.MaxValue);
            var fetched = await folder.FetchAsync(range, MessageSummaryItems.UniqueId | MessageSummaryItems.Flags, ct);
            var server = new Dictionary<uint, (bool seen, bool flagged, bool answered, bool deleted)>();
            foreach (var f in fetched)
            {
                var fl = f.Flags ?? MessageFlags.None;
                server[f.UniqueId.Id] = (fl.HasFlag(MessageFlags.Seen), fl.HasFlag(MessageFlags.Flagged), fl.HasFlag(MessageFlags.Answered), fl.HasFlag(MessageFlags.Deleted));
            }
            var local = _db.With(c =>
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = "SELECT uid, seen, flagged, answered FROM messages WHERE account_id=$a AND folder=$p";
                cmd.Parameters.AddWithValue("$a", a.Id);
                cmd.Parameters.AddWithValue("$p", path);
                using var r = cmd.ExecuteReader();
                var list = new List<(long uid, bool seen, bool flagged, bool answered)>();
                while (r.Read()) list.Add((r.GetInt64(0), r.GetInt32(1) != 0, r.GetInt32(2) != 0, r.GetInt32(3) != 0));
                return list;
            });
            _db.With(c =>
            {
                foreach (var (uid, seen, flagged, answered) in local)
                {
                    var key = MailStore.MessageKey(a.Id, path, uid);
                    if (!server.TryGetValue((uint)uid, out var f) || f.deleted)
                    {
                        foreach (var sql in new[]
                        {
                            "DELETE FROM attachments WHERE message_id=$id",
                            "DELETE FROM messages WHERE id=$id",
                        })
                        {
                            using var cmd = c.CreateCommand();
                            cmd.CommandText = sql;
                            cmd.Parameters.AddWithValue("$id", key);
                            cmd.ExecuteNonQuery();
                        }
                    }
                    else if (f.seen != seen || f.flagged != flagged || f.answered != answered)
                    {
                        using var cmd = c.CreateCommand();
                        cmd.CommandText = "UPDATE messages SET seen=$s, flagged=$f, answered=$an WHERE id=$id";
                        cmd.Parameters.AddWithValue("$s", f.seen ? 1 : 0);
                        cmd.Parameters.AddWithValue("$f", f.flagged ? 1 : 0);
                        cmd.Parameters.AddWithValue("$an", f.answered ? 1 : 0);
                        cmd.Parameters.AddWithValue("$id", key);
                        cmd.ExecuteNonQuery();
                    }
                }
            });
        }

        // Fetch new messages: everything above the local high-water mark, or the last `initial` on first sync.
        var allUids = (await folder.SearchAsync(MailKit.Search.SearchQuery.All, ct)).OrderBy(u => u.Id).ToList();
        if (allUids.Count == 0)
        {
            _db.With(c =>
            {
                using var cmd = c.CreateCommand();
                cmd.CommandText = "UPDATE folders SET uidvalidity=$v, highest_uid=$h WHERE account_id=$a AND path=$p";
                cmd.Parameters.AddWithValue("$v", validity);
                cmd.Parameters.AddWithValue("$h", (long)highest);
                cmd.Parameters.AddWithValue("$a", a.Id);
                cmd.Parameters.AddWithValue("$p", path);
                cmd.ExecuteNonQuery();
            });
            return result;
        }
        uint start;
        if (highest > 0) start = highest + 1;
        else
        {
            var idx = Math.Max(0, allUids.Count - initial);
            start = allUids[idx].Id;
        }
        var fresh = allUids.Where(u => u.Id >= start && (highest == 0 || u.Id > highest)).ToList();
        if (fresh.Count > 0)
        {
            // Flags for the whole fresh range in one round trip.
            var flagRows = await folder.FetchAsync(fresh, MessageSummaryItems.Flags, ct);
            var flagMap = new Dictionary<uint, MessageFlags>();
            foreach (var row in flagRows)
                flagMap[row.UniqueId.Id] = row.Flags ?? MessageFlags.None;

            // Batch-download whole messages in a single IMAP command — one roundtrip for
            // the folder instead of one per message. This was the sync-speed bottleneck:
            // 300 inbox messages meant 300 serial roundtrips to gmail.
            await ((MailKit.Net.Imap.ImapFolder)folder).GetStreamsAsync(fresh, async (fdr, index, uid, stream, cancel) =>
            {
                try
                {
                    using var ms = new MemoryStream();
                    await stream.CopyToAsync(ms, cancel);
                    var raw = ms.ToArray();
                    var parsed = MessageParser.Parse(raw, PostFoldDb.Now());
                    if (parsed is null) return;
                    var flags = flagMap.TryGetValue(uid.Id, out var fl) ? fl : MessageFlags.None;
                    var nm = MailStore.StoreMessage(
                        _db, a.Id, path, uid.Id, parsed, raw.Length,
                        flags.HasFlag(MessageFlags.Seen), flags.HasFlag(MessageFlags.Flagged),
                        flags.HasFlag(MessageFlags.Answered), flags.HasFlag(MessageFlags.Draft));
                    if (nm is { Id.Length: > 0 }) result.NewUnread.Add(nm);
                    result.Added++;
                }
                catch (Exception)
                {
                    // one bad message must not kill the whole sync
                }
            }, ct);
            // advance the watermark only over the contiguous stored prefix — a message that
            // failed to download/parse must be retried next sync, not skipped forever
            var storedUids = new HashSet<uint>();
            _db.With(c =>
            {
                foreach (var u in fresh)
                {
                    using var cmd = c.CreateCommand();
                    cmd.CommandText = "SELECT 1 FROM messages WHERE account_id=$a AND folder=$p AND uid=$u";
                    cmd.Parameters.AddWithValue("$a", a.Id);
                    cmd.Parameters.AddWithValue("$p", path);
                    cmd.Parameters.AddWithValue("$u", (long)u.Id);
                    if (cmd.ExecuteScalar() != null) storedUids.Add(u.Id);
                }
                return 0;
            });
            foreach (var u in fresh.OrderBy(x => x.Id))
            {
                if (!storedUids.Contains(u.Id)) break;
                highest = Math.Max(highest, u.Id);
            }
        }

        _db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "UPDATE folders SET uidvalidity=$v, highest_uid=$h WHERE account_id=$a AND path=$p";
            cmd.Parameters.AddWithValue("$v", validity);
            cmd.Parameters.AddWithValue("$h", (long)highest);
            cmd.Parameters.AddWithValue("$a", a.Id);
            cmd.Parameters.AddWithValue("$p", path);
            cmd.ExecuteNonQuery();
        });
        return result;
    }

    /// <summary>Human-readable sync progress ("syncing INBOX", "done INBOX: +300") — drives the status line.</summary>
    public static event Action<string>? Progress;

    private static void Log(string line)
    {
        try { Progress?.Invoke(line); } catch { /* listeners must never break sync */ }
        try
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PostFold");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "sync.log"), $"{DateTime.Now:HH:mm:ss.fff} {line}\n");
        }
        catch { /* logging must never break sync */ }
    }

    // ---------- actions ----------

    /// <summary>Move messages on the server: IMAP MOVE when available, copy+delete fallback.</summary>
    public async Task<MailKit.UniqueIdMap?> MoveAsync(Account a, string folder, IReadOnlyList<long> uids, string targetPath, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { return await MoveCoreAsync(a, folder, uids, targetPath, ct); }
        finally { _gate.Release(); }
    }

    private async Task<MailKit.UniqueIdMap?> MoveCoreAsync(Account a, string folder, IReadOnlyList<long> uids, string targetPath, CancellationToken ct = default)
    {
        var client = await SessionAsync(a, ct);
        var src = await client.GetFolderAsync(folder, ct);
        await src.OpenAsync(MailKit.FolderAccess.ReadWrite, ct);
        var ids = new MailKit.UniqueIdSet();
        foreach (var u in uids) ids.Add(new MailKit.UniqueId((uint)u));
        var dst = await client.GetFolderAsync(targetPath, ct);
        try
        {
            return await src.MoveToAsync(ids, dst, ct);
        }
        catch (NotSupportedException)
        {
            var map = await src.CopyToAsync(ids, dst, ct);
            await src.AddFlagsAsync(ids, MailKit.MessageFlags.Deleted, true, ct);
            await src.ExpungeAsync(ids, ct);
            return map;
        }
    }

    /// <summary>Set or clear the \Seen flag for messages in a folder.</summary>
    public async Task SetSeenAsync(Account a, string folder, IReadOnlyList<long> uids, bool seen, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try { await SetSeenCoreAsync(a, folder, uids, seen, ct); }
        finally { _gate.Release(); }
    }

    private async Task SetSeenCoreAsync(Account a, string folder, IReadOnlyList<long> uids, bool seen, CancellationToken ct = default)
    {
        var client = await SessionAsync(a, ct);
        var src = await client.GetFolderAsync(folder, ct);
        await src.OpenAsync(MailKit.FolderAccess.ReadWrite, ct);
        var ids = new MailKit.UniqueIdSet();
        foreach (var u in uids) ids.Add(new MailKit.UniqueId((uint)u));
        if (seen) await src.AddFlagsAsync(ids, MailKit.MessageFlags.Seen, true, ct);
        else await src.RemoveFlagsAsync(ids, MailKit.MessageFlags.Seen, true, ct);
    }

    // ---------- orchestration ----------

    /// <summary>Full account sync: folders, inbox, then every other selectable folder — port of sync_account.</summary>
    public async Task SyncAccountAsync(Account a, bool full, CancellationToken ct = default)
    {
        await SyncFoldersAsync(a, ct);
        var folders = FolderList(a.Id);
        var inbox = folders.FirstOrDefault(f => f.Role == "inbox");
        if (inbox != null)
        {
            try
            {
                Log($"sync {inbox.Path} (inbox)");
                var r = await SyncFolderAsync(a, inbox.Path, 300, ct);
                Log($"done {inbox.Path}: +{r.Added}");
            }
            catch (Exception ex)
            {
                Log($"FAIL inbox: {ex.GetType().Name}: {ex.Message}");
            }
        }
        if (full)
        {
            // role folders first (sent/drafts/trash are core views), user labels last.
            var ordered = folders
                .Where(f => f.Selectable && f.Role is not ("inbox" or "all" or "flagged"))
                .OrderByDescending(f => f.Role.Length > 0)
                .ThenBy(f => f.Path);
            foreach (var f in ordered)
            {
                var limit = f.Role is "junk" or "trash" ? 30 : f.Role.Length > 0 ? 150 : 40;
                try
                {
                    Log($"sync {f.Path} (limit {limit})");
                    var r = await SyncFolderAsync(a, f.Path, limit, ct);
                    Log($"done {f.Path}: +{r.Added}");
                }
                catch (Exception ex)
                {
                    // a folder that fails must not stop the rest — but it must not be silent either
                    Log($"FAIL {f.Path}: {ex.GetType().Name}: {ex.Message}");
                }
            }
        }
    }

    public List<FolderInfo> FolderList(string accountId) => _db.With(c =>
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT path, name, role, delim, uidvalidity, highest_uid, selectable FROM folders WHERE account_id=$a";
        cmd.Parameters.AddWithValue("$a", accountId);
        using var r = cmd.ExecuteReader();
        var list = new List<FolderInfo>();
        while (r.Read())
        {
            list.Add(new FolderInfo
            {
                AccountId = accountId,
                Path = r.GetString(0),
                Name = r.GetString(1),
                Role = r.GetString(2),
                Delim = r.GetString(3),
                UidValidity = r.GetInt64(4),
                HighestUid = r.GetInt64(5),
                Selectable = r.GetInt32(6) != 0,
            });
        }
        return list;
    });
}
