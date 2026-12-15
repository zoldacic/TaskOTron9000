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
/// The phone widget ticking a task off: it only ever completes (a stale widget must not reopen a
/// task), answers with the new feed, and a repeating task brings in its next copy. Throwaway database.
/// </summary>
public class WidgetDoneTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-widget-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public WidgetDoneTests()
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

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private async Task<string> AnyMain()
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        return cats.GetProperty("mains")[0].GetProperty("id").GetString()!;
    }

    private static string At(DateTime d) => d.ToString("yyyy-MM-ddTHH:mm");

    private async Task<TodoDto> Create(TodoWriteDto dto)
    {
        var res = await _http.PostAsJsonAsync("/api/todos", dto, Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<TodoDto>(Json))!;
    }

    private async Task<WidgetFeedDto> Done(int id)
    {
        var res = await _http.PostAsync($"/api/widget/tasks/{id}/done?lang=en", null);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<WidgetFeedDto>(Json))!;
    }

    private async Task<TodoDto> Get(int id) => (await _http.GetFromJsonAsync<TodoDto>($"/api/todos/{id}", Json))!;

    [Fact]
    public async Task Done_ticks_off_answers_with_the_new_list_and_never_reopens()
    {
        var main = await AnyMain();
        var today = DateOnly.FromDateTime(DateTime.Now).ToString("yyyy-MM-dd");
        var a = await Create(new TodoWriteDto("Widget A", today, null, DateKind.Due, main));
        var b = await Create(new TodoWriteDto("Widget B", today, null, DateKind.Due, main));

        var feed = await Done(a.Id);
        Assert.DoesNotContain(feed.Tasks, t => t.Id == a.Id);
        Assert.Contains(feed.Tasks, t => t.Id == b.Id);
        Assert.True((await Get(a.Id)).Done);

        // Tapped again from a widget that hasn't caught up: still done, not toggled back.
        await Done(a.Id);
        Assert.True((await Get(a.Id)).Done);

        Assert.Equal(HttpStatusCode.NotFound, (await _http.PostAsync("/api/widget/tasks/999999/done", null)).StatusCode);
    }

    [Fact]
    public async Task Done_on_a_repeating_task_brings_in_the_next_one()
    {
        var main = await AnyMain();
        var today = DateOnly.FromDateTime(DateTime.Now);
        var t = await Create(new TodoWriteDto("Water plants", today.ToString("yyyy-MM-dd"), null, DateKind.Due, main, Recurrence: Recurrence.Weekly));

        var feed = await Done(t.Id);
        Assert.DoesNotContain(feed.Tasks, x => x.Title == "Water plants"); // the next one is next week

        var all = await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json);
        var next = Assert.Single(all!, x => x.Title == "Water plants" && !x.Done);
        Assert.Equal(today.AddDays(7).ToString("yyyy-MM-dd"), next.Due);
    }
}
