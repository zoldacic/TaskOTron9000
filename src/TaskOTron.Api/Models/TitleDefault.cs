namespace TaskOTron.Api.Models;

/// <summary>
/// Remembered category assignment keyed by a lowercased, trimmed merchant substring.
/// Pre-fills categories when a parsed bank-import title *contains* the key, so one
/// remembered "ica" covers every dated ICA row. Persisted across sessions
/// (the prototype kept these in memory only).
/// </summary>
public class TitleDefault
{
    /// <summary>AmountKey of a rule that applies whatever the amount.</summary>
    public const string AnyAmount = "";

    /// <summary>The AmountKey for a rule limited to one amount ("-2500.00"), or AnyAmount.</summary>
    public static string KeyFor(decimal? amount) =>
        amount is null ? AnyAmount : amount.Value.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>The amount a rule is limited to, or null when it applies to any amount.</summary>
    public static decimal? AmountOf(string amountKey) =>
        amountKey.Length == 0 ? null : decimal.Parse(amountKey, System.Globalization.CultureInfo.InvariantCulture);

    // PK = normalized (lowercased, trimmed) merchant substring, e.g. "ica".
    // Kept as the "NormalizedTitle" column name to avoid a schema migration.
    public string NormalizedTitle { get; set; } = default!;

    // Second half of the PK: the exact amount the rule is limited to, written by KeyFor
    // ("-2500.00"), or AnyAmount (""). Lets one text ("premie förs.") carry a different
    // category per amount. A string rather than a nullable decimal so it can be in the key.
    public string AmountKey { get; set; } = AnyAmount;

    // Remembered required single main category (nullable: older rows / cleared mains).
    public string? MainId { get; set; }
    public Main? Main { get; set; }

    public ICollection<Sub> Categories { get; set; } = new List<Sub>();
}
