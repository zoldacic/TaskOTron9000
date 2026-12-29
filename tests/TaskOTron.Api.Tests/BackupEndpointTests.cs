using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Endpoints;
using TaskOTron.Api.Models;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// Backups from the app, through the real API, against a throwaway database and backup folder:
/// back up, download, and restore (which first backs up the current state).
/// </summary>
public class BackupEndpointTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), $"taskotron-bk-{Guid.NewGuid():N}");
    private string DbPath => Path.Combine(_dir, "live.db");
    private string Backups => Path.Combine(_dir, "backups");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public BackupEndpointTests()
    {
        Directory.CreateDirectory(_dir);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Backup:Enabled", "false");
            b.UseSetting("Backup:Folder", Backups);
            b.ConfigureServices(services =>
            {
                foreach (var d in services.Where(d => d.ServiceType == typeof(DbContextOptions<AppDbContext>)).ToList())
                    services.Remove(d);
                services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={DbPath}"));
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
        Directory.Delete(_dir, recursive: true);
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

    private async Task<List<string>> Titles() =>
        (await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json))!.Select(t => t.Title).ToList();

    private async Task AddTask(string title)
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        var main = cats.GetProperty("mains")[0].GetProperty("id").GetString();
        (await _http.PostAsJsonAsync("/api/todos", new TodoWriteDto(title, "2030-01-02", null, DateKind.Due, main), Json)).EnsureSuccessStatusCode();
    }

    private async Task<BackupEndpoints.BackupDto> BackUpNow()
    {
        var res = await _http.PostAsync("/api/backups", null);
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<BackupEndpoints.BackupDto>(Json))!;
    }

    [Fact]
    public async Task Backs_up_lists_and_downloads()
    {
        var made = await BackUpNow();
        Assert.Matches(@"^taskotron-\d{8}-\d{6}\.db$", made.Name);
        Assert.True(made.Size > 0);

        var list = await _http.GetFromJsonAsync<List<BackupEndpoints.BackupDto>>("/api/backups", Json);
        Assert.Equal(made.Name, Assert.Single(list!).Name);

        var bytes = await _http.GetByteArrayAsync($"/api/backups/{made.Name}");
        Assert.Equal("SQLite format 3", System.Text.Encoding.ASCII.GetString(bytes, 0, 15));
    }

    [Fact]
    public async Task Restore_brings_the_data_back_and_keeps_a_backup_of_what_was_replaced()
    {
        await AddTask("BEFORE BACKUP");
        var backup = await BackUpNow();
        await AddTask("AFTER BACKUP");
        Assert.Contains("AFTER BACKUP", await Titles());

        await Task.Delay(1100); // a distinct timestamp for the safety backup
        var res = await _http.PostAsync($"/api/backups/{backup.Name}/restore", null);
        res.EnsureSuccessStatusCode();
        var result = await res.Content.ReadFromJsonAsync<BackupEndpoints.RestoreResultDto>(Json);

        var titles = await Titles();
        Assert.Contains("BEFORE BACKUP", titles);
        Assert.DoesNotContain("AFTER BACKUP", titles);

        // The safety backup holds the replaced state, so the restore can be undone.
        Assert.NotEqual(backup.Name, result!.SafetyBackup);
        (await _http.PostAsync($"/api/backups/{result.SafetyBackup}/restore", null)).EnsureSuccessStatusCode();
        Assert.Contains("AFTER BACKUP", await Titles());
    }

    [Fact]
    public async Task A_backup_from_before_a_database_change_is_brought_up_to_date()
    {
        // A backup at the schema before repeating tasks existed (no Recurrence columns).
        Directory.CreateDirectory(Backups);
        var old = Path.Combine(Backups, "taskotron-20261101-120000.db");
        await using (var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={old};Pooling=False").Options))
        {
            db.GetInfrastructure().GetRequiredService<Microsoft.EntityFrameworkCore.Migrations.IMigrator>()
                .Migrate("20260913135616_AddBudgets");
            await db.Database.ExecuteSqlRawAsync(
                "INSERT INTO Mains (Id, Name) VALUES ('m1', 'Mat'); " +
                "INSERT INTO Todos (Title, Done, DateKind, MainId) VALUES ('FROM OLD BACKUP', 0, 0, 'm1');");
        }
        SqliteConnection.ClearAllPools();

        (await _http.PostAsync("/api/backups/taskotron-20261101-120000.db/restore", null)).EnsureSuccessStatusCode();
        var todos = await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json);
        var t = Assert.Single(todos!);
        Assert.Equal("FROM OLD BACKUP", t.Title);
        Assert.Equal(Recurrence.None, t.Recurrence);
    }

    [Theory]
    [InlineData("taskotron.db")]
    [InlineData("..%2Flive.db")]
    [InlineData("taskotron-20261212-143659.db")] // well-formed, but no such file
    public async Task Unknown_or_foreign_names_are_not_found(string name)
    {
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync($"/api/backups/{name}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.PostAsync($"/api/backups/{name}/restore", null)).StatusCode);
    }

    [Fact]
    public async Task A_file_that_is_not_a_taskotron_database_is_refused_and_nothing_changes()
    {
        await AddTask("KEEP ME");
        Directory.CreateDirectory(Backups);
        var foreign = Path.Combine(Backups, "taskotron-20200101-000000.db");
        await using (var c = new SqliteConnection($"Data Source={foreign};Pooling=False"))
        {
            await c.OpenAsync();
            await using var cmd = c.CreateCommand();
            cmd.CommandText = "CREATE TABLE Other (Id INTEGER)";
            await cmd.ExecuteNonQueryAsync();
        }

        var res = await _http.PostAsync("/api/backups/taskotron-20200101-000000.db/restore", null);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Contains("KEEP ME", await Titles());
    }
}
