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
/// Task alarms over the API: setting, re-arming, carrying to the next copy of a repeating task,
/// and the push subscription endpoints. On a throwaway database, with the alarm checker off.
/// </summary>
public class AlarmTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-alarm-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public AlarmTests()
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

    private async Task<TodoDto> Put(int id, TodoWriteDto dto) =>
        (await (await _http.PutAsJsonAsync($"/api/todos/{id}", dto, Json)).Content.ReadFromJsonAsync<TodoDto>(Json))!;

    [Fact]
    public async Task An_alarm_is_saved_and_a_past_one_never_rings()
    {
        var main = await AnyMain();
        var later = DateTime.Now.AddDays(2);
        var t = await Create(new TodoWriteDto("Call dentist", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(later)));
        Assert.Equal(At(later), t.AlarmAt);
        Assert.False(t.AlarmSent);

        var past = await Create(new TodoWriteDto("Old", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddHours(-1))));
        Assert.True(past.AlarmSent);

        var bad = await _http.PostAsJsonAsync("/api/todos", new TodoWriteDto("X", "2030-01-02", null, DateKind.Due, main, AlarmAt: "tomorrow"), Json);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public async Task Changing_the_time_rearms_and_keeping_it_does_not()
    {
        var main = await AnyMain();
        var t = await Create(new TodoWriteDto("Pay rent", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddDays(1))));
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            (await db.Todos.FindAsync(t.Id))!.AlarmSent = true; // as if it had rung
            await db.SaveChangesAsync();
        }
        Assert.True((await Put(t.Id, new TodoWriteDto("Pay rent!", "2030-01-02", null, DateKind.Due, main, AlarmAt: t.AlarmAt))).AlarmSent);
        Assert.False((await Put(t.Id, new TodoWriteDto("Pay rent!", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddDays(3))))).AlarmSent);
        Assert.Null((await Put(t.Id, new TodoWriteDto("Pay rent!", "2030-01-02", null, DateKind.Due, main))).AlarmAt);
    }

    [Fact]
    public async Task Due_alarms_are_open_unsent_and_past_their_time()
    {
        var main = await AnyMain();
        var soon = await Create(new TodoWriteDto("Soon", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddMinutes(2))));
        await Create(new TodoWriteDto("Later", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddDays(1))));
        await Create(new TodoWriteDto("None", "2030-01-02", null, DateKind.Due, main));
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var now = DateTime.Now.AddMinutes(5);
        Assert.Equal([soon.Id], await AlarmRules.Due(db.Todos, now).Select(t => t.Id).ToListAsync());

        (await db.Todos.FindAsync(soon.Id))!.Done = true;
        await db.SaveChangesAsync();
        Assert.Empty(await AlarmRules.Due(db.Todos, now).ToListAsync());
    }

    [Fact]
    public async Task Ticking_off_a_repeating_task_moves_its_alarm_with_the_date()
    {
        var main = await AnyMain();
        var due = DateOnly.FromDateTime(DateTime.Now).AddDays(3);
        var at = due.AddDays(-1).ToDateTime(new TimeOnly(8, 30)); // the day before, 08:30
        var t = await Create(new TodoWriteDto("Bin day", due.ToString("yyyy-MM-dd"), null, DateKind.Due, main,
            Recurrence: Recurrence.Weekly, AlarmAt: At(at)));
        await _http.PatchAsync($"/api/todos/{t.Id}/toggle", null);
        var all = await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json);
        var next = all!.Single(x => x.Id != t.Id && x.Title == "Bin day");
        Assert.Equal(due.AddDays(7).ToString("yyyy-MM-dd"), next.Due);
        Assert.Equal(At(at.AddDays(7)), next.AlarmAt);
        Assert.False(next.AlarmSent);
    }

    [Fact]
    public async Task Restore_keeps_the_alarm()
    {
        var main = await AnyMain();
        var t = await Create(new TodoWriteDto("Gym", "2030-01-02", null, DateKind.Due, main, AlarmAt: At(DateTime.Now.AddDays(1))));
        await _http.DeleteAsync($"/api/todos/{t.Id}");
        await _http.PostAsJsonAsync("/api/todos/restore", new[] { t }, Json);
        var back = await _http.GetFromJsonAsync<TodoDto>($"/api/todos/{t.Id}", Json);
        Assert.Equal(t.AlarmAt, back!.AlarmAt);
        Assert.False(back.AlarmSent);
    }

    [Fact]
    public async Task A_browser_can_subscribe_and_unsubscribe()
    {
        var key = await _http.GetFromJsonAsync<JsonElement>("/api/push/key");
        var pub = key.GetProperty("publicKey").GetString()!;
        Assert.Equal(65, B64Url.Decode(pub).Length);
        // The same key every time: it is stored, not made per request.
        Assert.Equal(pub, (await _http.GetFromJsonAsync<JsonElement>("/api/push/key")).GetProperty("publicKey").GetString());

        using var browser = System.Security.Cryptography.ECDiffieHellman.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var p256 = B64Url.Encode(WebPushCrypto.PublicPoint(browser));
        var auth = B64Url.Encode(new byte[16]);
        const string endpoint = "https://push.example.test/abc";

        var bad = await _http.PostAsJsonAsync("/api/push/subscriptions", new PushSubscriptionDto("http://push.example.test/x", new PushKeysDto(p256, auth)), Json);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var badKey = await _http.PostAsJsonAsync("/api/push/subscriptions", new PushSubscriptionDto(endpoint, new PushKeysDto("abc", auth)), Json);
        Assert.Equal(HttpStatusCode.BadRequest, badKey.StatusCode);

        var ok = await _http.PostAsJsonAsync("/api/push/subscriptions", new PushSubscriptionDto(endpoint, new PushKeysDto(p256, auth)), Json);
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.True(await Subscribed(endpoint));

        await _http.PostAsJsonAsync("/api/push/unsubscribe", new PushEndpointDto(endpoint), Json);
        Assert.False(await Subscribed(endpoint));
    }

    private async Task<bool> Subscribed(string endpoint)
    {
        var res = await _http.PostAsJsonAsync("/api/push/status", new PushEndpointDto(endpoint), Json);
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("subscribed").GetBoolean();
    }
}
