using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// Web Push done by hand: a message encrypted for a browser must decrypt with that browser's own
/// key (as RFC 8291 describes it), and the VAPID token must carry a valid ES256 signature.
/// </summary>
public class WebPushCryptoTests
{
    [Fact]
    public void A_message_decrypts_with_the_browsers_key()
    {
        using var browser = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var uaPublic = WebPushCrypto.PublicPoint(browser);
        var auth = RandomNumberGenerator.GetBytes(16);
        var payload = Encoding.UTF8.GetBytes("""{"notification":{"title":"⏰ Ring mamma"}}""");

        var body = WebPushCrypto.Encrypt(payload, uaPublic, auth);

        // The browser's side: read the header, agree on the secret, derive the same key and nonce.
        var salt = body[..16];
        Assert.Equal(4096u, BinaryPrimitives.ReadUInt32BigEndian(body.AsSpan(16)));
        Assert.Equal(65, body[20]);
        var asPublic = body[21..86];
        using var sender = ECDiffieHellman.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = WebPushCrypto.Point(asPublic) });
        var secret = browser.DeriveRawSecretAgreement(sender.PublicKey);
        var (cek, nonce) = WebPushCrypto.Keys(secret, auth, uaPublic, asPublic, salt);

        var cipher = body[86..^16];
        var plain = new byte[cipher.Length];
        using (var gcm = new AesGcm(cek, 16)) gcm.Decrypt(nonce, cipher, body[^16..], plain);
        Assert.Equal(2, plain[^1]); // last-record delimiter
        Assert.Equal(payload, plain[..^1]);
    }

    [Fact]
    public void Each_message_uses_a_fresh_key_and_salt()
    {
        using var browser = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var ua = WebPushCrypto.PublicPoint(browser);
        var auth = new byte[16];
        var a = WebPushCrypto.Encrypt([1, 2, 3], ua, auth);
        var b = WebPushCrypto.Encrypt([1, 2, 3], ua, auth);
        Assert.NotEqual(a[..86], b[..86]);
    }

    [Fact]
    public void The_vapid_token_is_signed_by_the_server_key()
    {
        var keys = WebPushCrypto.CreateKeys();
        var now = new DateTimeOffset(2026, 12, 14, 12, 0, 0, TimeSpan.Zero);
        var header = WebPushCrypto.VapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, "mailto:a@b.invalid", now);

        Assert.StartsWith("vapid t=", header);
        Assert.EndsWith(", k=" + keys.PublicKey, header);
        var jwt = header["vapid t=".Length..header.IndexOf(", k=", StringComparison.Ordinal)];
        var parts = jwt.Split('.');
        var claims = JsonDocument.Parse(B64Url.Decode(parts[1])).RootElement;
        Assert.Equal("https://fcm.googleapis.com", claims.GetProperty("aud").GetString());
        Assert.Equal(now.AddHours(12).ToUnixTimeSeconds(), claims.GetProperty("exp").GetInt64());

        using var verify = ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = WebPushCrypto.Point(B64Url.Decode(keys.PublicKey)) });
        Assert.True(verify.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]), B64Url.Decode(parts[2]), HashAlgorithmName.SHA256));
    }

    [Fact]
    public void An_alarm_without_a_due_date_moves_by_the_repeat_step()
    {
        var t = new Todo { Title = "Medicin", MainId = "m", AlarmAt = new DateTime(2026, 12, 14, 8, 0, 0), Recurrence = Recurrence.Weekly };
        var next = RecurrenceRules.CreateNext(t, new DateOnly(2026, 12, 14));
        Assert.Equal(new DateOnly(2026, 12, 21), next.Due);
        Assert.Equal(new DateTime(2026, 12, 21, 8, 0, 0), next.AlarmAt);
        Assert.Null(RecurrenceRules.CreateNext(new Todo { Title = "x", MainId = "m", Recurrence = Recurrence.Weekly }, new DateOnly(2026, 12, 14)).AlarmAt);
    }

    [Fact]
    public void Setting_an_alarm_arms_it_only_when_it_changes_and_is_ahead()
    {
        var now = new DateTime(2026, 12, 14, 12, 0, 0);
        var t = new Todo { Title = "x", MainId = "m" };
        AlarmRules.Set(t, now.AddHours(1), now);
        Assert.False(t.AlarmSent);
        t.AlarmSent = true;
        AlarmRules.Set(t, now.AddHours(1), now); // unchanged: stays rung
        Assert.True(t.AlarmSent);
        AlarmRules.Set(t, now.AddHours(2), now);
        Assert.False(t.AlarmSent);
        AlarmRules.Set(t, now.AddMinutes(-1), now); // already past: never rings
        Assert.True(t.AlarmSent);
    }
}
