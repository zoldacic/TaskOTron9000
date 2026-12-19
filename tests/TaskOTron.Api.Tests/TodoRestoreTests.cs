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
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// Undo of a delete: POST /api/todos/restore puts tasks back with their id, done state and
/// categories, on a throwaway database.
/// </summary>
public class TodoRestoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-restore-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public TodoRestoreTests()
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

    private async Task<List<TodoDto>> Todos() => (await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json))!;

    [Fact]
    public async Task Deleted_tasks_come_back_unchanged()
    {
        var before = await Todos();
        var gone = before.Where(t => t.CatIds.Count > 0).Take(2).Append(before.First(t => t.Done)).DistinctBy(t => t.Id).ToList();
        var del = await _http.PostAsJsonAsync("/api/todos/bulk-delete", new { ids = gone.Select(t => t.Id) });
        del.EnsureSuccessStatusCode();
        Assert.Equal(before.Count - gone.Count, (await Todos()).Count);

        var res = await _http.PostAsJsonAsync("/api/todos/restore", gone, Json);
        res.EnsureSuccessStatusCode();
        Assert.Equal(gone.Count, (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("restored").GetInt32());

        var after = await Todos();
        Assert.Equal(before.Count, after.Count);
        foreach (var g in gone)
        {
            var t = after.Single(x => x.Id == g.Id);
            Assert.Equal(g with { CatIds = null!, RepeatTimes = null }, t with { CatIds = null!, RepeatTimes = null });
            Assert.Equal(g.RepeatTimes, t.RepeatTimes);
            Assert.Equal(g.CatIds.Order(), t.CatIds.Order());
        }
    }

    [Fact]
    public async Task Tasks_whose_id_is_in_use_are_skipped()
    {
        var existing = (await Todos()).First();
        var res = await _http.PostAsJsonAsync("/api/todos/restore", new[] { existing with { Title = "OTHER" } }, Json);
        Assert.Equal(0, (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("restored").GetInt32());
        Assert.Equal(existing.Title, (await Todos()).Single(t => t.Id == existing.Id).Title);
    }
}
