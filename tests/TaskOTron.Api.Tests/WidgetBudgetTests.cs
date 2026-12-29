using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

public class WidgetBudgetTests
{
    private static readonly DateOnly From = new(2026, 12, 1), To = new(2026, 12, 31);

    // Without earlier months the plan is spread evenly: 10 of 31 days is 32 %.
    private static WidgetBudgetDto? Run(string today, decimal spent, string lang = "en", decimal planned = -31000m) =>
        WidgetBudget.Build("b", "Dec", From, To, [new(planned, "home", ["food"])],
            [new(new(2026, 12, 2), spent, "home", ["food"])], [], DateOnly.Parse(today), (m, s) => $"{m}/{s}", lang);

    [Fact]
    public void Tells_how_it_is_going()
    {
        Assert.Equal(new("b", "Dec", "21 days left", "3,100 of 31,000", 10, 32, "ok", "Heading for 24,100 · 6,900 under", null), Run("2026-12-10", -3100m));
        var over = Run("2026-12-10", -12000m, "sv")!;
        Assert.Equal(("21 dagar kvar", "12\u00A0000 av 31\u00A0000", "over"), (over.DaysLeft, over.Spent, over.State));
        Assert.Equal("På väg mot 33\u00A0000 · 2\u00A0000 över", over.Forecast);
        Assert.Equal("Går över: home/food", over.Over);
    }

    [Fact]
    public void Works_on_the_last_day_and_needs_planned_spending()
    {
        var r = Run("2026-12-31", -31000m)!;
        Assert.Equal(("last day", 100, 100, "ok", "Heading for 31,000 · on plan"), (r.DaysLeft, r.Percent, r.ExpectedPercent, r.State, r.Forecast));
        Assert.Equal("1 day left", Run("2026-12-30", -1m)!.DaysLeft);
        Assert.Null(Run("2026-12-10", -1m, planned: 500m));
    }
}
