using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

/// <summary>
/// A feed for a phone home-screen widget (see <see cref="WidgetFeed"/>). GET
/// /api/widget/today?lang=sv gives JSON; add &amp;format=text for plain text. POST
/// /api/widget/tasks/{id}/done ticks a task off and answers with the new feed. Gated like every
/// /api/* path: reachable from the local network and through Tailscale Serve.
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
    }

    private static async Task<WidgetFeedDto> FeedAsync(AppDbContext db, string? lang)
    {
        var tomorrow = DateOnly.FromDateTime(DateTime.Now).AddDays(1);
        var todos = await db.Todos.AsNoTracking()
            .Where(t => !t.Done && t.Due != null && t.Due <= tomorrow).ToListAsync();
        return WidgetFeed.Build(todos, DateTime.Now, lang?.ToLowerInvariant() == "sv" ? "sv" : "en");
    }
}
