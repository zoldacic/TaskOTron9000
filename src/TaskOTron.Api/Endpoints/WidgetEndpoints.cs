using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

/// <summary>
/// A feed for a phone home-screen widget (see <see cref="WidgetFeed"/>). GET
/// /api/widget/today?lang=sv gives JSON; add &amp;format=text for plain text. Gated like every
/// /api/* path: reachable from the local network and through Tailscale Serve.
/// </summary>
public static class WidgetEndpoints
{
    public static void MapWidgetEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/widget/today", async (string? lang, string? format, AppDbContext db, HttpContext ctx) =>
        {
            var today = DateOnly.FromDateTime(DateTime.Now);
            var todos = await db.Todos.AsNoTracking()
                .Where(t => !t.Done && t.Due != null && t.Due <= today).ToListAsync();
            var feed = WidgetFeed.Build(todos, DateTime.Now, lang?.ToLowerInvariant() == "sv" ? "sv" : "en");
            // Widgets poll; never let a cache hand back yesterday's list.
            ctx.Response.Headers.CacheControl = "no-store";
            return format?.ToLowerInvariant() == "text"
                ? Results.Text(WidgetFeed.PlainText(feed), "text/plain; charset=utf-8")
                : Results.Ok(feed);
        });
    }
}
