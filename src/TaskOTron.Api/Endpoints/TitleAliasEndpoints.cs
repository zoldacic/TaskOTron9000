using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Endpoints;

/// <summary>Readable names for bank texts and phone numbers (see <see cref="TitleAlias"/>).</summary>
public static class TitleAliasEndpoints
{
    public static string Normalize(string? match) => (match ?? "").Trim().ToLowerInvariant();

    public static void MapTitleAliasEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/title-aliases");

        g.MapGet("", async (AppDbContext db) =>
            Results.Ok((await db.TitleAliases.AsNoTracking().ToListAsync())
                .OrderBy(a => a.Match).Select(a => new TitleAliasDto(a.Match, a.Name))));

        // Upsert. The match travels in the body so texts with '/' or ';' arrive whole.
        g.MapPut("", async (TitleAliasDto dto, AppDbContext db) =>
        {
            var match = Normalize(dto.Match);
            var name = (dto.Name ?? "").Trim();
            if (match.Length == 0) return Results.BadRequest("A text or phone number is required.");
            if (name.Length == 0) return Results.BadRequest("A name is required.");
            var a = await db.TitleAliases.FindAsync(match);
            if (a is null) db.TitleAliases.Add(a = new TitleAlias { Match = match, Name = name });
            else a.Name = name;
            await db.SaveChangesAsync();
            return Results.Ok(new TitleAliasDto(a.Match, a.Name));
        });

        // Idempotent, like title defaults: deleting an absent alias is a no-op.
        g.MapDelete("", async (string match, AppDbContext db) =>
        {
            var a = await db.TitleAliases.FindAsync(Normalize(match));
            if (a is null) return Results.NoContent();
            db.TitleAliases.Remove(a);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }
}
