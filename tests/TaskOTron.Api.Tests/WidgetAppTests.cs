using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TaskOTron.Api.Data;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>
/// The widget's self-update: the server offers the version build.ps1 published and its APK, and
/// answers 404 while nothing has been published. Throwaway database and release folder.
/// </summary>
public class WidgetAppTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-widgetapp-{Guid.NewGuid():N}.db");
    private readonly string _release = Path.Combine(Path.GetTempPath(), $"taskotron-release-{Guid.NewGuid():N}");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public WidgetAppTests()
    {
        Directory.CreateDirectory(_release);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Backup:Enabled", "false");
            b.UseSetting("Alarms:Enabled", "false");
            b.UseSetting("Widget:ReleaseDir", _release);
            b.ConfigureServices(services =>
            {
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
        Directory.Delete(_release, true);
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
    public async Task Offers_the_published_version_and_its_apk()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/widget/app")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/widget/app.apk")).StatusCode);

        File.WriteAllText(Path.Combine(_release, "version.json"), """{"versionCode":8,"versionName":"1.7"}""");
        File.WriteAllBytes(Path.Combine(_release, "taskotron-widget.apk"), [0x50, 0x4B, 3, 4]);

        var version = await _http.GetAsync("/api/widget/app");
        Assert.Equal(HttpStatusCode.OK, version.StatusCode);
        Assert.Equal("""{"versionCode":8,"versionName":"1.7"}""", await version.Content.ReadAsStringAsync());
        Assert.True(version.Headers.CacheControl?.NoStore);

        var apk = await _http.GetAsync("/api/widget/app.apk");
        Assert.Equal(HttpStatusCode.OK, apk.StatusCode);
        Assert.Equal("application/vnd.android.package-archive", apk.Content.Headers.ContentType?.MediaType);
        Assert.Equal([0x50, 0x4B, 3, 4], await apk.Content.ReadAsByteArrayAsync());
    }
}
