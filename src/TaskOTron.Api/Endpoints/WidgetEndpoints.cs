using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

/// <summary>
/// A feed for a phone home-screen widget (see <see cref="WidgetFeed"/>). GET
/// /api/widget/today?lang=sv gives JSON; add &amp;format=text for plain text. POST
/// /api/widget/tasks/{id}/done ticks a task off and answers with the new feed. GET /api/widget/app
/// says which widget version the server offers and /api/widget/app.apk downloads it, so the widget
/// can update itself (android/widget/build.ps1 puts each build there). Gated like every /api/* path:
/// reachable from the local network and through Tailscale Serve.
/// </summary>
public static class WidgetEndpoints
{
    public static void MapWidgetEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/widget/today", async (string? lang, string? format, AppDbContext db, HttpContext ctx) =>
        {
            var feed = await FeedAsync(db, lang);
            // Widgets poll; never let a cache hand back yesterday's list.
            ctx.Response.Headers.CacheControl = "no-store";
            return format?.ToLowerInvariant() == "text"
                ? Results.Text(WidgetFeed.PlainText(feed), "text/plain; charset=utf-8")
                : Results.Ok(feed);
        });

        // Only ever ticks off, never reopens: a widget showing an old list must not undo a task
        // that was already done in the app. A repeating task brings in its next copy, as in the app.
        app.MapPost("/api/widget/tasks/{id:int}/done", async (int id, string? lang, AppDbContext db, HttpContext ctx) =>
        {
            var t = await db.Todos.Include(x => x.Categories).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            if (!t.Done) await TodoEndpoints.SetDoneAsync(db, t, true);
            ctx.Response.Headers.CacheControl = "no-store";
            return Results.Ok(await FeedAsync(db, lang));
        });

        // The latest widget build: version.json as build.ps1 wrote it ({ versionCode, versionName }).
        app.MapGet("/api/widget/app", (IWebHostEnvironment env, IConfiguration cfg, HttpContext ctx) =>
        {
            var file = Path.Combine(ReleaseDir(env, cfg), "version.json");
            ctx.Response.Headers.CacheControl = "no-store";
            return File.Exists(file) ? Results.Text(File.ReadAllText(file), "application/json") : Results.NotFound();
        });

        app.MapGet("/api/widget/app.apk", (IWebHostEnvironment env, IConfiguration cfg, HttpContext ctx) =>
        {
            var apk = Path.Combine(ReleaseDir(env, cfg), "taskotron-widget.apk");
            ctx.Response.Headers.CacheControl = "no-store";
            return File.Exists(apk)
                ? Results.File(apk, "application/vnd.android.package-archive", "taskotron-widget.apk")
                : Results.NotFound();
        });
    }

    /// <summary>Where build.ps1 publishes the widget: Widget:ReleaseDir, else android/widget/release in the repo.</summary>
    private static string ReleaseDir(IWebHostEnvironment env, IConfiguration cfg) =>
        cfg["Widget:ReleaseDir"] is { Length: > 0 } dir
            ? dir
            : Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "..", "android", "widget", "release"));

    private static async Task<WidgetFeedDto> FeedAsync(AppDbContext db, string? lang)
    {
        var tomorrow = DateOnly.FromDateTime(DateTime.Now).AddDays(1);
        var todos = await db.Todos.AsNoTracking()
            .Where(t => !t.Done && t.Due != null && t.Due <= tomorrow).ToListAsync();
        return WidgetFeed.Build(todos, DateTime.Now, lang?.ToLowerInvariant() == "sv" ? "sv" : "en");
    }
}
