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
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// Changing several planned amounts at once, on a throwaway database.
/// </summary>
public class BudgetAmountTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-budgetamount-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public BudgetAmountTests()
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

    [Fact]
    public async Task Changes_all_amounts_or_none()
    {
        var made = await _http.PostAsJsonAsync("/api/budgets", new BudgetWriteDto("B", "2026-12-03", "2027-01-02", [],
            [new("Food", -100m, Note: "n"), new("Rent", -200m), new("Coffee", null, 2m, -30m)]));
        var b = (await made.Content.ReadFromJsonAsync<BudgetDto>())!;
        var (food, rent, coffee) = (b.Items[0], b.Items[1], b.Items[2]);
        async Task<HttpStatusCode> Put(string id, params BudgetAmountDto[] a) => (await _http.PutAsJsonAsync($"/api/budgets/{id}/amounts", a)).StatusCode;
        async Task<List<BudgetItemDto>> Items() => (await _http.GetFromJsonAsync<BudgetDto>($"/api/budgets/{b.Id}"))!.Items;

        Assert.Equal(HttpStatusCode.BadRequest, await Put(b.Id, new(food.Id, -1m), new(999999, -1m)));
        Assert.Equal(HttpStatusCode.BadRequest, await Put(b.Id, new(food.Id, -1m), new(coffee.Id, -1m)));
        Assert.Equal(HttpStatusCode.NotFound, await Put("nope", new BudgetAmountDto(food.Id, -1m)));
        Assert.Equal([-100m, -200m, -60m], (await Items()).Select(i => i.Amount));

        Assert.Equal(HttpStatusCode.OK, await Put(b.Id, new(food.Id, -150m), new(rent.Id, -250m)));
        var after = await Items();
        Assert.Equal([-150m, -250m, -60m], after.Select(i => i.Amount));
        Assert.Equal("n", after[0].Note);
    }

    [Fact]
    public async Task Refuses_a_period_that_is_not_whole_months() =>
        Assert.Equal(HttpStatusCode.BadRequest,
            (await _http.PostAsJsonAsync("/api/budgets", new BudgetWriteDto("B", "2026-12-03", "2027-01-03"))).StatusCode);
}
