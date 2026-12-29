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
        var shareOf = Shares(tasks, months, from, to, today);
        var expected = new Dictionary<string, decimal>();
        foreach (var i in items)
        {
            var main = string.IsNullOrEmpty(i.MainId) ? null : i.MainId;
            var sub = i.CatIds.Count > 0 ? i.CatIds[0] : null;
            var key = (groupBy == "sub" ? sub : main) ?? ReportBuilder.Uncategorized;
            expected[key] = expected.GetValueOrDefault(key) + i.Amount * shareOf(i);
        }

        var actual = actualToDate.CategoryBreakdown.ToDictionary(c => c.Id, c => c.Net);
        return expected.Keys.Union(actual.Keys).ToDictionary(k => k, k =>
        {
            var e = Math.Round(expected.GetValueOrDefault(k), 2, MidpointRounding.AwayFromZero);
            return new PaceRow(e, actual.GetValueOrDefault(k) - e);
        });
    }

    /// <summary>How much of a planned line (0-1) should be used by today, for a running period.</summary>
    public static Func<PlannedItem, decimal> Shares(
        IEnumerable<ReportTask> tasks, IReadOnlyCollection<string> months, DateOnly from, DateOnly to, DateOnly today)
    {
        var history = tasks
            .Where(t => t.Amount is not null && t.Due is { } d
                && months.Contains(BudgetMonth.Name(d, from.Day)))
            .ToList();
        var windows = Windows(from, to, today);
        var even = (decimal)(today.DayNumber - from.DayNumber + 1) / (to.DayNumber - from.DayNumber + 1);

        return i =>
        {
            var main = string.IsNullOrEmpty(i.MainId) ? null : i.MainId;
            var sub = i.CatIds.Count > 0 ? i.CatIds[0] : null;
            // The closest history there is: the same main and sub, else the sub under any main, or
            // for a line on a whole main, everything in that main.
            return Share(t => t.MainId == main && t.CatIds.FirstOrDefault() == sub, i.Amount)
                ?? (sub is not null ? Share(t => t.CatIds.FirstOrDefault() == sub, i.Amount)
                    : main is not null ? Share(t => t.MainId == main, i.Amount) : null)
                ?? even;
        };

        // The part of the matching history that had happened by this day; null when there is none.
        // Only money in the planned direction counts, so a refund can't push it outside 0-1.
        decimal? Share(Func<ReportTask, bool> match, decimal planned)
        {
            decimal soFar = 0, all = 0;
            foreach (var t in history.Where(t => t.Amount!.Value * planned > 0 && match(t)))
                foreach (var (last, reached) in windows)
                {
                    var at = BudgetMonth.Position(t.Due!.Value, from.Day);
                    if (at > last) continue;
                    all += t.Amount!.Value;
                    if (at <= reached) soFar += t.Amount!.Value;
                }
            return all == 0 ? null : soFar / all;
        }
    }

    /// <summary>Per budget month of the period, the last position it covers and the one reached
    /// today (-1 = not begun), as <see cref="BudgetMonth.Position"/>. A month that is covered or
    /// over to its end has no limit, so the last days of a longer earlier month aren't lost.</summary>
    private static List<(int Last, int Reached)> Windows(DateOnly from, DateOnly to, DateOnly today) =>
        BudgetMonth.Of(from, to).Select(m => (
            to >= m.Last ? int.MaxValue : BudgetMonth.Position(to, from.Day),
            today >= m.Last ? int.MaxValue : today >= m.First ? BudgetMonth.Position(today, from.Day) : -1)).ToList();
}
