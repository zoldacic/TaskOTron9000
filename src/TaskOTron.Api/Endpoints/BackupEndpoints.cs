using System.Globalization;
using TaskOTron.Api.Data;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

/// <summary>
/// The automatic database backups, from the app: list, back up now, download, restore.
/// Under /api, so remote callers need the login like every other endpoint.
/// </summary>
public static class BackupEndpoints
{
    public record BackupDto(string Name, string Taken, long Size);
    public record RestoreResultDto(string RestoredFrom, string SafetyBackup);

    public static void MapBackupEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/backups");

        g.MapGet("", (IConfiguration config, IHostEnvironment env) =>
            Results.Ok(DatabaseBackup.List(DatabaseBackup.Folder(config, env)).Select(b => ToDto(b.Path, b.Taken))));

        // Back up now, e.g. before a big import. Old backups are pruned by the daily run, not here.
        g.MapPost("", async (AppDbContext db, IConfiguration config, IHostEnvironment env, CancellationToken ct) =>
        {
            var now = DateTime.Now;
            var path = await DatabaseBackup.CreateAsync(db, DatabaseBackup.Folder(config, env), now, ct);
            return Results.Ok(ToDto(path, Truncate(now)));
        });

        g.MapGet("/{name}", (string name, IConfiguration config, IHostEnvironment env) =>
        {
            var path = Resolve(name, config, env);
            return path is null
                ? Results.NotFound()
                : Results.File(path, "application/vnd.sqlite3", name, enableRangeProcessing: false);
        });

        // Replace all data with a backup. The current state is backed up first, so this can be undone
        // by restoring that safety backup.
        g.MapPost("/{name}/restore", async (string name, AppDbContext db, IConfiguration config, IHostEnvironment env, CancellationToken ct) =>
        {
            var path = Resolve(name, config, env);
            if (path is null) return Results.NotFound();

            var folder = DatabaseBackup.Folder(config, env);
            var stamp = DateTime.Now;
            if (DatabaseBackup.FileName(stamp) == name) stamp = stamp.AddSeconds(1); // never overwrite the source
            var safety = await DatabaseBackup.CreateAsync(db, folder, stamp, ct);
            try
            {
                await DatabaseBackup.RestoreAsync(db, path, ct);
            }
            catch (InvalidDataException e)
            {
                return Results.BadRequest(e.Message);
            }
            return Results.Ok(new RestoreResultDto(name, Path.GetFileName(safety)));
        });
    }

    /// <summary>The full path of a backup by name, or null if the name is not one of ours or the file is gone.</summary>
    private static string? Resolve(string name, IConfiguration config, IHostEnvironment env)
    {
        if (!DatabaseBackup.IsValidName(name)) return null;
        var path = Path.Combine(DatabaseBackup.Folder(config, env), name);
        return File.Exists(path) ? path : null;
    }

    private static BackupDto ToDto(string path, DateTime taken) => new(
        Path.GetFileName(path),
        taken.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture),
        new FileInfo(path).Length);

    private static DateTime Truncate(DateTime t) => new(t.Year, t.Month, t.Day, t.Hour, t.Minute, t.Second);
}
