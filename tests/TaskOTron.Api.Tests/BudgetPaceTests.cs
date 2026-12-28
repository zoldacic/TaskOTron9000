using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

public class BudgetPaceTests
{
    private static readonly List<ReportMain> Mains = [new("home", "Home", ["rent", "food", "gym"]), new("work", "Work", ["pay"])];
    private static readonly List<ReportSub> Subs = Mains.SelectMany(m => m.SubIds.Select(s => new ReportSub(s, s, m.Id))).ToList();
    private static readonly string[] Months = ["2026-10", "2026-11"];

    private static ReportTask T(string due, decimal amount, string main, params string[] cats) => new(DateOnly.Parse(due), amount, main, cats);
    private static PlannedItem P(decimal amount, string? main, params string[] cats) => new(amount, main, cats);

    private static readonly ReportTask[] History =
    [
        T("2026-10-01", -9000m, "home", "rent"), T("2026-11-01", -9000m, "home", "rent"),
        T("2026-10-05", -100m, "home", "food"), T("2026-10-20", -100m, "home", "food"), T("2026-11-10", -200m, "home", "food"),
        T("2026-11-12", 500m, "home", "food"), // a refund says nothing about how spending is spread
        T("2026-11-25", 30000m, "work", "pay"),
    ];

    private static Dictionary<string, PaceRow> Run(
        string today, IEnumerable<PlannedItem> items, string by = "sub", string from = "2026-12-01", string to = "2026-12-31",
        string[]? months = null, params ReportTask[] now)
    {
        var tasks = History.Concat(now).ToList();
        DateOnly f = DateOnly.Parse(from), d = DateOnly.Parse(today);
        var actual = ReportBuilder.Build(tasks, f, d, null, by, Mains, Subs);
        return BudgetPace.Build(items, tasks, months ?? Months, f, DateOnly.Parse(to), d, actual, by);
    }

    [Fact]
    public void Each_line_follows_its_own_history()
    {
        var r = Run("2026-12-10", [P(-8000m, "home", "rent"), P(-1000m, "home", "food"), P(31000m, "work", "pay")],
            now: [T("2026-12-01", -8000m, "home", "rent"), T("2026-12-09", -900m, "home", "food"), T("2026-12-20", -50m, "home", "food")]);
        Assert.Equal(new(-8000m, 0m), r["rent"]);     // all of it on the 1st
        Assert.Equal(new(-750m, -150m), r["food"]);   // 300 of 400 by the 10th; the 20th isn't here yet
        Assert.Equal(new(0m, 0m), r["pay"]);          // not until the 25th
        Assert.Equal(-31000m, Run("2026-12-25", [P(31000m, "work", "pay")])["pay"].Diff);
    }

    [Fact]
    public void Both_grains_expect_the_same_in_total()
    {
        PlannedItem[] items = [P(-8000m, "home", "rent"), P(-1000m, "home", "food")];
        Assert.Equal(-8750m, Run("2026-12-10", items, "main")["home"].Expected);
        Assert.Equal(-8750m, Run("2026-12-10", items).Values.Sum(x => x.Expected));
    }

    [Fact]
    public void Without_history_the_plan_is_spread_evenly()
    {
        Assert.Equal(-100m, Run("2026-12-10", [P(-310m, "home", "gym")])["gym"].Expected);
        Assert.Equal(-100m, Run("2026-12-10", [P(-310m, "home", "rent")], months: [])["rent"].Expected);
        Assert.Equal(-100m, Run("2026-12-10", [P(-310m, null)])[ReportBuilder.Uncategorized].Expected);
    }

    [Fact]
    public void A_line_on_a_whole_main_follows_all_of_it()
    {
        // 18300 of 18400 spent by the 10th.
        Assert.Equal(-1830m, Run("2026-12-10", [P(-1840m, "home")], "main")["home"].Expected);
    }

    [Fact]
    public void Spending_outside_the_plan_is_ahead_of_it() =>
        Assert.Equal(new(0m, -70m), Run("2026-12-10", [], now: [T("2026-12-02", -70m, "home", "gym")])["gym"]);

    [Fact]
    public void Handles_periods_of_several_months_and_parts_of_a_month()
    {
        // December done, January at the 10th: (400 + 300) of 800.
        Assert.Equal(-700m, Run("2027-01-10", [P(-800m, "home", "food")], to: "2027-01-31")["food"].Expected);
        // From the 10th to the 20th: 200 of the 300 spent in those days has been spent on the 10th.
        Assert.Equal(-200m, Run("2026-12-10", [P(-300m, "home", "food")], from: "2026-12-10", to: "2026-12-20")["food"].Expected);
    }

    [Fact]
    public void A_bill_drawn_after_the_turn_of_the_month_is_expected_late()
    {
        ReportTask[] bills = [T("2026-10-30", -100m, "home", "gym"), T("2026-12-01", -100m, "home", "gym")];
        decimal At(string today) => Run(today, [P(-100m, "home", "gym")], from: "2026-12-03", to: "2027-01-02", now: bills)["gym"].Expected;
        Assert.Equal(0m, At("2026-12-29"));
        Assert.Equal(-50m, At("2026-12-30"));
        Assert.Equal(-100m, At("2027-01-01"));
    }

    [Theory]
    [InlineData("2026-11-30", false)]
    [InlineData("2026-12-01", true)]
    [InlineData("2026-12-30", true)]
    [InlineData("2026-12-31", false)] // the whole plan counts on the last day
    public void Only_a_running_period_has_a_pace(string today, bool running) =>
        Assert.Equal(running, BudgetPace.IsRunning(new(2026, 12, 1), new(2026, 12, 31), DateOnly.Parse(today)));
}
