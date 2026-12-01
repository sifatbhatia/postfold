using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PostFold.Core.OAuth;

/// <summary>
/// Google sign-in with a loopback redirect, ported from the Rust oauth.rs:
/// PKCE, random-port TCP listener, token exchange with retry, id_token claims.
/// Browser opening is injected so this stays platform-free.
/// </summary>
public static class GoogleAuth
{
    public const string AuthUrl = "https://accounts.google.com/o/oauth2/v2/auth";
    public const string TokenUrl = "https://oauth2.googleapis.com/token";
    public const string Scopes = "https://mail.google.com/ openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks";

    public sealed record Authorized(string Email, string Name, string RefreshToken);

    private static string RandString(int n)
    {
        var bytes = RandomNumberGenerator.GetBytes(n);
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    /// <summary>Run the full consent flow. openUrl must launch the system browser.</summary>
    public static async Task<Authorized> AuthorizeAsync(
        string clientId, string clientSecret, Action<string> openUrl, CancellationToken ct = default)
    {
        using var listener = new TcpListener(IPAddress.Parse("127.0.0.1"), 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var redirect = $"http://127.0.0.1:{port}";

        var verifier = RandString(48);
        var challenge = Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)))
            .Replace('+', '-').Replace('/', '_').TrimEnd('=');
        var state = RandString(16);

        var url = AuthUrl +
            $"?client_id={Uri.EscapeDataString(clientId)}" +
            "&response_type=code" +
            $"&redirect_uri={Uri.EscapeDataString(redirect)}" +
            $"&scope={Uri.EscapeDataString(Scopes)}" +
            $"&state={state}" +
            $"&code_challenge={challenge}" +
            "&code_challenge_method=S256" +
            "&access_type=offline&prompt=consent";
        openUrl(url);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromMinutes(5));
        string code;
        while (true)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                throw new InvalidOperationException("Sign-in timed out.");
            }
            using (client)
            {
                var (q, respond) = await ReadRequestAsync(client, timeout.Token);
                if (q is null) continue;
                await respond(q);
                if (q.TryGetValue("error", out var err))
                    throw new InvalidOperationException($"{err}: {q.GetValueOrDefault("error_description", "")}");
                if (q.GetValueOrDefault("state") == state && q.TryGetValue("code", out var c))
                {
                    code = c;
                    break;
                }
            }
        }
        listener.Stop();

        var form = new Dictionary<string, string>
        {
            ["client_id"] = clientId,
            ["grant_type"] = "authorization_code",
            ["code"] = code,
            ["redirect_uri"] = redirect,
            ["code_verifier"] = verifier,
        };
        if (!string.IsNullOrEmpty(clientSecret)) form["client_secret"] = clientSecret;

        var tr = await PostTokenAsync(form, ct);
        var claims = tr.IdToken is { Length: > 0 } ? JwtClaims(tr.IdToken) : new Dictionary<string, string>();
        var email = claims.GetValueOrDefault("email", "");
        var name = claims.GetValueOrDefault("name", "");
        if (tr.RefreshToken is not { Length: > 0 })
            throw new InvalidOperationException("Google returned no refresh token — try removing PostFold's access in your Google account and signing in again.");
        return new Authorized(email, name, tr.RefreshToken);
    }

    /// <summary>Read one HTTP request's query parameters; respond with the sign-in result page.</summary>
    private static async Task<(Dictionary<string, string>? query, Func<Dictionary<string, string>, Task> respond)> ReadRequestAsync(TcpClient client, CancellationToken ct)
    {
        var stream = client.GetStream();
        var buf = new MemoryStream();
        var chunk = new byte[2048];
        using var readTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        readTimeout.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            while (buf.Length < 16384)
            {
                int n;
                try { n = await stream.ReadAsync(chunk, readTimeout.Token); }
                catch (OperationCanceledException) { return (null, _ => Task.CompletedTask); }
                if (n == 0) break;
                buf.Write(chunk, 0, n);
                if (buf.ToArray().AsSpan().IndexOf("\r\n\r\n"u8.ToArray()) >= 0) break;
            }
        }
        catch { return (null, _ => Task.CompletedTask); }

        var req = Encoding.UTF8.GetString(buf.ToArray());
        var firstLine = req.Split('\n').FirstOrDefault() ?? "";
        var path = firstLine.Split(' ').Skip(1).FirstOrDefault("/");
        var query = new Dictionary<string, string>();
        var qIndex = path.IndexOf('?');
        if (qIndex >= 0)
        {
            foreach (var pair in path[(qIndex + 1)..].Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                var eq = pair.IndexOf('=');
                if (eq > 0)
                    query[Uri.UnescapeDataString(pair[..eq])] = Uri.UnescapeDataString(pair[(eq + 1)..]);
            }
        }

        async Task Respond(Dictionary<string, string> q)
        {
            var (status, body) = q.GetValueOrDefault("state") is not null && q.ContainsKey("code")
                ? ("200 OK", "<h2>Signed in.</h2><p>You can close this tab and return to PostFold.</p>")
                : q.ContainsKey("error")
                    ? ("400 Bad Request", "<h2>Sign-in failed.</h2><p>Return to PostFold for details.</p>")
                    : ("404 Not Found", "");
            var html = $"<html><body style=\"font-family:system-ui;text-align:center;margin-top:20vh;background:#1A1918;color:#D6D3C8\">{body}</body></html>";
            var resp = $"HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {Encoding.UTF8.GetByteCount(html)}\r\nConnection: close\r\n\r\n{html}";
            try
            {
                await stream.WriteAsync(Encoding.UTF8.GetBytes(resp), ct);
                await stream.FlushAsync(ct);
            }
            catch { /* browser closed early */ }
        }

        return (query, Respond);
    }

    public sealed record TokenResponse(string AccessToken, string? RefreshToken, long ExpiresIn, string? IdToken);

    /// <summary>Exchange or refresh a token, retrying transient network failures.</summary>
    public static async Task<TokenResponse> PostTokenAsync(Dictionary<string, string> form, CancellationToken ct = default)
    {
        using var http = new HttpClient();
        Exception? last = null;
        for (var attempt = 0; attempt < 4; attempt++)
        {
            if (attempt > 0) await Task.Delay(2000, ct);
            try
            {
                using var resp = await http.PostAsync(TokenUrl, new FormUrlEncodedContent(form), ct);
                var text = await resp.Content.ReadAsStringAsync(ct);
                if (!resp.IsSuccessStatusCode)
                    throw new InvalidOperationException($"Google rejected the token exchange ({(int)resp.StatusCode}): {text[..Math.Min(text.Length, 300)]}");
                using var doc = JsonDocument.Parse(text);
                var root = doc.RootElement;
                return new TokenResponse(
                    root.GetProperty("access_token").GetString() ?? "",
                    root.TryGetProperty("refresh_token", out var rt) ? rt.GetString() : null,
                    root.TryGetProperty("expires_in", out var ex) ? ex.GetInt64() : 3000,
                    root.TryGetProperty("id_token", out var id) ? id.GetString() : null);
            }
            catch (HttpRequestException e) { last = e; }
            catch (TaskCanceledException e) when (!ct.IsCancellationRequested) { last = e; }
        }
        throw last ?? new InvalidOperationException("Token exchange failed.");
    }

    /// <summary>Refresh an access token for XOAUTH2. Returns token + unix expiry.</summary>
    public static async Task<(string token, long expiresAt)> RefreshAccessTokenAsync(
        string clientId, string clientSecret, string refreshToken, CancellationToken ct = default)
    {
        var form = new Dictionary<string, string>
        {
            ["client_id"] = clientId,
            ["grant_type"] = "refresh_token",
            ["refresh_token"] = refreshToken,
        };
        if (!string.IsNullOrEmpty(clientSecret)) form["client_secret"] = clientSecret;
        var tr = await PostTokenAsync(form, ct);
        return (tr.AccessToken, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + tr.ExpiresIn);
    }

    /// <summary>Unvalidated payload read of a JWT — the id_token comes straight from Google over TLS.</summary>
    public static Dictionary<string, string> JwtClaims(string jwt)
    {
        var result = new Dictionary<string, string>();
        var part = jwt.Split('.').Skip(1).FirstOrDefault();
        if (part is null) return result;
        try
        {
            var padded = part.Replace('-', '+').Replace('_', '/');
            padded = padded.PadRight(padded.Length + (4 - padded.Length % 4) % 4, '=');
            using var doc = JsonDocument.Parse(Convert.FromBase64String(padded));
            foreach (var p in doc.RootElement.EnumerateObject())
                if (p.Value.ValueKind == JsonValueKind.String)
                    result[p.Name] = p.Value.GetString() ?? "";
        }
        catch { /* malformed tokens yield no claims */ }
        return result;
    }
}
