using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// A budget suggested from earlier months: the means, the scaling, and saving and comparing it.
/// On a throwaway database.
/// </summary>
public class BudgetBaselineTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-budgetbase-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public BudgetBaselineTests()
    {
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Backup:Enabled", "false");
            b.UseSetting("Alarms:Enabled", "false");
            b.ConfigureServices(services =>
            {
                // Never the real database: swap in a temp file before startup migrates/seeds it.
                foreach (var d in services.Where(d => d.ServiceType == typeof(DbContextOptions<AppDbContext>)).ToList()) services.Remove(d);
                services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={_dbPath}"));
                services.AddSingleton<IStartupFilter, LocalCaller>();
            });
        });
        _http = _factory.CreateClient();
    }

    public void Dispose()
    {
        _http.Dispose();
        _factory.Dispose();
        SqliteConnection.ClearAllPools();
        foreach (var f in new[] { _dbPath, _dbPath + "-wal", _dbPath + "-shm" }) if (File.Exists(f)) File.Delete(f);
        GC.SuppressFinalize(this);
    }

    private sealed class LocalCaller : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (ctx, nxt) => { ctx.Connection.RemoteIpAddress = IPAddress.Loopback; await nxt(); });
            next(app);
        };
    }

    private static ReportTask T(string due, decimal? amount, string? main, params string[] cats) =>
        new(DateOnly.Parse(due), amount, main, cats);

    private static readonly DateOnly Jan1 = new(2027, 1, 1), Jan31 = new(2027, 1, 31);

    [Fact]
    public void Takes_the_mean_over_every_chosen_month()
    {
        var tasks = new[]
        {
            T("2026-10-01", -300m, "home", "food"), T("2026-10-31", -100m, "home", "food"),
            T("2026-11-15", -200m, "home", "food"),
            T("2026-11-15", -90m, "home", "gym"),          // nothing in October: halved
            T("2026-11-20", -60m, "home", "food", "gym"),  // counts once, under its first sub
            T("2026-11-25", 1000m, "work"), T("2026-10-25", 500m, "work"),
            T("2026-11-25", null, "home", "food"),
            T("2026-09-30", -999m, "home", "food"), T("2026-12-01", -999m, "home", "food"),
        };
        var lines = BudgetBaseline.Build(tasks, ["2026-10", "2026-11"], Jan1, Jan31);
        Assert.Equal(
            [new("home", "food", -330m), new("home", "gym", -45m), new("work", null, 750m)],
            lines.OrderBy(l => l.Amount));
    }

    [Theory]
    [InlineData("2027-02-01", "2027-02-28", 1)]
    [InlineData("2027-01-01", "2027-03-31", 3)]
    [InlineData("2026-12-01", "2027-01-31", 2)]
    [InlineData("2027-04-16", "2027-05-31", 1.516129)] // a month from the 16th, then 16 of 31 days
    [InlineData("2026-12-03", "2027-01-02", 1)]
    [InlineData("2027-01-31", "2027-03-30", 2)]
    public void Scales_to_the_length_of_the_period(string from, string to, double months) =>
        Assert.Equal((decimal)months, BudgetBaseline.MonthsIn(DateOnly.Parse(from), DateOnly.Parse(to)), 5);

    [Theory]
    [InlineData("2026-12-03", "2027-01-02", true)]
    [InlineData("2026-12-03", "2027-03-02", true)]
    [InlineData("2027-01-31", "2027-02-27", true)]
    [InlineData("2026-12-03", "2027-01-03", false)]
    [InlineData("2026-12-03", "2026-12-31", false)]
    [InlineData("2026-12-03", "2026-12-02", false)]
    public void A_budget_covers_whole_months(string from, string to, bool whole) =>
        Assert.Equal(whole, BudgetMonth.IsWhole(DateOnly.Parse(from), DateOnly.Parse(to)));

    [Fact]
    public void Months_start_on_the_same_day_as_the_period()
    {
        // The same bill, drawn on the last of October and, for November, on 1 December.
        var tasks = new[] { T("2026-10-30", -100m, "home", "bill"), T("2026-12-01", -100m, "home", "bill"), T("2026-12-03", -999m, "home", "bill") };
        var line = Assert.Single(BudgetBaseline.Build(tasks, ["2026-10", "2026-11"], new(2027, 1, 3), new(2027, 2, 2)));
        Assert.Equal(-100m, line.Amount);
        Assert.Equal("2026-11", BudgetMonth.Name(new(2026, 12, 2), 3));
        Assert.Equal("2026-12", BudgetMonth.Name(new(2027, 1, 2), 3));
        Assert.Equal("2027-02", BudgetMonth.Name(new(2027, 2, 28), 31)); // February has no 31st
        Assert.Equal("2027-02", BudgetMonth.Name(new(2027, 3, 30), 31));
    }

    [Fact]
    public async Task A_saved_suggestion_is_compared_with_tasks_added_later()
    {
        // A category of its own, so the sample tasks don't take part.
        var main = (await (await _http.PostAsJsonAsync("/api/mains", new MainWriteDto("Budget test"))).Content.ReadFromJsonAsync<MainDto>())!.Id;
        var sub = (await (await _http.PostAsJsonAsync("/api/subs", new SubWriteDto(main, "Food"))).Content.ReadFromJsonAsync<SubDto>())!.Id;
        async Task Spend(string due, decimal amount) =>
            (await _http.PostAsJsonAsync("/api/todos", new { title = "x", due, amount, dateKind = "due", mainId = main, catIds = new[] { sub } }))
                .EnsureSuccessStatusCode();
        await Spend("2025-10-05", -400m);
        await Spend("2025-11-05", -200m);

        var b = (await _http.GetFromJsonAsync<BudgetBaselineDto>("/api/budgets/baseline?months=2025-11,2025-10&from=2027-01-01&to=2027-01-31"))!;
        Assert.Equal(1m, b.Months);
        Assert.Equal(new BudgetBaselineLineDto(main, sub, -300m), Assert.Single(b.Lines));

        var write = new BudgetWriteDto("January", "2027-01-01", "2027-01-31", ["2025-11", "2025-10"],
            [new BudgetItemWriteDto("Food", -250m, MainId: main, CatIds: [sub])]);
        var res = await _http.PostAsJsonAsync("/api/budgets", write);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var saved = (await res.Content.ReadFromJsonAsync<BudgetDto>())!;
        Assert.Equal(["2025-10", "2025-11"], saved.BaselineMonths);

        await Spend("2027-01-10", -260m);
        foreach (var by in new[] { "main", "sub" })
        {
            var c = (await _http.GetFromJsonAsync<BudgetCompareDto>($"/api/budgets/{saved.Id}/comparison?groupBy={by}"))!;
            var row = c.Rows.Single(r => r.Id == (by == "sub" ? sub : main));
            Assert.Equal((-250m, -260m, -10m, -300m), (row.Planned, row.Actual, row.Diff, row.Usual));
        }

        // Filling is for empty budgets only; leaving the months out keeps them.
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync($"/api/budgets/{saved.Id}", write)).StatusCode);
        await _http.PutAsJsonAsync($"/api/budgets/{saved.Id}", new { name = "Jan", from = "2027-01-01", to = "2027-01-31" });
        var after = (await _http.GetFromJsonAsync<BudgetDto>($"/api/budgets/{saved.Id}"))!;
        Assert.Equal(2, after.BaselineMonths.Count);
        Assert.Single(after.Items);
        Assert.Equal(2, (await _http.GetFromJsonAsync<List<BudgetSummaryDto>>("/api/budgets"))!.Single(x => x.Id == saved.Id).BaselineMonths.Count);
    }

    [Fact]
    public async Task Fills_an_empty_budget_and_refuses_bad_months()
    {
        var b = (await (await _http.PostAsJsonAsync("/api/budgets", new BudgetWriteDto("Empty", "2027-01-01", "2027-01-31"))).Content.ReadFromJsonAsync<BudgetDto>())!;
        Assert.Empty(b.BaselineMonths);
        var fill = new BudgetWriteDto("Empty", "2027-01-01", "2027-01-31", ["2026-11"], [new BudgetItemWriteDto("A", -1m), new BudgetItemWriteDto("B", -2m)]);
        Assert.Equal(HttpStatusCode.OK, (await _http.PutAsJsonAsync($"/api/budgets/{b.Id}", fill)).StatusCode);
        Assert.Equal(["A", "B"], (await _http.GetFromJsonAsync<BudgetDto>($"/api/budgets/{b.Id}"))!.Items.Select(i => i.Title));

        var bad = new BudgetWriteDto("Bad", "2027-01-01", "2027-01-31", ["2026-13"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PostAsJsonAsync("/api/budgets", bad)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync("/api/budgets/baseline?months=nov&from=2027-01-01&to=2027-01-31")).StatusCode);
    }
}
