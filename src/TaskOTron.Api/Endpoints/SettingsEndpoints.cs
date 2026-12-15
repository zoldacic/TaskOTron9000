using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Endpoints;

/// <summary>
/// App-wide settings kept on the server, so every device (PC and phone) shares them.
/// GET/PUT /api/settings/new-task-default: the category a new manual task starts in.
/// </summary>
public static class SettingsEndpoints
{
    private const string MainKey = "newTask.mainId";
    private const string SubKey = "newTask.subId";

    public static void MapSettingsEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/settings");

        // A category deleted since it was chosen simply stops being the default.
        g.MapGet("/new-task-default", async (AppDbContext db) => Results.Ok(await NewTaskDefaultAsync(db)));

        // MainId null clears it; a sub must belong to the main.
        g.MapPut("/new-task-default", async (NewTaskDefaultDto dto, AppDbContext db) =>
        {
            if (dto.MainId is not null && !await db.Mains.AnyAsync(m => m.Id == dto.MainId))
                return Results.BadRequest(new { error = "Unknown main category." });
            if (dto.SubId is not null && (dto.MainId is null || !await db.Subs.AnyAsync(s => s.Id == dto.SubId && s.MainId == dto.MainId)))
                return Results.BadRequest(new { error = "The sub-category must belong to the main category." });

            await SetAsync(db, MainKey, dto.MainId);
            await SetAsync(db, SubKey, dto.MainId is null ? null : dto.SubId);
            await db.SaveChangesAsync();
            return Results.Ok(await NewTaskDefaultAsync(db));
        });
    }

    private static async Task<NewTaskDefaultDto> NewTaskDefaultAsync(AppDbContext db)
    {
        var mainId = (await db.AppSettings.FindAsync(MainKey))?.Value;
        var subId = (await db.AppSettings.FindAsync(SubKey))?.Value;
        if (mainId is null || !await db.Mains.AnyAsync(m => m.Id == mainId)) return new NewTaskDefaultDto(null, null);
        if (subId is not null && !await db.Subs.AnyAsync(s => s.Id == subId && s.MainId == mainId)) subId = null;
        return new NewTaskDefaultDto(mainId, subId);
    }

    private static async Task SetAsync(AppDbContext db, string key, string? value)
    {
        var row = await db.AppSettings.FindAsync(key);
        if (value is null) { if (row is not null) db.AppSettings.Remove(row); }
        else if (row is null) db.AppSettings.Add(new AppSetting { Key = key, Value = value });
        else row.Value = value;
    }
}
