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
/// Saved spending reports: settings are kept, replaced and deleted, and bad ones refused.
/// On a throwaway database.
/// </summary>
public class SavedReportTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-savedreport-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public SavedReportTests()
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

    private const string Url = "/api/saved-reports";
    private static readonly ReportSettingsDto Year = new("year", null, null, null, "main", "bars", "bars");

    private async Task<List<SavedReportDto>> All() => (await _http.GetFromJsonAsync<List<SavedReportDto>>(Url))!;

    [Fact]
    public async Task Saves_overwrites_and_deletes_a_report()
    {
        Assert.Empty(await All());
        var res = await _http.PostAsJsonAsync(Url, new SavedReportWriteDto(" Car ", Year));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var row = Assert.Single(await All());
        Assert.Equal("Car", row.Name);
        Assert.Equal(Year, row.Settings); // null categories = all, kept apart from none

        var custom = new ReportSettingsDto("custom", "2026-01-05", "2026-02-06", [], "sub", "line", "donut");
        Assert.Equal(HttpStatusCode.OK, (await _http.PutAsJsonAsync($"{Url}/{row.Id}", new SavedReportWriteDto("Car", custom))).StatusCode);
        var after = Assert.Single(await All()).Settings;
        Assert.Equal(custom with { Categories = null }, after with { Categories = null });
        Assert.Empty(after.Categories!);

        Assert.Equal(HttpStatusCode.NoContent, (await _http.DeleteAsync($"{Url}/{row.Id}")).StatusCode);
        Assert.Empty(await All());
        Assert.Equal(HttpStatusCode.NotFound, (await _http.DeleteAsync($"{Url}/{row.Id}")).StatusCode);
    }

    [Fact]
    public async Task Refuses_a_taken_name_and_bad_settings()
    {
        await _http.PostAsJsonAsync(Url, new SavedReportWriteDto("Car", Year));
        async Task Refused(HttpStatusCode code, string name, ReportSettingsDto? s) =>
            Assert.Equal(code, (await _http.PostAsJsonAsync(Url, new { name, settings = s })).StatusCode);

        await Refused(HttpStatusCode.Conflict, "Car", Year);
        await Refused(HttpStatusCode.BadRequest, " ", Year);
        await Refused(HttpStatusCode.BadRequest, "No settings", null);
        await Refused(HttpStatusCode.BadRequest, "Period", Year with { Period = "decade" });
        await Refused(HttpStatusCode.BadRequest, "Dates", Year with { Period = "custom", From = "2026-01-05" });
        Assert.Single(await All());
    }
}
