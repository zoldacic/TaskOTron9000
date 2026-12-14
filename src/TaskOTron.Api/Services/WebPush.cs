using System.Buffers.Binary;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Services;

/// <summary>The server's VAPID key pair, base64url: public = 65-byte P-256 point, private = 32-byte scalar.</summary>
public sealed record VapidKeys(string PublicKey, string PrivateKey);

/// <summary>
/// Web Push without a library: VAPID signing (RFC 8292) and aes128gcm message encryption
/// (RFC 8188 / RFC 8291), all with .NET's own crypto.
/// </summary>
public static class WebPushCrypto
{
    private const int RecordSize = 4096;

    public static VapidKeys CreateKeys()
    {
        using var ec = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var p = ec.ExportParameters(true);
        return new(B64Url.Encode([0x04, .. p.Q.X!, .. p.Q.Y!]), B64Url.Encode(p.D!));
    }

    /// <summary>
    /// Encrypts <paramref name="payload"/> for one browser: the whole request body, header included.
    /// <paramref name="senderKey"/> and <paramref name="salt"/> are fresh per message; tests pass them in.
    /// </summary>
    public static byte[] Encrypt(byte[] payload, byte[] uaPublic, byte[] authSecret,
        ECDiffieHellman? senderKey = null, byte[]? salt = null)
    {
        using var own = senderKey is null ? ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256) : null;
        var asKey = senderKey ?? own!;
        salt ??= RandomNumberGenerator.GetBytes(16);
        var asPublic = PublicPoint(asKey);

        using var ua = ECDiffieHellman.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = Point(uaPublic) });
        var ecdhSecret = asKey.DeriveRawSecretAgreement(ua.PublicKey);

        var (cek, nonce) = Keys(ecdhSecret, authSecret, uaPublic, asPublic, salt);

        // One record: the payload, then the 0x02 "last record" delimiter, no padding.
        var plain = new byte[payload.Length + 1];
        payload.CopyTo(plain, 0);
        plain[^1] = 2;
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using (var gcm = new AesGcm(cek, 16)) gcm.Encrypt(nonce, plain, cipher, tag);

        // Header: salt(16) | record size(4) | key id length(1) | key id (the sender's public key).
        var body = new byte[16 + 4 + 1 + asPublic.Length + cipher.Length + tag.Length];
        salt.CopyTo(body, 0);
        BinaryPrimitives.WriteUInt32BigEndian(body.AsSpan(16), RecordSize);
        body[20] = (byte)asPublic.Length;
        asPublic.CopyTo(body, 21);
        cipher.CopyTo(body, 21 + asPublic.Length);
        tag.CopyTo(body, 21 + asPublic.Length + cipher.Length);
        return body;
    }

    /// <summary>The content key and nonce both sides derive (RFC 8291 section 3.4).</summary>
    public static (byte[] Cek, byte[] Nonce) Keys(byte[] ecdhSecret, byte[] authSecret, byte[] uaPublic, byte[] asPublic, byte[] salt)
    {
        var prkKey = HKDF.Extract(HashAlgorithmName.SHA256, ecdhSecret, authSecret);
        byte[] keyInfo = [.. "WebPush: info"u8, 0, .. uaPublic, .. asPublic];
        var ikm = HKDF.Expand(HashAlgorithmName.SHA256, prkKey, 32, keyInfo);
        var prk = HKDF.Extract(HashAlgorithmName.SHA256, ikm, salt);
        var cek = HKDF.Expand(HashAlgorithmName.SHA256, prk, 16, [.. "Content-Encoding: aes128gcm"u8, 0]);
        var nonce = HKDF.Expand(HashAlgorithmName.SHA256, prk, 12, [.. "Content-Encoding: nonce"u8, 0]);
        return (cek, nonce);
    }

    /// <summary>The Authorization header value for a push to <paramref name="endpoint"/>: "vapid t=…, k=…".</summary>
    public static string VapidAuthorization(string endpoint, VapidKeys keys, string subject, DateTimeOffset now)
    {
        var aud = new Uri(endpoint).GetLeftPart(UriPartial.Authority);
        var header = B64Url.Encode("""{"typ":"JWT","alg":"ES256"}"""u8.ToArray());
        var claims = B64Url.Encode(JsonSerializer.SerializeToUtf8Bytes(new Dictionary<string, object>
        {
            ["aud"] = aud,
            ["exp"] = now.AddHours(12).ToUnixTimeSeconds(),
            ["sub"] = subject,
        }));
        var unsigned = header + "." + claims;
        var pub = B64Url.Decode(keys.PublicKey);
        using var ec = ECDsa.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = Point(pub),
            D = B64Url.Decode(keys.PrivateKey),
        });
        // ECDsa.SignData gives r|s (IEEE P1363), the form JWT's ES256 wants.
        var sig = ec.SignData(Encoding.ASCII.GetBytes(unsigned), HashAlgorithmName.SHA256);
        return $"vapid t={unsigned}.{B64Url.Encode(sig)}, k={keys.PublicKey}";
    }

    public static byte[] PublicPoint(ECDiffieHellman key)
    {
        var p = key.ExportParameters(false);
        return [0x04, .. p.Q.X!, .. p.Q.Y!];
    }

    public static ECPoint Point(byte[] uncompressed)
    {
        if (uncompressed.Length != 65 || uncompressed[0] != 0x04)
            throw new ArgumentException("Expected a 65-byte uncompressed P-256 point.", nameof(uncompressed));
        return new ECPoint { X = uncompressed[1..33], Y = uncompressed[33..65] };
    }
}

public static class B64Url
{
    public static string Encode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static byte[] Decode(string s)
    {
        var b = s.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(b.PadRight(b.Length + (4 - b.Length % 4) % 4, '='));
    }
}

public enum PushOutcome { Sent, Gone, Failed }

/// <summary>Sends push messages, and keeps the VAPID keys and the list of subscribed browsers.</summary>
public sealed class PushSender(HttpClient http, ILogger<PushSender> log)
{
    // Push services want a contact in the VAPID token; a generic one, no personal address.
    private const string Subject = "mailto:alarms@taskotron.invalid";
    private const string PublicKeyName = "vapid.public";
    private const string PrivateKeyName = "vapid.private";

    /// <summary>The VAPID key pair, made and stored the first time it is needed.</summary>
    public static async Task<VapidKeys> KeysAsync(AppDbContext db, CancellationToken ct = default)
    {
        var rows = await db.AppSettings.Where(s => s.Key == PublicKeyName || s.Key == PrivateKeyName)
            .ToDictionaryAsync(s => s.Key, s => s.Value, ct);
        if (rows.TryGetValue(PublicKeyName, out var pub) && rows.TryGetValue(PrivateKeyName, out var priv))
            return new(pub, priv);
        var keys = WebPushCrypto.CreateKeys();
        db.AppSettings.RemoveRange(db.AppSettings.Where(s => s.Key == PublicKeyName || s.Key == PrivateKeyName));
        db.AppSettings.Add(new AppSetting { Key = PublicKeyName, Value = keys.PublicKey });
        db.AppSettings.Add(new AppSetting { Key = PrivateKeyName, Value = keys.PrivateKey });
        await db.SaveChangesAsync(ct);
        return keys;
    }

    public async Task<PushOutcome> SendAsync(PushSubscription to, VapidKeys keys, byte[] payload, CancellationToken ct = default)
    {
        try
        {
            var body = WebPushCrypto.Encrypt(payload, B64Url.Decode(to.P256dh), B64Url.Decode(to.Auth));
            using var req = new HttpRequestMessage(HttpMethod.Post, to.Endpoint) { Content = new ByteArrayContent(body) };
            req.Content.Headers.ContentType = new("application/octet-stream");
            req.Content.Headers.ContentEncoding.Add("aes128gcm");
            req.Headers.TryAddWithoutValidation("Authorization", WebPushCrypto.VapidAuthorization(to.Endpoint, keys, Subject, DateTimeOffset.UtcNow));
            req.Headers.Add("TTL", "86400"); // a phone that is off still gets it within a day
            req.Headers.Add("Urgency", "high");
            using var res = await http.SendAsync(req, ct);
            if (res.IsSuccessStatusCode) return PushOutcome.Sent;
            // 404/410: the browser dropped the subscription (notifications turned off, app removed).
            if (res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Gone) return PushOutcome.Gone;
            log.LogWarning("Push to {Host} failed: {Status} {Body}", new Uri(to.Endpoint).Host,
                (int)res.StatusCode, await res.Content.ReadAsStringAsync(ct));
            return PushOutcome.Failed;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "Push to {Host} failed", new Uri(to.Endpoint).Host);
            return PushOutcome.Failed;
        }
    }

    /// <summary>Sends to every subscribed browser (or just <paramref name="only"/>); forgets ones that are gone. Returns how many got it.</summary>
    public async Task<int> SendToAllAsync(AppDbContext db, object message, string? only = null, CancellationToken ct = default)
    {
        var subs = await db.PushSubscriptions.Where(s => only == null || s.Endpoint == only).ToListAsync(ct);
        if (subs.Count == 0) return 0;
        var keys = await KeysAsync(db, ct);
        var payload = JsonSerializer.SerializeToUtf8Bytes(message);
        var sent = 0;
        foreach (var s in subs)
        {
            var outcome = await SendAsync(s, keys, payload, ct);
            if (outcome == PushOutcome.Sent) sent++;
            else if (outcome == PushOutcome.Gone) db.PushSubscriptions.Remove(s);
        }
        await db.SaveChangesAsync(ct);
        return sent;
    }

    /// <summary>
    /// A notification in the shape Angular's service worker shows: tapping it opens the app on
    /// <paramref name="url"/> (or focuses it if it is already open).
    /// </summary>
    public static object Notification(string title, string body, string tag, string url) => new
    {
        notification = new
        {
            title,
            body,
            tag,
            icon = "/icon-192.png",
            renotify = true,
            requireInteraction = true,
            vibrate = new[] { 300, 150, 300, 150, 300 },
            data = new { onActionClick = new { @default = new { operation = "navigateLastFocusedOrOpen", url } } },
        },
    };
}

/// <summary>Task alarms: setting one, carrying it to the next copy of a repeating task, and which are due.</summary>
public static class AlarmRules
{
    public const string Format = "yyyy-MM-ddTHH:mm";

    /// <summary>
    /// Sets a task's alarm. A new or changed alarm goes off at its time, unless that time has
    /// already passed (then it is kept, but never rings). An unchanged one keeps its state.
    /// </summary>
    public static void Set(Todo t, DateTime? at, DateTime now)
    {
        if (t.AlarmAt == at) return;
        t.AlarmAt = at;
        t.AlarmSent = at is null || at <= now;
    }

    /// <summary>The next copy's alarm: moved by as many days as its due date moved; same time of day.</summary>
    public static DateTime? Shift(Todo done, DateOnly nextDue)
    {
        if (done.AlarmAt is not { } at) return null;
        var from = done.Due ?? DateOnly.FromDateTime(at);
        return at.AddDays(nextDue.DayNumber - from.DayNumber);
    }

    /// <summary>Open tasks whose alarm time has come and has not rung yet.</summary>
    public static IQueryable<Todo> Due(IQueryable<Todo> todos, DateTime now) =>
        todos.Where(t => !t.Done && !t.AlarmSent && t.AlarmAt != null && t.AlarmAt <= now);
}

/// <summary>Checks every few seconds for alarms that are due and pushes them to every subscribed browser.</summary>
public sealed class AlarmService(IServiceScopeFactory scopes, IConfiguration config, ILogger<AlarmService> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!config.GetValue("Alarms:Enabled", true)) return;
        var every = TimeSpan.FromSeconds(config.GetValue("Alarms:CheckSeconds", 15));
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var sender = scope.ServiceProvider.GetRequiredService<PushSender>();
                foreach (var t in await AlarmRules.Due(db.Todos, DateTime.Now).ToListAsync(ct))
                {
                    var sent = await sender.SendToAllAsync(db, Message(t), ct: ct);
                    t.AlarmSent = true; // marked even with no browser to send to, so it never piles up
                    await db.SaveChangesAsync(ct);
                    log.LogInformation("Alarm for task {Id} sent to {Count} device(s)", t.Id, sent);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                // A failed check must never take the app down; try again at the next one.
                log.LogError(e, "Alarm check failed");
            }
            try { await Task.Delay(every, ct); }
            catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>The notification for a task's alarm: its title, then the time and the note's first line.</summary>
    public static object Message(Todo t)
    {
        var time = t.AlarmAt!.Value.ToString("HH:mm");
        var note = t.Note?.Split('\n', 2)[0].Trim();
        var body = string.IsNullOrEmpty(note) ? time : $"{time} · {note}";
        return PushSender.Notification("⏰ " + t.Title, body, $"task-{t.Id}", $"/?task={t.Id}");
    }
}
