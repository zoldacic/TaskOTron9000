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
/// Names for bank texts: /api/title-aliases saves, renames and deletes them, on a
/// throwaway database.
/// </summary>
public class TitleAliasTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-alias-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public TitleAliasTests()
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

    private async Task<List<TitleAliasDto>> All() =>
        (await _http.GetFromJsonAsync<List<TitleAliasDto>>("/api/title-aliases"))!;

    [Fact]
    public async Task Saves_renames_and_deletes_an_alias()
    {
        (await _http.PutAsJsonAsync("/api/title-aliases", new TitleAliasDto("  46730396076 ", "Mamma"))).EnsureSuccessStatusCode();
        (await _http.PutAsJsonAsync("/api/title-aliases", new TitleAliasDto("OK-Q8 BANK A;X", "OKQ8 card"))).EnsureSuccessStatusCode();
        Assert.Equal([new TitleAliasDto("46730396076", "Mamma"), new TitleAliasDto("ok-q8 bank a;x", "OKQ8 card")], await All());

        (await _http.PutAsJsonAsync("/api/title-aliases", new TitleAliasDto("46730396076", "Mom"))).EnsureSuccessStatusCode();
        Assert.Equal("Mom", (await All())[0].Name);

        var del = await _http.DeleteAsync("/api/title-aliases?match=" + Uri.EscapeDataString("OK-Q8 BANK A;X"));
        Assert.Equal(HttpStatusCode.NoContent, del.StatusCode);
        Assert.Equal([new TitleAliasDto("46730396076", "Mom")], await All());
    }

    [Fact]
    public async Task Needs_both_a_text_and_a_name()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync("/api/title-aliases", new TitleAliasDto(" ", "X"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync("/api/title-aliases", new TitleAliasDto("abc", " "))).StatusCode);
        Assert.Empty(await All());
    }
}
