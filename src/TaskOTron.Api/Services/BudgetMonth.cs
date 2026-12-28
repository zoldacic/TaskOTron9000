namespace TaskOTron.Api.Services;

/// <summary>
/// Months that start on the same day as a budget's period rather than on the 1st. A bill due at the
/// end of a month is sometimes drawn on the 1st or 2nd of the next one; with a period from the 3rd,
/// "2026-11" is 3 November to 2 December and holds it either way. Mirrored in budget-util.ts.
/// </summary>
public static class BudgetMonth
{
    /// <summary>First day of the budget month named after this calendar month; the last day of a
    /// month too short to have the start day.</summary>
    public static DateOnly Start(int year, int month, int startDay) =>
        new(year, month, Math.Min(startDay, DateTime.DaysInMonth(year, month)));

    /// <summary>First day of the budget month a date falls in.</summary>
    public static DateOnly StartOf(DateOnly d, int startDay)
    {
        var start = Start(d.Year, d.Month, startDay);
        if (d >= start) return start;
        var before = new DateOnly(d.Year, d.Month, 1).AddMonths(-1);
        return Start(before.Year, before.Month, startDay);
    }

    /// <summary>"yyyy-MM" of the budget month a date falls in.</summary>
    public static string Name(DateOnly d, int startDay)
    {
        var s = StartOf(d, startDay);
        return $"{s.Year:0000}-{s.Month:00}";
    }

    /// <summary>The budget months a period covers, the first starting on its first day.</summary>
    public static IEnumerable<(DateOnly First, DateOnly Last)> Of(DateOnly from, DateOnly to)
    {
        for (var (first, n) = (from, 1); first <= to; n++)
        {
            var m = new DateOnly(from.Year, from.Month, 1).AddMonths(n);
            var next = Start(m.Year, m.Month, from.Day);
            yield return (first, next.AddDays(-1));
            first = next;
        }
    }

    /// <summary>True when the period is one or more whole budget months.</summary>
    public static bool IsWhole(DateOnly from, DateOnly to) => from <= to && Of(from, to).Last().Last == to;

    /// <summary>Where in its budget month a date is, comparable between months of different length:
    /// the day, plus 100 once past the turn of the calendar month. The last of a calendar month counts as the 31st.</summary>
    public static int Position(DateOnly d, int startDay)
    {
        var past = StartOf(d, startDay).Month != d.Month;
        return past ? 100 + d.Day : d.Day == DateTime.DaysInMonth(d.Year, d.Month) ? 31 : d.Day;
    }
}
