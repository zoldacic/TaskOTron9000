namespace TaskOTron.Api.Models;

/// <summary>
/// A browser (phone or computer) that has allowed notifications: where alarms are pushed. The
/// endpoint is the push service URL the browser handed out; P256dh and Auth are its keys, used to
/// encrypt each message so only that browser can read it (RFC 8291).
/// </summary>
public class PushSubscription
{
    /// <summary>PK: the push service URL for this browser.</summary>
    public string Endpoint { get; set; } = default!;
    /// <summary>The browser's public key, base64url (65 bytes, uncompressed P-256 point).</summary>
    public string P256dh { get; set; } = default!;
    /// <summary>The browser's auth secret, base64url (16 bytes).</summary>
    public string Auth { get; set; } = default!;
    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// A server setting kept in the database, such as the VAPID key pair that signs push messages.
/// Kept with the data (and its backups) so subscriptions keep working after a restore.
/// </summary>
public class AppSetting
{
    public string Key { get; set; } = default!;
    public string Value { get; set; } = default!;
}
