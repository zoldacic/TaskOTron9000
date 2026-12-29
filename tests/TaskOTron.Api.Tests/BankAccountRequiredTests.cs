using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// A transaction must belong to a bank account: creating, editing and importing one without
/// is refused; bulk-account sets it on existing tasks. On a throwaway database.
/// </summary>
public class BankAccountRequiredTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-acct-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public BankAccountRequiredTests()
    {
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Backup:Enabled", "false");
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

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private async Task<string> AnyMain()
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        return cats.GetProperty("mains")[0].GetProperty("id").GetString()!;
    }

    private async Task<string> NewAccount(string name)
    {
        var res = await _http.PostAsJsonAsync("/api/bank-accounts", new BankAccountWriteDto(name), Json);
        return (await res.Content.ReadFromJsonAsync<BankAccountDto>(Json))!.Id;
    }

    [Fact]
    public async Task A_transaction_needs_a_bank_account()
    {
        var main = await AnyMain();
        var without = await _http.PostAsJsonAsync("/api/todos",
            new TodoWriteDto("ICA", "2030-01-02", -100m, DateKind.Transaction, main), Json);
        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);

        var acct = await NewAccount("Card");
        var with = await _http.PostAsJsonAsync("/api/todos",
            new TodoWriteDto("ICA", "2030-01-02", -100m, DateKind.Transaction, main, BankAccountId: acct), Json);
        Assert.Equal(HttpStatusCode.Created, with.StatusCode);
        var t = (await with.Content.ReadFromJsonAsync<TodoDto>(Json))!;

        // Editing it to have no account is refused too; a plain to-do needs none.
        var cleared = await _http.PutAsJsonAsync($"/api/todos/{t.Id}",
            new TodoWriteDto("ICA", "2030-01-02", -100m, DateKind.Transaction, main), Json);
        Assert.Equal(HttpStatusCode.BadRequest, cleared.StatusCode);
        var todo = await _http.PostAsJsonAsync("/api/todos", new TodoWriteDto("Call bank", "2030-01-02", null, DateKind.Due, main), Json);
        Assert.Equal(HttpStatusCode.Created, todo.StatusCode);
    }

    [Fact]
    public async Task A_task_that_is_no_transaction_needs_a_do_it_date()
    {
        var main = await AnyMain();
        var dto = new TodoWriteDto("Call bank", null, null, DateKind.Due, main);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PostAsJsonAsync("/api/todos", dto, Json)).StatusCode);

        var res = await _http.PostAsJsonAsync("/api/todos", dto with { Due = "2030-01-02" }, Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var t = (await res.Content.ReadFromJsonAsync<TodoDto>(Json))!;
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync($"/api/todos/{t.Id}", dto, Json)).StatusCode);
    }

    [Fact]
    public async Task Import_needs_a_bank_account()
    {
        var main = await AnyMain();
        var res = await _http.PostAsJsonAsync("/api/import/commit",
            new ImportCommitRequest([new ImportCommitRow("ICA", "2030-01-02", -100m, [], main)]), Json);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Bulk_account_sets_the_account_of_many_tasks()
    {
        var main = await AnyMain();
        var a = await NewAccount("A");
        var b = await NewAccount("B");
        var ids = new List<int>();
        for (var i = 0; i < 2; i++)
        {
            var r = await _http.PostAsJsonAsync("/api/todos",
                new TodoWriteDto($"T{i}", "2030-01-02", -1m, DateKind.Transaction, main, BankAccountId: a), Json);
            ids.Add((await r.Content.ReadFromJsonAsync<TodoDto>(Json))!.Id);
        }
        var res = await _http.PostAsJsonAsync("/api/todos/bulk-account", new BulkAccountDto(ids, b), Json);
        Assert.Equal(2, (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("updated").GetInt32());
        foreach (var id in ids)
            Assert.Equal(b, (await _http.GetFromJsonAsync<TodoDto>($"/api/todos/{id}", Json))!.BankAccountId);

        var bad = await _http.PostAsJsonAsync("/api/todos/bulk-account", new BulkAccountDto(ids, "nope"), Json);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }
}
