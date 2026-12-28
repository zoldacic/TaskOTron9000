using System.Globalization;

namespace TaskOTron.Api.Services;

/// <summary>What a category usually comes to over a budget's period, signed like a task amount.</summary>
public record BaselineLine(string? MainId, string? SubId, decimal Amount);

/// <summary>
/// Suggests a budget from earlier months: the mean per month of what was really spent and earned,
/// scaled to the length of the budget's period. Read-only, like <see cref="BudgetComparison"/>.
/// </summary>
public static class BudgetBaseline
{
    /// <summary>Reads "yyyy-MM" months into a sorted, distinct list; null when one isn't valid.</summary>
    public static List<string>? ParseMonths(IEnumerable<string>? months)
    {
        var res = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var m in months ?? [])
        {
            if (!DateOnly.TryParseExact(m, "yyyy-MM", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) return null;
            res.Add(m);
        }
        return [.. res];
    }

    /// <summary>How many months a period covers. Whole calendar months count as exactly 1 each, a
    /// partly covered one as the share of its days: a week in January is 7/31.</summary>
    public static decimal MonthsIn(DateOnly from, DateOnly to)
    {
        var sum = 0m;
        for (var first = new DateOnly(from.Year, from.Month, 1); first <= to; first = first.AddMonths(1))
        {
            var last = first.AddMonths(1).AddDays(-1);
            var start = from > first ? from : first;
            var end = to < last ? to : last;
            sum += (decimal)(end.DayNumber - start.DayNumber + 1) / last.Day;
        }
        return sum;
    }

    /// <summary>
    /// One line per main and sub category pair. The mean is over every chosen month, so a month
    /// without spending in a category pulls its mean down. A task counts once, under its main and
    /// its first sub: the keys <see cref="ReportBuilder"/> and <see cref="BudgetComparison"/> use,
    /// so an unchanged suggestion lines up with the actual figures at either grain.
    /// </summary>
    public static List<BaselineLine> Build(
        IEnumerable<ReportTask> tasks, IReadOnlyCollection<string> months, DateOnly from, DateOnly to)
    {
        if (months.Count == 0) return [];
        var factor = MonthsIn(from, to) / months.Count;
        return tasks
            .Where(t => t.Amount is not null && t.Due is { } d
                && months.Contains(d.ToString("yyyy-MM", CultureInfo.InvariantCulture)))
            .GroupBy(t => (Main: string.IsNullOrEmpty(t.MainId) ? null : t.MainId, Sub: t.CatIds.Count > 0 ? t.CatIds[0] : null))
            .Select(g => new BaselineLine(g.Key.Main, g.Key.Sub,
                Math.Round(g.Sum(t => t.Amount!.Value) * factor, 2, MidpointRounding.AwayFromZero)))
            .Where(l => l.Amount != 0)
            .ToList();
    }
}
