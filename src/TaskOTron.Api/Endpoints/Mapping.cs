using System.Globalization;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

internal static class Mapping
{
    public static TodoDto ToDto(this Todo t) => new(
        t.Id,
        t.Title,
        t.Done,
        t.Due?.ToString("yyyy-MM-dd"),
        t.Amount,
        t.DateKind,
        t.MainId,
        t.Categories.Select(c => c.Id).OrderBy(x => x).ToList(),
        t.BankAccountId,
        t.Note,
        t.DoneAt?.ToString("yyyy-MM-dd"),
        t.Recurrence,
        t.AlarmAt?.ToString(AlarmRules.Format, CultureInfo.InvariantCulture),
        t.AlarmSent,
        RecurrenceRules.Times(t.RepeatTimes).Select(x => x.ToString("HH:mm", CultureInfo.InvariantCulture)).ToList(),
        t.SeriesId);

    public static BudgetItemDto ToDto(this BudgetItem i) => new(
        i.Id,
        i.Title,
        i.Amount,
        i.Quantity,
        i.UnitPrice,
        i.MainId,
        i.Categories.Select(c => c.Id).OrderBy(x => x).ToList(),
        i.Note,
        i.SortOrder);

    public static BudgetDto ToDto(this Budget b) => new(
        b.Id,
        b.Name,
        b.From.ToString("yyyy-MM-dd"),
        b.To.ToString("yyyy-MM-dd"),
        b.Items.OrderBy(i => i.SortOrder).ThenBy(i => i.Id).Select(i => i.ToDto()).ToList(),
        SplitMonths(b.BaselineMonths));

    /// <summary>A budget's stored earlier months as a list; empty when it has none.</summary>
    public static List<string> SplitMonths(string? months) =>
        [.. (months ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)];

    /// <summary>Parse a local yyyy-MM-ddTHH:mm alarm time (seconds allowed, and dropped); blank/null → null.</summary>
    public static DateTime? ParseAlarm(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return null;
        return DateTime.TryParseExact(iso, [AlarmRules.Format, "yyyy-MM-ddTHH:mm:ss"], CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var d)
            ? d.AddSeconds(-d.Second)
            : throw new BadHttpRequestException($"Invalid alarm time '{iso}', expected yyyy-MM-ddTHH:mm.");
    }

    /// <summary>
    /// A daily task's times of day ("8:00", "14:30") as stored: "HH:mm", sorted, no repeats,
    /// comma-separated; null when there are none. Only a daily task keeps them.
    /// </summary>
    public static string? ParseRepeatTimes(Recurrence recurrence, IEnumerable<string>? times)
    {
        if (recurrence != Recurrence.Daily || times is null) return null;
        var parsed = new SortedSet<TimeOnly>();
        foreach (var s in times)
        {
            if (!TimeOnly.TryParseExact(s?.Trim(), ["H:mm", "HH:mm"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var t))
                throw new BadHttpRequestException($"Invalid time of day '{s}', expected HH:mm.");
            parsed.Add(t);
        }
        return parsed.Count == 0 ? null : string.Join(",", parsed.Select(t => t.ToString("HH:mm", CultureInfo.InvariantCulture)));
    }

    /// <summary>Parse an ISO yyyy-MM-dd string to DateOnly; blank/null → null.</summary>
    public static DateOnly? ParseDate(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return null;
        return DateOnly.TryParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var d)
            ? d
            : throw new BadHttpRequestException($"Invalid date '{iso}', expected yyyy-MM-dd.");
    }
}
