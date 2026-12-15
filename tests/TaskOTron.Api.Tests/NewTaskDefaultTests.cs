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
/// The default category for new manual tasks: saved on the server, validated, cleared, and dropped
/// when its category is deleted. On a throwaway database.
/// </summary>
public class NewTaskDefaultTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-settings-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public NewTaskDefaultTests()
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


    private const string Url = "/api/settings/new-task-default";

    private async Task<NewTaskDefaultDto> Read() => (await _http.GetFromJsonAsync<NewTaskDefaultDto>(Url, Json))!;

    private async Task<(string Main, string Sub)> AnySub()
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        var sub = cats.GetProperty("subs")[0];
        return (sub.GetProperty("mainId").GetString()!, sub.GetProperty("id").GetString()!);
    }

    [Fact]
    public async Task Starts_empty_saves_a_main_and_sub_and_clears()
    {
        Assert.Equal(new NewTaskDefaultDto(null, null), await Read());
        var (main, sub) = await AnySub();

        var put = await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(main, sub), Json);
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        Assert.Equal(new NewTaskDefaultDto(main, sub), await Read());

        await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(main, null), Json);
        Assert.Equal(new NewTaskDefaultDto(main, null), await Read());

        await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(null, null), Json);
        Assert.Equal(new NewTaskDefaultDto(null, null), await Read());
    }

    [Fact]
    public async Task Refuses_unknown_categories_and_a_sub_of_another_main()
    {
        var (main, sub) = await AnySub();
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        var otherMain = cats.GetProperty("mains").EnumerateArray().Select(m => m.GetProperty("id").GetString()!).First(id => id != main);

        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto("nope", null), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(otherMain, sub), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(null, sub), Json)).StatusCode);
        Assert.Equal(new NewTaskDefaultDto(null, null), await Read());
    }

    [Fact]
    public async Task A_deleted_sub_or_main_stops_being_the_default()
    {
        // A fresh main of its own: a main that tasks use cannot be deleted.
        var main = (await (await _http.PostAsJsonAsync("/api/mains", new MainWriteDto("Default test"), Json)).Content.ReadFromJsonAsync<MainDto>(Json))!.Id;
        var sub = (await (await _http.PostAsJsonAsync("/api/subs", new SubWriteDto(main, "Sub"), Json)).Content.ReadFromJsonAsync<SubDto>(Json))!.Id;
        await _http.PutAsJsonAsync(Url, new NewTaskDefaultDto(main, sub), Json);

        Assert.True((await _http.DeleteAsync($"/api/subs/{sub}")).IsSuccessStatusCode);
        Assert.Equal(new NewTaskDefaultDto(main, null), await Read());

        Assert.True((await _http.DeleteAsync($"/api/mains/{main}")).IsSuccessStatusCode);
        Assert.Equal(new NewTaskDefaultDto(null, null), await Read());
    }
}
