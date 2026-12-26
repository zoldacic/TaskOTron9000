using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Endpoints;

public static class SavedReportEndpoints
{
    // The settings blob is stored/read with the same camelCase options the API uses on the wire.
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void MapSavedReportEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/saved-reports");

        g.MapGet("", async (AppDbContext db) =>
        {
            var rows = await db.SavedReports.OrderBy(r => r.Name).AsNoTracking().ToListAsync();
            return Results.Ok(rows.Select(ToDto).ToList());
        });

        g.MapPost("", async (SavedReportWriteDto dto, AppDbContext db) =>
        {
            if (await Problem(dto, null, db) is { } problem) return problem;
            var ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            while (await db.SavedReports.AnyAsync(r => r.Id == "r" + ts)) ts++;
            var row = new SavedReport
            {
                Id = "r" + ts, Name = dto.Name.Trim(), SettingsJson = JsonSerializer.Serialize(dto.Settings, Json),
            };
            db.SavedReports.Add(row);
            await db.SaveChangesAsync();
            return Results.Created($"/api/saved-reports/{row.Id}", ToDto(row));
        });

        // Rename and/or overwrite the settings of an existing saved report.
        g.MapPut("/{id}", async (string id, SavedReportWriteDto dto, AppDbContext db) =>
        {
            var row = await db.SavedReports.FindAsync(id);
            if (row is null) return Results.NotFound();
            if (await Problem(dto, id, db) is { } problem) return problem;
            row.Name = dto.Name.Trim();
            row.SettingsJson = JsonSerializer.Serialize(dto.Settings, Json);
            await db.SaveChangesAsync();
            return Results.Ok(ToDto(row));
        });

        g.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var row = await db.SavedReports.FindAsync(id);
            if (row is null) return Results.NotFound();
            db.SavedReports.Remove(row);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static async Task<IResult?> Problem(SavedReportWriteDto dto, string? id, AppDbContext db)
    {
        var name = dto.Name?.Trim();
        if (string.IsNullOrEmpty(name)) return Results.BadRequest("Name is required.");
        var s = dto.Settings;
        if (s is null) return Results.BadRequest("Settings are required.");
        if (s.Period is not ("month" or "last30" or "year" or "custom")) return Results.BadRequest("Unknown period.");
        if (s.Period == "custom" && !(IsDate(s.From) && IsDate(s.To)))
            return Results.BadRequest("A custom period needs from and to dates (yyyy-MM-dd).");
        if (await db.SavedReports.AnyAsync(r => r.Name == name && r.Id != id))
            return Results.Conflict($"A saved report named '{name}' already exists.");
        return null;
    }

    private static bool IsDate(string? s) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    private static SavedReportDto ToDto(SavedReport r) =>
        new(r.Id, r.Name, JsonSerializer.Deserialize<ReportSettingsDto>(r.SettingsJson, Json)!);
}
