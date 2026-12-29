using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

public class BudgetForecastTests
{
    private static readonly string[] Months = ["2026-10", "2026-11"];
    private static ReportTask T(string due, decimal amount, string main, params string[] cats) => new(DateOnly.Parse(due), amount, main, cats);
    private static PlannedItem P(decimal amount, string? main, params string[] cats) => new(amount, main, cats);

    private static readonly ReportTask[] History =
    [
        T("2026-10-05", -100m, "home", "food"), T("2026-10-20", -100m, "home", "food"),
        T("2026-11-05", -100m, "home", "food"), T("2026-11-20", -100m, "home", "food"),
        T("2026-10-28", -900m, "home", "power"), T("2026-11-28", -900m, "home", "power"),
    ];

    private static ForecastResult? Run(string today, PlannedItem[] items, params ReportTask[] now) =>
        BudgetForecast.Build(items, History.Concat(now), Months, new(2026, 12, 1), new(2026, 12, 31), DateOnly.Parse(today));

    [Fact]
    public void Adds_what_usually_comes_to_what_is_spent()
    {
        var r = Run("2026-12-10", [P(-1000m, "home", "food"), P(5000m, "work", "pay")], T("2026-12-04", -700m, "home", "food"))!;
        Assert.Equal(-1000m, r.Planned);   // income is left out
        Assert.Equal(-1200m, r.Forecast);  // 700, and the half that comes after the 10th
        Assert.Equal(new("home", "food", -1000m, -700m, -1200m), Assert.Single(r.Lines));
    }

    [Fact]
    public void A_bill_paid_early_does_not_come_again()
    {
        Assert.Equal(-900m, Run("2026-12-10", [P(-900m, "home", "power")])!.Forecast);
        Assert.Equal(-950m, Run("2026-12-10", [P(-900m, "home", "power")], T("2026-12-09", -950m, "home", "power"))!.Forecast);
        // A small sum isn't the bill.
        Assert.Equal(-920m, Run("2026-12-10", [P(-900m, "home", "power")], T("2026-12-09", -20m, "home", "power"))!.Forecast);
    }

    [Fact]
    public void Payments_already_entered_for_later_days_count_at_least()
    {
        PlannedItem[] food = [P(-1000m, "home", "food")];
        Assert.Equal(-800m, Run("2026-12-10", food, T("2026-12-24", -800m, "home", "food"))!.Forecast);
        Assert.Equal(-500m, Run("2026-12-10", food, T("2026-12-24", -100m, "home", "food"))!.Forecast);
    }

    [Fact]
    public void Spending_outside_the_budget_is_listed_apart()
    {
        var r = Run("2026-12-10", [P(-1000m, "home", "food")],
            T("2026-12-02", -300m, "move", "card"), T("2026-12-03", 9000m, "work", "pay"), T("2026-12-20", -5m, "move", "card"))!;
        Assert.Equal(-500m, r.Forecast);
        Assert.Equal(new("move", "card", 0m, -300m, -300m), Assert.Single(r.Outside));
    }

    [Fact]
    public void A_line_on_a_whole_main_covers_the_subs_that_have_no_line()
    {
        var r = Run("2026-12-30", [P(-1000m, "home"), P(-900m, "home", "power")],
            T("2026-12-04", -400m, "home", "food"), T("2026-12-28", -910m, "home", "power"))!;
        Assert.Empty(r.Outside);
        Assert.Equal([-400m, -910m], r.Lines.Select(l => l.Actual));
    }

    [Fact]
    public void Before_the_period_nothing_is_spent_and_after_it_all_is()
    {
        PlannedItem[] food = [P(-1000m, "home", "food")];
        ReportTask[] now = [T("2026-12-04", -700m, "home", "food"), T("2026-12-31", -50m, "home", "food")];
        var before = Run("2026-11-30", food, now)!;
        Assert.Equal((0m, 0m), (before.Lines[0].Actual, before.Expected));
        var after = Run("2026-12-31", food, now)!;
        Assert.Equal((-750m, -1000m), (after.Lines[0].Actual, after.Expected));
    }

    [Fact]
    public void Nothing_to_say_without_planned_spending() => Assert.Null(Run("2026-12-10", [P(5000m, "work", "pay")]));
}
