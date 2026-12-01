using PostFold.Core.Accounts;
using PostFold.Core.Mail;
using PostFold.Core.Storage;
using Windows.Security.Credentials;

namespace PostFold_App.Services;

/// <summary>Windows Credential Manager-backed secret store (PasswordVault — packaged-app safe).</summary>
public static class SecretStore
{
    private const string Resource = "PostFold";

    public static void Save(string accountId, string secret)
    {
        var vault = new PasswordVault();
        Remove(accountId);
        vault.Add(new PasswordCredential(Resource, accountId, secret));
    }

    public static string? Get(string accountId)
    {
        try
        {
            var vault = new PasswordVault();
            var cred = vault.Retrieve(Resource, accountId);
            cred.RetrievePassword();
            return cred.Password;
        }
        catch
        {
            return null;
        }
    }

    public static void Remove(string accountId)
    {
        try
        {
            var vault = new PasswordVault();
            vault.Remove(vault.Retrieve(Resource, accountId));
        }
        catch { /* not present */ }
    }
}

/// <summary>App-wide service locator: database, sync engines, credential plumbing.</summary>
public static class AppServices
{
    private static PostFoldDb? _db;
    private static readonly Dictionary<string, ImapSync> _syncs = new();

    public static PostFoldDb Db => _db ??= OpenDb();

    private static PostFoldDb OpenDb()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PostFold");
        Directory.CreateDirectory(dir);
        return PostFoldDb.Open(Path.Combine(dir, "postfold.db"));
    }

    public static ImapSync SyncFor(string accountId) =>
        _syncs.TryGetValue(accountId, out var s) ? s : _syncs[accountId] = new ImapSync(Db, a => Task.FromResult(SecretStore.Get(a.Id) ?? ""));

    /// <summary>Raised on the UI thread when a sync pass finishes for an account.</summary>
    public static event Action<string>? MailChanged;
    public static void RaiseMailChanged(string accountId) => MailChanged?.Invoke(accountId);

    public static async Task SyncAllAsync(bool full, CancellationToken ct = default)
    {
        foreach (var a in AccountStore.All(Db))
        {
            try
            {
                await SyncFor(a.Id).SyncAccountAsync(a, full, ct);
                App.DispatcherQueue.TryEnqueue(() => MailChanged?.Invoke(a.Id));
            }
            catch
            {
                // per-account failures surface later through the account UI; sync must continue
            }
        }
    }
}
