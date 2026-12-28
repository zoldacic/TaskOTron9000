using System.Globalization;

namespace TaskOTron.Api.Services;

/// <param name="Expected">How much of the plan should be used by today.</param>
/// <param name="Diff">Actual up to today − Expected: negative = ahead of the plan's spending.</param>
public record PaceRow(decimal Expected, decimal Diff);

/// <summary>
/// How a budget is doing on the day we are at. Each planned line is expected to be used the way its
/// category was in the budget's earlier months: rent all at once, groceries little by little. A line
/// without such history is spread evenly over the period. Read-only, like <see cref="BudgetComparison"/>.
/// </summary>
public static class BudgetPace
{
    /// <summary>Whether the period has begun but not ended; only then does the day matter.</summary>
    public static bool IsRunning(DateOnly from, DateOnly to, DateOnly today) => today >= from && today < to;

    /// <summary>Per comparison row id (keyed like <see cref="BudgetComparison"/>), for a running period.</summary>
    /// <param name="actualToDate"><see cref="ReportBuilder.Build"/> from the period's start up to
    /// today, all categories, with the same <paramref name="groupBy"/>.</param>
    public static Dictionary<string, PaceRow> Build(
        IEnumerable<PlannedItem> items, IEnumerable<ReportTask> tasks, IReadOnlyCollection<string> months,
        DateOnly from, DateOnly to, DateOnly today, ReportResult actualToDate, string groupBy)
    {
        var history = tasks
            .Where(t => t.Amount is not null && t.Due is { } d
                && months.Contains(d.ToString("yyyy-MM", CultureInfo.InvariantCulture)))
            .ToList();
        var windows = Windows(from, to, today);
        var even = (decimal)(today.DayNumber - from.DayNumber + 1) / (to.DayNumber - from.DayNumber + 1);

        var expected = new Dictionary<string, decimal>();
        foreach (var i in items)
        {
            var main = string.IsNullOrEmpty(i.MainId) ? null : i.MainId;
            var sub = i.CatIds.Count > 0 ? i.CatIds[0] : null;
            // The closest history there is: the same main and sub, else the sub under any main, or
            // for a line on a whole main, everything in that main.
            var share = Share(t => t.MainId == main && t.CatIds.FirstOrDefault() == sub, i.Amount)
                ?? (sub is not null ? Share(t => t.CatIds.FirstOrDefault() == sub, i.Amount)
                    : main is not null ? Share(t => t.MainId == main, i.Amount) : null)
                ?? even;
            var key = (groupBy == "sub" ? sub : main) ?? ReportBuilder.Uncategorized;
            expected[key] = expected.GetValueOrDefault(key) + i.Amount * share;
        }

        var actual = actualToDate.CategoryBreakdown.ToDictionary(c => c.Id, c => c.Net);
        return expected.Keys.Union(actual.Keys).ToDictionary(k => k, k =>
        {
            var e = Math.Round(expected.GetValueOrDefault(k), 2, MidpointRounding.AwayFromZero);
            return new PaceRow(e, actual.GetValueOrDefault(k) - e);
        });

        // The part of the matching history that had happened by this day; null when there is none.
        // Only money in the planned direction counts, so a refund can't push it outside 0-1.
        decimal? Share(Func<ReportTask, bool> match, decimal planned)
        {
            decimal soFar = 0, all = 0;
            foreach (var t in history.Where(t => t.Amount!.Value * planned > 0 && match(t)))
                foreach (var (first, last, reached) in windows)
                {
                    var day = t.Due!.Value.Day;
                    if (day < first || day > last) continue;
                    all += t.Amount!.Value;
                    if (day <= reached) soFar += t.Amount!.Value;
                }
            return all == 0 ? null : soFar / all;
        }
    }

    /// <summary>The days of the month the period covers, one entry per calendar month, and the day
    /// reached in each (0 = not begun). The end of a month always means day 31, so the last days of
    /// a longer earlier month aren't lost.</summary>
    private static List<(int First, int Last, int Reached)> Windows(DateOnly from, DateOnly to, DateOnly today)
    {
        var res = new List<(int, int, int)>();
        for (var m = new DateOnly(from.Year, from.Month, 1); m <= to; m = m.AddMonths(1))
        {
            var end = m.AddMonths(1).AddDays(-1);
            res.Add((from > m ? from.Day : 1, to < end ? to.Day : 31, today >= end ? 31 : today >= m ? today.Day : 0));
        }
        return res;
    }
}
