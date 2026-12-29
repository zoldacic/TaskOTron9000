namespace TaskOTron.Api.Services;

/// <param name="Planned">What the budget has for the category; 0 when it isn't in the budget.</param>
/// <param name="Forecast">What it is heading for by the end of the period.</param>
public record ForecastLine(string? MainId, string? SubId, decimal Planned, decimal Actual, decimal Forecast);

/// <param name="Lines">The planned spending, one line per category.</param>
/// <param name="Outside">Spending so far in categories that aren't in the budget; not part of the totals,
/// as nothing says how they will go on, and transfers between accounts end up here.</param>
/// <param name="Expected">What would usually be spent of the plan by today.</param>
public record ForecastResult(
    decimal Planned, decimal Forecast, IReadOnlyList<ForecastLine> Lines, IReadOnlyList<ForecastLine> Outside, decimal Expected);

/// <summary>
/// Where a running budget's spending is heading: what has been spent up to today plus what usually
/// comes in the days that are left, see <see cref="BudgetPace"/>. Read-only.
/// </summary>
public static class BudgetForecast
{
    /// <summary>Up to this many payments a month, a category is a bill: once paid, no more is expected.</summary>
    private const decimal BillPaymentsPerMonth = 1.5m;

    /// <returns>Null when the budget plans no spending.</returns>
    public static ForecastResult? Build(
        IEnumerable<PlannedItem> items, IEnumerable<ReportTask> tasks, IReadOnlyCollection<string> months,
        DateOnly from, DateOnly to, DateOnly today)
    {
        var all = tasks.Where(t => t.Amount is not null && t.Due is not null).ToList();
        var share = BudgetPace.Shares(all, months, from, to, today);
        var groups = items.GroupBy(i => (Main: string.IsNullOrEmpty(i.MainId) ? null : i.MainId, Sub: Sub(i.CatIds)))
            // A sub is one category whichever main an item has it under, as in the comparison by sub.
            .GroupBy(g => g.Key.Sub ?? "main:" + g.Key.Main)
            .Select(g => (g.First().Key.Main, g.First().Key.Sub, Items: g.SelectMany(x => x).ToList()))
            .ToList();
        var plannedSubs = groups.Where(g => g.Sub is not null).Select(g => g.Sub!).ToHashSet();
        var plannedMains = groups.Where(g => g.Sub is null).Select(g => g.Main).ToHashSet();

        // The planned category a task belongs to: its sub, else a line on the whole of its main.
        string? KeyOf(ReportTask t) =>
            Sub(t.CatIds) is { } s && plannedSubs.Contains(s) ? s : plannedMains.Contains(t.MainId) ? "main:" + t.MainId : null;

        var inPeriod = all.Where(t => t.Due >= from && t.Due <= to).ToLookup(KeyOf);
        var history = all.Where(t => months.Contains(BudgetMonth.Name(t.Due!.Value, from.Day))).ToLookup(KeyOf);
        var length = BudgetMonth.Of(from, to).Count();

        var lines = new List<ForecastLine>();
        decimal expected = 0;
        foreach (var g in groups)
        {
            var planned = g.Items.Sum(i => i.Amount);
            if (planned >= 0) continue; // income, or nothing
            var key = g.Sub ?? "main:" + g.Main;
            var own = inPeriod[key].ToList();
            var soFar = own.Where(t => t.Due <= today).Sum(t => t.Amount!.Value);
            var dated = own.Where(t => t.Due > today).Sum(t => t.Amount!.Value); // already entered for later days
            var rest = g.Items.Sum(i => i.Amount * (1 - share(i)));
            expected += planned - rest;
            var payments = own.Count(t => t.Due <= today && t.Amount < 0);
            if (payments >= length && soFar <= planned / 2 && IsBill(history[key], from.Day)) rest = 0;
            lines.Add(new(g.Main, g.Sub, planned, soFar,
                Math.Round(soFar + Math.Min(rest, dated), 2, MidpointRounding.AwayFromZero)));
        }
        if (lines.Count == 0) return null;

        var outside = inPeriod[null].Where(t => t.Due <= today)
            .GroupBy(t => (Main: t.MainId, Sub: Sub(t.CatIds)))
            .Select(g => (g.Key, Sum: g.Sum(t => t.Amount!.Value)))
            .Where(x => x.Sum < 0).OrderBy(x => x.Sum)
            .Select(x => new ForecastLine(x.Key.Main, x.Key.Sub, 0, x.Sum, x.Sum)).ToList();
        return new(lines.Sum(l => l.Planned), lines.Sum(l => l.Forecast), lines, outside, expected);
    }

    private static string? Sub(IReadOnlyList<string> catIds) => catIds.Count > 0 ? catIds[0] : null;

    private static bool IsBill(IEnumerable<ReportTask> history, int startDay)
    {
        var paid = history.Where(t => t.Amount < 0).ToList();
        var active = paid.Select(t => BudgetMonth.Name(t.Due!.Value, startDay)).Distinct().Count();
        return active > 0 && paid.Count <= active * BillPaymentsPerMonth;
    }
}
