using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// Ticking off a repeating task through the real API, against a throwaway database file:
/// the next task appears once, and taking the tick back removes it while it is unchanged.
/// </summary>
public class RecurrenceEndpointTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-recur-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public RecurrenceEndpointTests()
    {
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Backup:Enabled", "false");
            b.ConfigureServices(services =>
            {
                // Never the real database: swap in a temp file before startup migrates/seeds it.
                var existing = services.Where(d => d.ServiceType == typeof(DbContextOptions<AppDbContext>)).ToList();
                foreach (var d in existing) services.Remove(d);
                services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={_dbPath}"));
                // The test server leaves the caller's address empty; present it as this PC.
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

    private async Task<string> AnyAccount()
    {
        var res = await _http.PostAsJsonAsync("/api/bank-accounts", new BankAccountWriteDto("Test account"), Json);
        return (await res.Content.ReadFromJsonAsync<BankAccountDto>(Json))!.Id;
    }

    private async Task<string> AnyMain()
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        return cats.GetProperty("mains")[0].GetProperty("id").GetString()!;
    }

    private async Task<List<TodoDto>> All() => (await _http.GetFromJsonAsync<List<TodoDto>>("/api/todos", Json))!;

    private async Task<TodoDto> Create(Recurrence every, string due = "2030-01-25")
    {
        var res = await _http.PostAsJsonAsync("/api/todos",
            new TodoWriteDto("RECURRING TEST BILL", due, -399m, DateKind.Due, await AnyMain(), Recurrence: every), Json);
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync<TodoDto>(Json))!;
    }

    private Task<HttpResponseMessage> Toggle(int id) => _http.PatchAsync($"/api/todos/{id}/toggle", null);

    private async Task<List<TodoDto>> Bills() => (await All()).Where(t => t.Title == "RECURRING TEST BILL").OrderBy(t => t.Id).ToList();

    [Fact]
    public async Task Ticking_off_creates_the_next_one_and_unticking_takes_it_back()
    {
        var bill = await Create(Recurrence.Monthly);
        Assert.Equal(Recurrence.Monthly, bill.Recurrence);

        (await Toggle(bill.Id)).EnsureSuccessStatusCode();
        var bills = await Bills();
        Assert.Equal(2, bills.Count);
        Assert.True(bills[0].Done);
        Assert.False(bills[1].Done);
        Assert.Equal("2030-02-25", bills[1].Due);
        Assert.Equal(Recurrence.Monthly, bills[1].Recurrence);

        (await Toggle(bill.Id)).EnsureSuccessStatusCode(); // oops — take it back
        bills = await Bills();
        Assert.Single(bills);
        Assert.False(bills[0].Done);

        // Ticking again makes one copy, not two.
        await Toggle(bill.Id);
        await Toggle(bill.Id);
        await Toggle(bill.Id);
        Assert.Equal(2, (await Bills()).Count);
    }

    [Fact]
    public async Task A_changed_next_task_survives_unticking()
    {
        var bill = await Create(Recurrence.Weekly);
        await Toggle(bill.Id);
        var next = (await Bills())[1];
        var edit = new TodoWriteDto(next.Title, next.Due, -450m, DateKind.Due, next.MainId, next.CatIds, Recurrence: next.Recurrence);
        Assert.Null(next.Amount);
        (await _http.PutAsJsonAsync($"/api/todos/{next.Id}", edit, Json)).EnsureSuccessStatusCode();

        await Toggle(bill.Id);
        var bills = await Bills();
        Assert.Equal(2, bills.Count);
        Assert.Equal(-450m, bills[1].Amount);
    }

    [Fact]
    public async Task A_task_that_does_not_repeat_creates_nothing()
    {
        var once = await Create(Recurrence.None);
        await Toggle(once.Id);
        Assert.Single(await Bills());
    }

    [Fact]
    public async Task A_bank_transaction_never_repeats()
    {
        var res = await _http.PostAsJsonAsync("/api/todos",
            new TodoWriteDto("RECURRING TEST BILL", "2030-01-25", -399m, DateKind.Transaction, await AnyMain(), BankAccountId: await AnyAccount(), Recurrence: Recurrence.Monthly), Json);
        var t = await res.Content.ReadFromJsonAsync<TodoDto>(Json);
        Assert.Equal(Recurrence.None, t!.Recurrence);
    }

    [Fact]
    public async Task Daily_times_are_tidied_kept_only_for_daily_and_carried_to_the_next_one()
    {
        var res = await _http.PostAsJsonAsync("/api/todos", new TodoWriteDto("RECURRING TEST BILL", "2030-01-25", null,
            DateKind.Due, await AnyMain(), Recurrence: Recurrence.Daily, AlarmAt: "2030-01-25T08:00",
            RepeatTimes: ["20:00", "8:00", "14:00", "08:00"]), Json);
        var t = (await res.Content.ReadFromJsonAsync<TodoDto>(Json))!;
        Assert.Equal(Recurrence.Daily, t.Recurrence);
        Assert.Equal(["08:00", "14:00", "20:00"], t.RepeatTimes);

        await Toggle(t.Id);
        var next = (await Bills())[1];
        Assert.Equal("2030-01-25T14:00", next.AlarmAt); // the next time, the same day
        Assert.Equal("2030-01-25", next.Due);
        Assert.Equal(["08:00", "14:00", "20:00"], next.RepeatTimes);

        var weekly = new TodoWriteDto(t.Title, t.Due, null, DateKind.Due, t.MainId, Recurrence: Recurrence.Weekly, RepeatTimes: ["09:00"]);
        var saved = await (await _http.PutAsJsonAsync($"/api/todos/{t.Id}", weekly, Json)).Content.ReadFromJsonAsync<TodoDto>(Json);
        Assert.Empty(saved!.RepeatTimes!);

        var bad = new TodoWriteDto(t.Title, t.Due, null, DateKind.Due, t.MainId, Recurrence: Recurrence.Daily, RepeatTimes: ["25:99"]);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync($"/api/todos/{t.Id}", bad, Json)).StatusCode);
    }

    private async Task<InstancesDto> Instances(int id) =>
        (await _http.GetFromJsonAsync<InstancesDto>($"/api/todos/{id}/instances", Json))!;

    private async Task<HttpResponseMessage> SetInstance(int id, string due, bool done, string? time = null) =>
        await _http.PutAsJsonAsync($"/api/todos/{id}/instances", new InstanceWriteDto(due, time, done), Json);

    [Fact]
    public async Task Each_occurrence_can_be_ticked_off_also_afterwards_and_taken_back()
    {
        var today = DateOnly.FromDateTime(DateTime.Now);
        string Iso(DateOnly d) => d.ToString("yyyy-MM-dd");
        var bill = await Create(Recurrence.Weekly, Iso(today.AddDays(-14)));

        // Only the open, overdue one so far: the series began then.
        var list = await Instances(bill.Id);
        Assert.Equal(bill.Id, list.CurrentId);
        var only = Assert.Single(list.Instances);
        Assert.True(only.Current);

        // Ticking it off brings in the next (today: missed weeks are skipped)...
        (await SetInstance(bill.Id, Iso(today.AddDays(-14)), true)).EnsureSuccessStatusCode();
        list = await Instances(bill.Id);
        Assert.Equal([Iso(today), Iso(today.AddDays(-7)), Iso(today.AddDays(-14))], list.Instances.Select(i => i.Due));
        Assert.Equal([false, false, true], list.Instances.Select(i => i.Done));
        Assert.True(list.Instances[0].Current);

        // ...and the skipped week can be ticked off afterwards, dated that day.
        (await SetInstance(bill.Id, Iso(today.AddDays(-7)), true)).EnsureSuccessStatusCode();
        var record = (await Bills()).Single(b => b.Due == Iso(today.AddDays(-7)));
        Assert.True(record.Done);
        Assert.Equal(Iso(today.AddDays(-7)), record.DoneAt);
        Assert.Equal(Recurrence.None, record.Recurrence); // ticking it again brings in nothing
        Assert.Equal(bill.Id, record.SeriesId);
        Assert.Equal(3, (await Bills()).Count);

        // Taking that tick back removes the record again.
        (await SetInstance(record.Id, Iso(today.AddDays(-7)), false)).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Bills()).Count);
        Assert.False((await Instances(bill.Id)).Instances[1].Done);

        // A day that is no occurrence is refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await SetInstance(bill.Id, Iso(today.AddDays(-3)), true)).StatusCode);
    }

    [Fact]
    public async Task Several_times_a_day_ticks_each_time()
    {
        var today = DateOnly.FromDateTime(DateTime.Now);
        var day = today.AddDays(-1).ToString("yyyy-MM-dd");
        var res = await _http.PostAsJsonAsync("/api/todos", new TodoWriteDto("RECURRING TEST BILL", day, null, DateKind.Due,
            await AnyMain(), Recurrence: Recurrence.Daily, AlarmAt: day + "T20:00", RepeatTimes: ["08:00", "20:00"]), Json);
        var pills = (await res.Content.ReadFromJsonAsync<TodoDto>(Json))!;

        var list = await Instances(pills.Id);
        Assert.Equal([("20:00", true), ("08:00", false)], list.Instances.Select(i => (i.Time!, i.Current)));

        (await SetInstance(pills.Id, day, true, "08:00")).EnsureSuccessStatusCode();
        var record = (await Bills()).Single(b => b.Done);
        Assert.Equal(day + "T08:00", record.AlarmAt);
        Assert.Equal(HttpStatusCode.BadRequest, (await SetInstance(pills.Id, day, true, "12:00")).StatusCode);
    }

    [Fact]
    public async Task Editing_can_turn_repetition_on_and_off()
    {
        var t = await Create(Recurrence.None);
        var on = new TodoWriteDto(t.Title, t.Due, t.Amount, DateKind.Due, t.MainId, t.CatIds, Recurrence: Recurrence.Yearly);
        var saved = await (await _http.PutAsJsonAsync($"/api/todos/{t.Id}", on, Json)).Content.ReadFromJsonAsync<TodoDto>(Json);
        Assert.Equal(Recurrence.Yearly, saved!.Recurrence);
    }
}
