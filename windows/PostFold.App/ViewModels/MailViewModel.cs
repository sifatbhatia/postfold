using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using PostFold.Core.Accounts;
using PostFold.Core.Mail;
using PostFold_App.Models;
using PostFold_App.Services;

namespace PostFold_App.ViewModels;

public partial class MailViewModel : ObservableObject
{
    private readonly List<ThreadEntry> _threads = [];
    private int _generation;
    private CancellationTokenSource? _searchDebounce;

    public ObservableCollection<SidebarEntry> SidebarEntries { get; } = [];
    public ObservableCollection<MailListEntry> Entries { get; } = [];
    public ObservableCollection<MessageEntry> Messages { get; } = [];

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasAccounts))]
    [NotifyPropertyChangedFor(nameof(ShowOnboarding))]
    [NotifyPropertyChangedFor(nameof(ShowMail))]
    private bool _loaded;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasStatus))]
    private string _status = "";

    [ObservableProperty]
    private bool _syncing;

    [ObservableProperty]
    private string _query = "";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasSelection))]
    [NotifyPropertyChangedFor(nameof(ShowReading))]
    [NotifyPropertyChangedFor(nameof(ShowEmpty))]
    [NotifyPropertyChangedFor(nameof(ShowThread))]
    private ThreadEntry? _selected;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowReading))]
    [NotifyPropertyChangedFor(nameof(ShowEmpty))]
    [NotifyPropertyChangedFor(nameof(ShowThread))]
    [NotifyPropertyChangedFor(nameof(CanSend))]
    private bool _composing;

    [ObservableProperty]
    private string _subject = "";

    // ----- compose -----
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSend))]
    private string _composeTo = "";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSend))]
    private string _composeSubject = "";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSend))]
    private string _composeBody = "";
    [ObservableProperty]
    private string _composeStatus = "";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSend))]
    private bool _sending;
    private string? _replyToMessageId;
    private string? _replyReferences;

    private string _activeFolderRole = "inbox";

    public MailViewModel()
    {
        var lastRefresh = DateTimeOffset.MinValue;
        PostFold.Core.Mail.ImapSync.Progress += line =>
        {
            // progressive paint: refresh the list as each folder lands, debounced —
            // mail appears piece by piece instead of all at once at the end
            if (line.StartsWith("done") && DateTimeOffset.Now - lastRefresh > TimeSpan.FromSeconds(4))
            {
                lastRefresh = DateTimeOffset.Now;
                App.DispatcherQueue.TryEnqueue(() =>
                {
                    RebuildSidebar();
                    RefreshThreads();
                });
            }
            if (!line.StartsWith("sync ")) return;
            // "sync [Gmail]/Sent Mail (limit 150)" -> "syncing sent mail"
            var folder = line[5..].Split(" (")[0];
            var name = folder.Replace("[Gmail]/", "").Replace("INBOX", "inbox").ToLowerInvariant();
            App.DispatcherQueue.TryEnqueue(() => Status = $"syncing {name}…");
        };
    }

    public bool HasAccounts => Loaded && AccountStore.All(AppServices.Db).Count > 0;
    public bool ShowOnboarding => Loaded && !HasAccounts;
    public bool ShowMail => Loaded && HasAccounts;
    public bool HasSelection => Selected is not null;
    public bool ShowReading => HasSelection || Composing;
    public bool ShowThread => HasSelection && !Composing;
    public bool ShowEmpty => !HasSelection && !Composing;
    public bool HasStatus => Status.Length > 0;
    public bool CanSend => ComposeTo.Contains('@') && (ComposeBody.Length > 0 || ComposeSubject.Length > 0) && !Sending;

    partial void OnStatusChanged(string value) => OnPropertyChanged(nameof(HasStatus));
    partial void OnSelectedChanged(ThreadEntry? value)
    {
        OnPropertyChanged(nameof(HasSelection));
        OnPropertyChanged(nameof(ShowReading));
        OnPropertyChanged(nameof(ShowEmpty));
        foreach (var t in _threads) t.Active = t == value;
        Subject = value?.Subject ?? "";
        Messages.Clear();
        if (value is null) return;
        Composing = false;
        foreach (var m in MailStore.GetThread(AppServices.Db, value.Row.AccountId, value.Row.ThreadId))
            Messages.Add(new MessageEntry(m));
    }

    partial void OnQueryChanged(string value)
    {
        _searchDebounce?.Cancel();
        _searchDebounce = new CancellationTokenSource();
        var token = _searchDebounce.Token;
        _ = Task.Delay(250, token).ContinueWith(t =>
        {
            if (!t.IsCanceled) App.DispatcherQueue.TryEnqueue(RefreshThreads);
        }, TaskScheduler.Default);
    }

    // ----- sidebar: accounts, folders, sections -----

    public void RebuildSidebar()
    {
        var desired = new List<SidebarEntry>();
        var accounts = AccountStore.All(AppServices.Db);
        foreach (var a in accounts)
        {
            desired.Add(new SidebarHeading(a.Email));
            foreach (var f in FolderRows(a.Id))
                desired.Add(f);
        }
        desired.Add(new SidebarHeading("sections"));
        desired.Add(new SidebarRow("section:calendar", "calendar", null));
        desired.Add(new SidebarRow("section:tasks", "tasks", null));
        desired.Add(new SidebarRow("section:notes", "notes", null));

        for (var i = 0; i < desired.Count; i++)
        {
            if (i < SidebarEntries.Count)
            {
                if (!SameEntry(SidebarEntries[i], desired[i])) SidebarEntries[i] = desired[i];
            }
            else SidebarEntries.Add(desired[i]);
        }
        while (SidebarEntries.Count > desired.Count) SidebarEntries.RemoveAt(SidebarEntries.Count - 1);
        MarkActiveFolder();
    }

    private static bool SameEntry(SidebarEntry a, SidebarEntry b) => a switch
    {
        SidebarHeading ha => b is SidebarHeading hb && ha.Label == hb.Label,
        SidebarRow ra => b is SidebarRow rb && ra.Id == rb.Id && ra.Title == rb.Title && ra.Meta == rb.Meta,
        _ => false,
    };

    private List<SidebarRow> FolderRows(string accountId)
    {
        var rows = new List<SidebarRow>();
        AppServices.Db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT path, name, role FROM folders WHERE account_id = $a AND selectable = 1 ORDER BY CASE role WHEN 'inbox' THEN 0 WHEN 'drafts' THEN 1 WHEN 'sent' THEN 2 WHEN 'archive' THEN 3 WHEN 'spam' THEN 4 WHEN 'trash' THEN 5 ELSE 6 END, name";
            cmd.Parameters.AddWithValue("$a", accountId);
            using var r = cmd.ExecuteReader();
            var seenRoles = new HashSet<string>();
            while (r.Read())
            {
                var role = r.GetString(2);
                // gmail exposes both [Gmail]/Drafts and a user-visible Drafts-like copy —
                // standard roles appear once, first wins (inbox/ordering already applied).
                if (role.Length > 0 && !seenRoles.Add(role)) continue;
                var label = role.Length > 0 ? role : r.GetString(1);
                rows.Add(new SidebarRow($"folder:{accountId}:{r.GetString(0)}", label.ToLowerInvariant(), null));
            }
        });
        return rows;
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasActiveSection))]
    private string? _activeSection;

    public bool HasActiveSection => ActiveSection is not null;

    public void SelectSidebar(SidebarRow row)
    {
        if (row.Id.StartsWith("folder:"))
        {
            ActiveSection = null;
            var parts = row.Id.Split(':', 3);
            SelectFolder(parts[2]);
        }
        else if (row.Id.StartsWith("section:"))
        {
            ActiveSection = row.Id["section:".Length..];
            foreach (var e in SidebarEntries)
                if (e is SidebarRow r) r.Active = ReferenceEquals(r, row);
        }
    }

    private string? _activeFolderPath;

    public void SelectFolder(string path)
    {
        var role = RoleForPath(path);
        _activeFolderRole = role ?? path;
        _activeFolderPath = path;
        MarkActiveFolder();
        RefreshThreads();
    }

    private void MarkActiveFolder()
    {
        foreach (var e in SidebarEntries)
        {
            if (e is SidebarRow sr && sr.Id.StartsWith("section:")) sr.Active = false;
            if (e is not SidebarRow r || !r.Id.StartsWith("folder:")) continue;
            var path = r.Id.Split(':', 3)[2];
            r.Active = (RoleForPath(path) ?? path) == _activeFolderRole;
        }
    }

    private string? RoleForPath(string path)
    {
        string? role = null;
        AppServices.Db.With(c =>
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT role FROM folders WHERE path = $p LIMIT 1";
            cmd.Parameters.AddWithValue("$p", path);
            role = cmd.ExecuteScalar() as string;
        });
        return string.IsNullOrEmpty(role) ? null : role;
    }

    // ----- thread list: diffed, flicker-free -----

    private static string GroupFor(long unixSeconds)
    {
        var date = DateTimeOffset.FromUnixTimeSeconds(unixSeconds).LocalDateTime.Date;
        var days = (DateTime.Today - date).Days;
        if (days <= 0) return "Today";
        if (days == 1) return "Yesterday";
        if (days < 8) return "Previous 7 days";
        return date.Year == DateTime.Today.Year ? date.ToString("MMMM") : date.ToString("MMMM yyyy");
    }

    public void RefreshThreads()
    {
        var generation = ++_generation;
        List<ThreadRow> rows;
        try
        {
            // Folder views query by exact path — passing a label path as a role matches
            // nothing, which is why every view except inbox came up empty.
            var search = Query.Trim() is { Length: > 0 } s ? s : null;
            var q = _activeFolderPath is { } path
                ? new ListQuery(Folder: path, Search: search, Limit: 200)
                : new ListQuery(Role: _activeFolderRole, Search: search, Limit: 200);
            rows = MailStore.ListThreads(AppServices.Db, q);
        }
        catch
        {
            rows = [];
        }
        if (generation != _generation) return;

        // Reuse row objects already on screen when nothing visible changed — the diff below
        // then leaves them untouched and the list does not redraw.
        var existing = new Dictionary<string, ThreadEntry>();
        foreach (var t in _threads) existing.TryAdd(t.Id, t);
        var fresh = rows.Select(r =>
        {
            var e = new ThreadEntry(r);
            return existing.TryGetValue(e.Id, out var old) && old.SameContent(e) ? old : e;
        }).ToList();

        _threads.Clear();
        _threads.AddRange(fresh);

        // Rebuild with day headers, changing only what differs.
        var desired = new List<MailListEntry>();
        string? last = null;
        foreach (var t in _threads)
        {
            var group = GroupFor(t.Date);
            if (group != last)
            {
                desired.Add(new MailDayHeader(group));
                last = group;
            }
            desired.Add(t);
        }
        for (var i = 0; i < desired.Count; i++)
        {
            if (i < Entries.Count)
            {
                if (!SameMailEntry(Entries[i], desired[i])) Entries[i] = desired[i];
            }
            else Entries.Add(desired[i]);
        }
        while (Entries.Count > desired.Count) Entries.RemoveAt(Entries.Count - 1);

        // Keep the selection object identity stable across refreshes.
        if (_selected is not null)
        {
            var stillThere = _threads.FirstOrDefault(t => t.Id == _selected.Id);
            if (stillThere is not null && !ReferenceEquals(stillThere, _selected))
            {
                var wasSelected = _selected;
                _selected = stillThere;
                OnPropertyChanged(nameof(Selected));
                foreach (var t in _threads) t.Active = t == stillThere;
            }
        }
    }

    private static bool SameMailEntry(MailListEntry a, MailListEntry b) => a switch
    {
        MailDayHeader ha => b is MailDayHeader hb && ha.Label == hb.Label,
        _ => ReferenceEquals(a, b),
    };

    // ----- lifecycle -----

    [RelayCommand]
    private void Archive()
    {
        if (Selected == null) return;
        var row = Selected;
        _ = Task.Run(() => MoveMessages(row, "archive"));
        RemoveThreadFromList(row);
    }

    [RelayCommand]
    private void Delete()
    {
        if (Selected == null) return;
        var row = Selected;
        _ = Task.Run(() => MoveMessages(row, "trash"));
        RemoveThreadFromList(row);
    }

    private void RemoveThreadFromList(ThreadEntry row)
    {
        App.DispatcherQueue.TryEnqueue(() =>
        {
            Entries.Remove(row);
            if (Selected == row)
            {
                Selected = null;
                Messages.Clear();
            }
        });
    }

    private async Task MoveMessages(ThreadEntry row, string targetRole)
    {
        // Prefer the copies in the folder the user is viewing; fall back to inbox copies.
        var all = new List<(string folder, long uid)>();
        foreach (var id in row.Row.Ids)
        {
            var parts = id.Split(':');
            if (parts.Length < 3) continue;
            if (!long.TryParse(parts[^1], out var uid)) continue;
            var folder = string.Join(':', parts.Skip(1).Take(parts.Length - 2));
            all.Add((folder, uid));
        }
        var accountId = row.Row.AccountId;
        var targets = all.Where(t => t.folder == _activeFolderPath).ToList();
        if (targets.Count == 0 && _activeFolderPath != null)
            targets = all.Where(t => t.folder != _activeFolderPath && RoleForPath(t.folder) == null && t.folder == _activeFolderPath).ToList();
        if (targets.Count == 0)
            targets = all.Where(t => RoleForPath(t.folder) == "inbox").ToList();
        if (targets.Count == 0) targets = all;
        if (targets.Count == 0) return;

        var folders = AppServices.SyncFor(accountId).FolderList(accountId);
        var target = folders.FirstOrDefault(f => f.Role == targetRole)?.Path;
        if (target == null) return;
        targets = targets.Where(t => t.folder != target).ToList();
        if (targets.Count == 0) return;

        var account = AccountStore.All(AppServices.Db).First(a => a.Id == accountId);
        foreach (var grp in targets.GroupBy(t => t.folder))
        {
            var uids = grp.Select(t => t.uid).ToList();
            try
            {
                // server first: the uid map tells us the true destination keys
                var map = await AppServices.SyncFor(accountId).MoveAsync(account, grp.Key, uids, target);
                var moves = new List<(long src, long dest)>();
                var unmapped = new List<long>();
                foreach (var uid in uids)
                {
                    var srcUid = new MailKit.UniqueId((uint)uid);
                    if (map != null && map.TryGetValue(srcUid, out var destUid))
                        moves.Add((uid, destUid.Id));
                    else
                        unmapped.Add(uid);
                }
                if (moves.Count > 0) MailStore.MoveLocal(AppServices.Db, accountId, grp.Key, moves, target);
                if (unmapped.Count > 0) MailStore.DeleteLocal(AppServices.Db, accountId, grp.Key, unmapped);
            }
            catch
            {
                // server move failed — do nothing locally; the rows stay truthful and the user can retry
                App.DispatcherQueue.TryEnqueue(() => Status = "move failed — try again");
                return;
            }
        }
    }

    [RelayCommand]
    public async Task LoadAsync()
    {
        RebuildSidebar();
        RefreshThreads();
        Loaded = true;
        await SyncNowAsync(full: true);
        _ = Task.Run(async () =>
        {
            // incremental catch-up while the app is open — full:false keeps it cheap
            while (true)
            {
                await Task.Delay(TimeSpan.FromMinutes(3));
                // marshal back: SyncNowAsync mutates bound collections and must start on
                // the UI thread; its awaits capture the UI context so continuations
                // resume there too — the actual sync I/O is already pushed off-thread
                // inside SyncNowAsync via Task.Run
                App.DispatcherQueue.TryEnqueue(() => _ = SyncNowAsync(full: false));
            }
        });
    }

    [RelayCommand]
    public async Task SyncNowAsync(bool full = false)
    {
        if (Syncing) return;
        Syncing = true;
        Status = "syncing…";
        try
        {
            await Task.Run(() => AppServices.SyncAllAsync(full));
            RebuildSidebar();
            RefreshThreads();
            Status = "";
        }
        catch (Exception ex)
        {
            Status = ex.Message;
        }
        finally
        {
            Syncing = false;
        }
    }

    // ----- compose -----

    [RelayCommand]
    public void NewMessage()
    {
        _replyToMessageId = null;
        _replyReferences = null;
        ComposeTo = "";
        ComposeSubject = "";
        ComposeBody = "";
        ComposeStatus = "";
        Composing = true;
    }

    [RelayCommand]
    public void Reply()
    {
        var last = Messages.LastOrDefault();
        if (last is null) return;
        _replyToMessageId = last.Msg.MessageId.Length > 0 ? last.Msg.MessageId : null;
        _replyReferences = $"{last.Msg.Refs} {last.Msg.MessageId}".Trim();
        ComposeTo = last.Msg.ReplyTo.Length > 0 ? last.Msg.ReplyTo : last.Msg.FromAddr;
        var subject = Selected?.Row.Subject ?? "";
        ComposeSubject = subject.StartsWith("Re:", StringComparison.OrdinalIgnoreCase) ? subject : $"Re: {subject}";
        ComposeBody = "";
        ComposeStatus = "";
        Composing = true;
    }

    [RelayCommand]
    public async Task SendAsync()
    {
        if (!CanSend) return;
        Sending = true;
        ComposeStatus = "sending…";
        try
        {
            var account = AccountStore.All(AppServices.Db).FirstOrDefault();
            if (account is null) throw new InvalidOperationException("No account configured.");
            var password = await AppServices.CredentialFor(account);
            var to = ComposeTo.Split(',', ';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(a => new Addr("", a)).ToList();
            var msg = SmtpSender.BuildMessage(account, to, ComposeSubject, ComposeBody,
                inReplyTo: _replyToMessageId, references: _replyReferences);
            await Task.Run(() => SmtpSender.SendAsync(account, password, msg));
            Composing = false;
            ComposeStatus = "";
            Status = "sent";
            _ = Task.Delay(2500).ContinueWith(_ => App.DispatcherQueue.TryEnqueue(() => { if (Status == "sent") Status = ""; }));
        }
        catch (Exception ex)
        {
            ComposeStatus = ex.InnerException?.Message ?? ex.Message;
        }
        finally
        {
            Sending = false;
        }
    }

    [RelayCommand]
    public void DiscardCompose()
    {
        Composing = false;
        ComposeStatus = "";
    }

    // ----- onboarding form -----

    [ObservableProperty]
    private string _formEmail = "";
    [ObservableProperty]
    private string _formPassword = "";
    [ObservableProperty]
    private string _formImapHost = "";
    public string FormImapPortText { get; set; } = "993";
    [ObservableProperty]
    private string _formSmtpHost = "";
    public string FormSmtpPortText { get; set; } = "465";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasFormError))]
    private string _formError = "";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(FormNotBusy))]
    private bool _formBusy;

    public bool FormNotBusy => !FormBusy;

    public bool HasFormError => FormError.Length > 0;

    [RelayCommand]
    public async Task GoogleSignInAsync()
    {
        FormError = "";
        FormBusy = true;
        try
        {
            var (id, secret) = GoogleClient.Creds;
            var auth = await PostFold.Core.OAuth.GoogleAuth.AuthorizeAsync(id, secret, url =>
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true }));
            if (string.IsNullOrEmpty(auth.Email))
                throw new InvalidOperationException("Google didn't return an email address.");

            var acct = new Account
            {
                Id = Guid.NewGuid().ToString("N")[..12],
                Email = auth.Email,
                Name = auth.Name,
                ImapHost = "imap.gmail.com",
                ImapPort = 993,
                ImapSecurity = "ssl",
                SmtpHost = "smtp.gmail.com",
                SmtpPort = 465,
                SmtpSecurity = "ssl",
                Auth = "oauth",
            };
            // The refresh token must be in the vault before anything tries to sync.
            SecretStore.Save(acct.Id + ":refresh", auth.RefreshToken);
            using var probe = new ImapSync(AppServices.Db, AppServices.CredentialFor);
            await probe.SyncFoldersAsync(acct);

            AccountStore.Save(AppServices.Db, acct);
            OnPropertyChanged(nameof(HasAccounts));
            OnPropertyChanged(nameof(ShowOnboarding));
            OnPropertyChanged(nameof(ShowMail));
            RebuildSidebar();

            // First paint fast: inbox only, then the multi-minute tail in the background.
            // Awaiting the full sync here is what left users staring at nothing for minutes.
            Status = "syncing inbox…";
            try
            {
                await Task.Run(() => AppServices.SyncFor(acct.Id).SyncFolderAsync(acct, "INBOX", 300));
            }
            catch { /* the full sync retries */ }
            RebuildSidebar();
            RefreshThreads();
            App.DispatcherQueue.TryEnqueue(() => _ = SyncNowAsync(full: true));
        }
        catch (Exception ex)
        {
            FormError = ex.InnerException?.Message ?? ex.Message;
        }
        finally
        {
            FormBusy = false;
        }
    }

    private int acct_imap_port() => int.TryParse(FormImapPortText, out var p) ? p : 993;
    private int acct_smtp_port() => int.TryParse(FormSmtpPortText, out var p) ? p : 465;

    [RelayCommand]
    public async Task AddAccountAsync()
    {
        FormError = "";
        if (string.IsNullOrWhiteSpace(FormEmail) || !FormEmail.Contains('@'))
        {
            FormError = "Enter an email address.";
            return;
        }
        FormBusy = true;
        try
        {
            var acct = new Account
            {
                Id = Guid.NewGuid().ToString("N")[..12],
                Email = FormEmail.Trim(),
                ImapHost = FormImapHost.Trim(),
                ImapPort = int.TryParse(FormImapPortText, out var ip) ? ip : 993,
                ImapSecurity = acct_imap_port() is 993 or 995 ? "ssl" : acct_imap_port() is 3143 ? "plain" : "starttls",
                SmtpHost = FormSmtpHost.Trim(),
                SmtpPort = int.TryParse(FormSmtpPortText, out var sp) ? sp : 465,
                SmtpSecurity = acct_smtp_port() is 465 ? "ssl" : acct_smtp_port() is 3025 ? "plain" : "starttls",
                Auth = "password",
                AllowInsecure = acct_imap_port() is 3143,
            };
            // Verify the login before saving anything.
            using var probe = new ImapSync(AppServices.Db, _ => Task.FromResult(FormPassword));
            await probe.SyncFoldersAsync(acct);

            AccountStore.Save(AppServices.Db, acct);
            SecretStore.Save(acct.Id, FormPassword);
            OnPropertyChanged(nameof(HasAccounts));
            OnPropertyChanged(nameof(ShowOnboarding));
            OnPropertyChanged(nameof(ShowMail));
            RebuildSidebar();
            await SyncNowAsync(full: true);
        }
        catch (Exception ex)
        {
            FormError = ex.InnerException?.Message ?? ex.Message;
        }
        finally
        {
            FormBusy = false;
        }
    }
}
