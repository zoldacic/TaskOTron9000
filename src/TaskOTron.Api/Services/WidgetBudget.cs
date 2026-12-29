using System.Globalization;

namespace TaskOTron.Api.Services;

/// <summary>The budget part of the phone widget, with its texts ready to show.</summary>
/// <param name="Percent">Spent as a share of the plan; above 100 when it is used up.</param>
/// <param name="ExpectedPercent">What would usually be used by today.</param>
/// <param name="State">"ok", "fast" (more used than usual by today) or "over" (heading past the plan).</param>
/// <param name="Over">The categories heading furthest over their plan; null when none does.</param>
public sealed record WidgetBudgetDto(
    string Id, string Name, string DaysLeft, string Spent, int Percent, int ExpectedPercent, string State,
    string Forecast, string? Over);

/// <summary>
/// How the running budget's spending is going, for the widget: the same figures as the budget
/// page's forecast (<see cref="BudgetForecast"/>), so only categories in the budget count.
/// </summary>
public static class WidgetBudget
{
    /// <summary>A category must be heading this far over to be named, as on the budget page.</summary>
    private const decimal OverFrom = 100;

    /// <param name="nameOf">The name of a category line, by main and sub id.</param>
    /// <returns>Null when the budget plans no spending.</returns>
    public static WidgetBudgetDto? Build(
        string id, string name, DateOnly from, DateOnly to, IReadOnlyList<PlannedItem> items, IReadOnlyList<ReportTask> tasks,
        IReadOnlyCollection<string> months, DateOnly today, Func<string?, string?, string> nameOf, string lang)
    {
        if (BudgetForecast.Build(items, tasks, months, from, to, today) is not { } f) return null;
        var sv = lang == "sv";
        var spent = f.Lines.Sum(l => l.Actual);
        int Share(decimal part) => (int)Math.Round(Math.Clamp(part / f.Planned, 0, 9.99m) * 100);

        var days = to.DayNumber - today.DayNumber;
        var daysLeft = days == 0 ? (sv ? "sista dagen" : "last day")
            : sv ? $"{days} {(days == 1 ? "dag" : "dagar")} kvar" : $"{days} {(days == 1 ? "day" : "days")} left";
        var off = Math.Round(f.Forecast - f.Planned); // negative = over
        var verdict = off == 0 ? (sv ? "enligt plan" : "on plan")
            : Money(off, sv) + (off < 0 ? (sv ? " över" : " over") : " under");
        var over = f.Lines.Where(l => l.Planned - l.Forecast >= OverFrom).OrderByDescending(l => l.Planned - l.Forecast)
            .Take(3).Select(l => nameOf(l.MainId, l.SubId)).ToList();

        return new(id, name, daysLeft,
            $"{Money(spent, sv)} {(sv ? "av" : "of")} {Money(f.Planned, sv)}",
            Share(spent), Share(f.Expected),
            off < 0 ? "over" : Share(spent) > Share(f.Expected) ? "fast" : "ok",
            $"{(sv ? "På väg mot" : "Heading for")} {Money(f.Forecast, sv)} · {verdict}",
            over.Count == 0 ? null : (sv ? "Går över: " : "Going over: ") + string.Join(", ", over));
    }

    /// <summary>Whole kronor without a sign: 61,312, or 61 312 in Swedish.</summary>
    private static string Money(decimal n, bool sv)
    {
        var s = Math.Round(Math.Abs(n), MidpointRounding.AwayFromZero).ToString("N0", CultureInfo.InvariantCulture);
        return sv ? s.Replace(',', '\u00A0') : s;
    }
}
