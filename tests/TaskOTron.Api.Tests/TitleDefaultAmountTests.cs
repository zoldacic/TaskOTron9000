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
/// Saved categories limited to one amount: the same text ("premie förs.") can carry a different
/// category per amount, through the parser and through the real API on a throwaway database.
/// </summary>
public class TitleDefaultAmountTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"taskotron-rules-{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> _factory;
    private readonly HttpClient _http;

    public TitleDefaultAmountTests()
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

    // ---- parser ----

    private static readonly List<KeyValuePair<string, TitleDefaultEntry>> Premie =
    [
        KeyValuePair.Create("premie förs.", new TitleDefaultEntry("insurance", ["ins"])),
        KeyValuePair.Create("premie förs.", new TitleDefaultEntry("savings", ["pension"], -2500m)),
    ];

    [Theory]
    [InlineData("-2500.00", "savings")]   // the rule for that exact amount
    [InlineData("-109.00", "insurance")]  // any other amount: the rule without one
    public void Rule_for_the_exact_amount_beats_the_rule_for_any_amount(string amount, string main)
    {
        Assert.Equal(main, ImportParser.Parse($"2026-01-02\tPREMIE FÖRS.\t{amount}", Premie).Single().MainId);
    }

    [Fact]
    public void Amount_rule_alone_leaves_other_amounts_unset()
    {
        var onlyAmount = Premie.Where(kv => kv.Value.Amount is not null);
        Assert.Null(ImportParser.Parse("2026-01-02\tPREMIE FÖRS.\t-162.00", onlyAmount).Single().MainId);
    }

    [Fact]
    public void Shortened_pdf_title_prefers_the_amount_rule_too()
    {
        List<KeyValuePair<string, TitleDefaultEntry>> rules =
        [
            KeyValuePair.Create("akademikernas a-kassa", new TitleDefaultEntry("bills", ["akassa"])),
            KeyValuePair.Create("akademikernas a-kassa", new TitleDefaultEntry("union", ["fee"], -140m)),
        ];
        Assert.Equal("union", ImportParser.Parse("2026-01-30\tAKADEMIKERNA\t-140.00", rules).Single().MainId);
        Assert.Equal("bills", ImportParser.Parse("2026-01-30\tAKADEMIKERNA\t-150.00", rules).Single().MainId);
    }

    // ---- API ----

    private async Task<(string Main, string Sub, string OtherMain)> Cats()
    {
        var cats = await _http.GetFromJsonAsync<JsonElement>("/api/categories");
        var mains = cats.GetProperty("mains");
        var sub = cats.GetProperty("subs")[0];
        var other = mains.EnumerateArray().Select(m => m.GetProperty("id").GetString()!).First(id => id != sub.GetProperty("mainId").GetString());
        return (sub.GetProperty("mainId").GetString()!, sub.GetProperty("id").GetString()!, other);
    }

    private async Task<List<TitleDefaultDto>> Rules(string text) =>
        (await _http.GetFromJsonAsync<List<TitleDefaultDto>>("/api/title-defaults"))!.Where(r => r.NormalizedTitle == text).ToList();

    [Fact]
    public async Task Same_text_can_be_saved_per_amount_and_parsed_and_deleted_separately()
    {
        var (main, sub, other) = await Cats();
        (await _http.PutAsJsonAsync("/api/title-defaults", new TitleDefaultWriteDto("Premie Förs.", [], other))).EnsureSuccessStatusCode();
        (await _http.PutAsJsonAsync("/api/title-defaults", new TitleDefaultWriteDto("Premie Förs.", [sub], main, -2500m))).EnsureSuccessStatusCode();

        var saved = await Rules("premie förs.");
        Assert.Equal(2, saved.Count);
        Assert.Contains(saved, r => r.Amount == -2500m && r.MainId == main && r.CatIds.SequenceEqual([sub]));
        Assert.Contains(saved, r => r.Amount is null && r.MainId == other);

        var parsed = await (await _http.PostAsJsonAsync("/api/import/parse",
            new { text = "2026-01-02\tPREMIE FÖRS.\t-2500.00\n2026-01-02\tPREMIE FÖRS.\t-109.00" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(main, parsed[0].GetProperty("mainId").GetString());
        Assert.Equal(other, parsed[1].GetProperty("mainId").GetString());

        // Deleting the amount rule leaves the one for any amount, and the other way round.
        (await _http.DeleteAsync("/api/title-defaults?match=premie%20f%C3%B6rs.&amount=-2500")).EnsureSuccessStatusCode();
        Assert.Equal([null], (await Rules("premie förs.")).Select(r => r.Amount));
        (await _http.DeleteAsync("/api/title-defaults?match=premie%20f%C3%B6rs.")).EnsureSuccessStatusCode();
        Assert.Empty(await Rules("premie förs."));
    }

    [Fact]
    public async Task Saving_again_for_the_same_amount_updates_instead_of_adding()
    {
        var (main, sub, other) = await Cats();
        await _http.PutAsJsonAsync("/api/title-defaults", new TitleDefaultWriteDto("rent", [sub], main, -9000m));
        await _http.PutAsJsonAsync("/api/title-defaults", new TitleDefaultWriteDto("rent", [], other, -9000.00m));
        var rule = Assert.Single(await Rules("rent"));
        Assert.Equal(other, rule.MainId);
        Assert.Equal(-9000m, rule.Amount);
    }
}
