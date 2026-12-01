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

/// <summary>Google desktop-OAuth client, embedded as a resource (installed-app clients are public by design).</summary>
public static class GoogleClient
{
    private static (string id, string secret)? _creds;

    public static (string id, string secret) Creds => _creds ??= Load();

    private static (string, string) Load()
    {
        var asm = typeof(GoogleClient).Assembly;
        var name = asm.GetManifestResourceNames().FirstOrDefault(n => n.EndsWith("google_oauth_client.json"))
            ?? throw new InvalidOperationException("Google OAuth client resource missing.");
        using var stream = asm.GetManifestResourceStream(name)!;
        using var doc = System.Text.Json.JsonDocument.Parse(stream);
        var root = doc.RootElement.TryGetProperty("installed", out var inst) ? inst : doc.RootElement;
        return (root.GetProperty("client_id").GetString() ?? "", root.GetProperty("client_secret").GetString() ?? "");
    }
}

/// <summary>Access tokens for OAuth accounts: cached until near expiry, refreshed from the vault-stored refresh token.</summary>
public static class OAuthTokens
{
    private static readonly Dictionary<string, (string token, long expiresAt)> Cache = new();

    public static async Task<string> AccessTokenAsync(string accountId)
    {
        lock (Cache)
        {
            if (Cache.TryGetValue(accountId, out var entry) && entry.expiresAt > DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60)
                return entry.token;
        }
        var refresh = SecretStore.Get(accountId + ":refresh")
            ?? throw new InvalidOperationException("Sign-in expired. Remove and re-add this account.");
        var (id, secret) = GoogleClient.Creds;
        var (token, expiresAt) = await PostFold.Core.OAuth.GoogleAuth.RefreshAccessTokenAsync(id, secret, refresh);
        lock (Cache) Cache[accountId] = (token, expiresAt);
        return token;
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
        _syncs.TryGetValue(accountId, out var s) ? s : _syncs[accountId] = new ImapSync(Db, CredentialFor);

    /// <summary>OAuth accounts authenticate with a fresh access token; password accounts use the vault secret.</summary>
    public static async Task<string> CredentialFor(PostFold.Core.Accounts.Account a) =>
        a.Auth == "oauth" ? await OAuthTokens.AccessTokenAsync(a.Id) : SecretStore.Get(a.Id) ?? "";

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
