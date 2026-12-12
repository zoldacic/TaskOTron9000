using System.Globalization;
using System.Text.RegularExpressions;

namespace TaskOTron.Api.Services;

/// <summary>One parsed bank-import row. <c>Date</c> is ISO yyyy-MM-dd or null.</summary>
public record ParsedImportRow(
    int Key,
    string Title,
    string? Date,
    decimal? Amount,
    bool Ok,
    List<string> CatIds,
    string? MainId);

/// <summary>A remembered categorization for a merchant: one main + its subcategories.</summary>
/// <summary>A saved category. Amount null: any amount; otherwise only rows with exactly that amount.</summary>
public record TitleDefaultEntry(string? MainId, List<string> CatIds, decimal? Amount = null);

/// <summary>
/// Faithful C# port of the prototype's detectDate / detectAmount / parseImport
/// (Tasks.dc.html:815-847).
/// </summary>
public static partial class ImportParser
{
    [GeneratedRegex(@"^(\d{4})-(\d{1,2})-(\d{1,2})$")]
    private static partial Regex IsoDate();

    [GeneratedRegex(@"^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$")]
    private static partial Regex SlashDotDate();

    // Number shapes accepted before the "money-ish" gate.
    [GeneratedRegex(@"^[+-]?\d{1,3}(,\d{3})*(\.\d+)?$")]
    private static partial Regex GroupedNumber();

    [GeneratedRegex(@"^[+-]?\d+(\.\d+)?$")]
    private static partial Regex PlainNumber();

    // Split each line on tab, comma, or 2+ spaces.
    [GeneratedRegex(@"\t|,|\s{2,}")]
    private static partial Regex FieldSplit();

    /// <summary>Returns ISO yyyy-MM-dd, or null if the token is not a recognized date.</summary>
    public static string? DetectDate(string tok)
    {
        var m = IsoDate().Match(tok);
        if (m.Success)
            return $"{m.Groups[1].Value}-{Pad(m.Groups[2].Value)}-{Pad(m.Groups[3].Value)}";

        m = SlashDotDate().Match(tok);
        if (m.Success)
        {
            // Day-first for the slash/dot form: group1 = day, group2 = month, group3 = year.
            var y = m.Groups[3].Value.Length == 2 ? "20" + m.Groups[3].Value : m.Groups[3].Value;
            return $"{y}-{Pad(m.Groups[2].Value)}-{Pad(m.Groups[1].Value)}";
        }
        return null;
    }

    /// <summary>Returns the parsed amount, or null if the token is not "money-ish".</summary>
    public static decimal? DetectAmount(string tok)
    {
        var cleaned = tok.Replace("$", "").Replace("€", "").Replace("£", "");
        if (GroupedNumber().IsMatch(cleaned) || PlainNumber().IsMatch(cleaned))
        {
            var moneyish = cleaned.StartsWith('+') || cleaned.StartsWith('-')
                || Regex.IsMatch(cleaned, @"\.\d+$")
                || tok.Contains('$') || tok.Contains('€') || tok.Contains('£');
            if (moneyish)
                return decimal.Parse(cleaned.Replace(",", ""), CultureInfo.InvariantCulture);
        }
        return null;
    }

    /// <summary>
    /// Parses raw pasted text into rows. <paramref name="titleDefaults"/> maps normalized
    /// (lowercased, trimmed) merchant substrings to a remembered main + sub-category ids.
    /// A default pre-fills a row when its key appears anywhere in the row's normalized title,
    /// so a remembered "ica" fills every "MAXI ICA STO/26-07-15" regardless of the trailing date.
    /// </summary>
    public static List<ParsedImportRow> Parse(
        string? text,
        IEnumerable<KeyValuePair<string, TitleDefaultEntry>> titleDefaults)
    {
        var defaults = titleDefaults.ToList();
        var lines = (text ?? "")
            .Split('\n')
            .Select(l => l.Trim('\r', ' ', '\t'))
            .Where(l => l.Length > 0)
            .ToList();

        var rows = new List<ParsedImportRow>(lines.Count);
        for (var i = 0; i < lines.Count; i++)
        {
            var parts = FieldSplit().Split(lines[i])
                .Select(p => p.Trim())
                .Where(p => p.Length > 0)
                .ToList();

            string? date = null;
            decimal? amount = null;
            var rest = new List<string>();
            foreach (var p in parts)
            {
                var iso = DetectDate(p);
                var amt = DetectAmount(p);
                if (iso is not null && date is null) date = iso;
                else if (amt is not null && amount is null) amount = amt;
                else rest.Add(p);
            }

            var title = rest.Count > 0 ? string.Join(" ", rest) : "Untitled row";
            var norm = title.Trim().ToLowerInvariant();
            // A default matches when its remembered substring occurs in the title (and, for one
            // limited to an amount, the amount is exactly that). If several match, the longest
            // (most specific) key wins — "maxi ica" beats "ica" — and for the same key the one
            // limited to this amount beats the one for any amount.
            var applicable = defaults.Where(kv => kv.Value.Amount is null || kv.Value.Amount == amount).ToList();
            var def = applicable
                .Where(kv => kv.Key.Length > 0 && norm.Contains(kv.Key, StringComparison.Ordinal))
                .OrderByDescending(kv => kv.Key.Length)
                .ThenByDescending(kv => kv.Value.Amount is not null)
                .Select(kv => kv.Value)
                .FirstOrDefault() ?? ShortenedTitleDefault(norm, applicable);
            var catIds = def is not null ? new List<string>(def.CatIds) : new List<string>();
            var mainId = def?.MainId;

            rows.Add(new ParsedImportRow(i, title, date, amount, amount is not null, catIds, mainId));
        }
        return rows;
    }

    /// <summary>How much of the text SEB's PDF statement keeps (it also collapses double spaces).</summary>
    public const int PdfTitleChars = 12;

    /// <summary>
    /// For a title SEB's PDF statement has cut short ("AKADEMIKERNA" for "AKADEMIKERNAS A-KASSA"):
    /// the saved default whose longer remembered text starts with it. When several do and they
    /// disagree ("SKELLEFTEÅ K" could be the council or the power company), none is used.
    /// </summary>
    internal static TitleDefaultEntry? ShortenedTitleDefault(
        string norm, IEnumerable<KeyValuePair<string, TitleDefaultEntry>> titleDefaults)
    {
        var shortened = Spaces().Replace(norm, " ").Trim();
        if (shortened.Length < PdfTitleChars - 2 || shortened.Length > PdfTitleChars) return null;
        var hits = titleDefaults
            .Where(kv => kv.Key.Length > shortened.Length
                && Spaces().Replace(kv.Key, " ").StartsWith(shortened, StringComparison.Ordinal))
            .Select(kv => kv.Value)
            .ToList();
        if (hits.Count == 0) return null;
        // Rules limited to this amount (already filtered by the caller) outrank the rest.
        if (hits.Any(h => h.Amount is not null)) hits = hits.Where(h => h.Amount is not null).ToList();
        var first = hits[0];
        var agree = hits.All(h => h.MainId == first.MainId
            && h.CatIds.OrderBy(c => c, StringComparer.Ordinal).SequenceEqual(first.CatIds.OrderBy(c => c, StringComparer.Ordinal)));
        return agree ? first : null;
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    private static string Pad(string numeric) => int.Parse(numeric).ToString("D2", CultureInfo.InvariantCulture);
}
