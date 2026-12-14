using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

/// <summary>Browsers that get alarm notifications (see <see cref="PushSubscription"/>).</summary>
public static class PushEndpoints
{
    public static void MapPushEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/push");

        // The public half of the VAPID key pair: the browser needs it to subscribe.
        g.MapGet("/key", async (AppDbContext db) =>
            Results.Ok(new { publicKey = (await PushSender.KeysAsync(db)).PublicKey }));

        // Add (or refresh) a browser. Upsert on the endpoint, which is unique per browser.
        g.MapPost("/subscriptions", async (PushSubscriptionDto dto, AppDbContext db) =>
        {
            if (!Uri.TryCreate(dto.Endpoint, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
                return Results.BadRequest("The endpoint must be an https URL.");
            if (string.IsNullOrWhiteSpace(dto.Keys?.P256dh) || string.IsNullOrWhiteSpace(dto.Keys?.Auth))
                return Results.BadRequest("The subscription keys are missing.");
            try
            {
                WebPushCrypto.Point(B64Url.Decode(dto.Keys.P256dh));
                if (B64Url.Decode(dto.Keys.Auth).Length < 16) throw new FormatException();
            }
            catch (Exception e) when (e is FormatException or ArgumentException)
            {
                return Results.BadRequest("The subscription keys are not valid.");
            }
            var s = await db.PushSubscriptions.FindAsync(dto.Endpoint);
            if (s is null) db.PushSubscriptions.Add(s = new PushSubscription { Endpoint = dto.Endpoint, CreatedAt = DateTime.Now });
            s.P256dh = dto.Keys.P256dh;
            s.Auth = dto.Keys.Auth;
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // Forget a browser (notifications turned off there). Idempotent.
        g.MapPost("/unsubscribe", async (PushEndpointDto dto, AppDbContext db) =>
        {
            var s = await db.PushSubscriptions.FindAsync(dto.Endpoint ?? "");
            if (s is not null)
            {
                db.PushSubscriptions.Remove(s);
                await db.SaveChangesAsync();
            }
            return Results.NoContent();
        });

        // Is this browser known to the server? Lets the app show "on" only when alarms will arrive.
        g.MapPost("/status", async (PushEndpointDto dto, AppDbContext db) =>
            Results.Ok(new { subscribed = await db.PushSubscriptions.AnyAsync(s => s.Endpoint == dto.Endpoint) }));

        // A test notification to one browser, with text the app sends in its own language.
        g.MapPost("/test", async (PushTestDto dto, AppDbContext db, PushSender sender) =>
        {
            if (!await db.PushSubscriptions.AnyAsync(s => s.Endpoint == dto.Endpoint))
                return Results.NotFound("This device is not subscribed.");
            var sent = await sender.SendToAllAsync(db,
                PushSender.Notification(dto.Title ?? "TASK-O-TRON 9000", dto.Body ?? "", "test", "/"), dto.Endpoint);
            return Results.Ok(new { sent });
        });
    }
}
