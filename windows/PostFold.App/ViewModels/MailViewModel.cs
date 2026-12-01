using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using PostFold.Core.Accounts;
using PostFold.Core.Mail;
using PostFold_App.Services;

namespace PostFold_App.ViewModels;

public partial class MailViewModel : ObservableObject
{
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasAccounts))]
    [NotifyPropertyChangedFor(nameof(ShowOnboarding))]
    private bool _loaded;

    [ObservableProperty]
    private bool _syncing;

    [ObservableProperty]
    private string _status = "";

    [ObservableProperty]
    private ThreadRow? _selected;

    public ObservableCollection<ThreadRow> Threads { get; } = [];
    public ObservableCollection<MailMessage> Messages { get; } = [];

    public bool HasAccounts => Loaded && AccountStore.All(AppServices.Db).Count > 0;
    public bool HasSelection => Selected is not null;
    public bool HasFormError => FormError.Length > 0;
    public bool ShowOnboarding => Loaded && !HasAccounts;

    partial void OnSelectedChanged(ThreadRow? value)
    {
        OnPropertyChanged(nameof(HasSelection));
        Messages.Clear();
        if (value is null) return;
        foreach (var m in MailStore.GetThread(AppServices.Db, value.AccountId, value.ThreadId))
            Messages.Add(m);
    }

    [RelayCommand]
    public async Task LoadAsync()
    {
        RefreshThreads();
        Loaded = true;
        await SyncNowAsync(full: true);
    }

    public void RefreshThreads()
    {
        var rows = MailStore.ListThreads(AppServices.Db, new ListQuery(Role: "inbox", Limit: 120));
        // Preserve selection across refreshes.
        var selId = _selected?.Id;
        Threads.Clear();
        foreach (var r in rows) Threads.Add(r);
        if (selId != null) Selected = Threads.FirstOrDefault(t => t.Id == selId);
    }

    [RelayCommand]
    public async Task SyncNowAsync(bool full = false)
    {
        if (Syncing) return;
        Syncing = true;
        Status = "Syncing…";
        try
        {
            await Task.Run(() => AppServices.SyncAllAsync(full));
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

    [RelayCommand]
    private void RemoveTestAccounts() { }

    // ----- onboarding form -----
    [ObservableProperty]
    private string _formEmail = "";
    [ObservableProperty]
    private string _formPassword = "";
    [ObservableProperty]
    private string _formImapHost = "";
    [ObservableProperty]
    private double _formImapPort = 993;
    [ObservableProperty]
    private string _formSmtpHost = "";
    [ObservableProperty]
    private double _formSmtpPort = 465;
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasFormError))]
    private string _formError = "";
    [ObservableProperty]
    private bool _formBusy;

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
                ImapPort = (int)FormImapPort,
                ImapSecurity = (int)FormImapPort is 993 or 995 ? "ssl" : (int)FormImapPort is 143 or 3143 ? "plain" : "starttls",
                SmtpHost = FormSmtpHost.Trim(),
                SmtpPort = (int)FormSmtpPort,
                SmtpSecurity = (int)FormSmtpPort is 465 ? "ssl" : (int)FormSmtpPort is 25 or 3025 ? "plain" : "starttls",
                Auth = "password",
                AllowInsecure = (int)FormImapPort is 143 or 3143,
            };
            // Verify the login before saving anything.
            using var probe = new ImapSync(AppServices.Db, _ => Task.FromResult(FormPassword));
            await probe.SyncFoldersAsync(acct);

            AccountStore.Save(AppServices.Db, acct);
            SecretStore.Save(acct.Id, FormPassword);
            OnPropertyChanged(nameof(HasAccounts));
            OnPropertyChanged(nameof(ShowOnboarding));
            Status = "Account added — syncing…";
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
