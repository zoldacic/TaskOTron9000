using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;

namespace TaskOTron.Api.Services;

/// <summary>
/// Copies the SQLite database to a backup folder and keeps only the newest few copies.
/// Uses <c>VACUUM INTO</c>, which writes a consistent snapshot (WAL changes included) while the
/// app keeps running, so a backup is never a half-written copy of a busy file.
/// </summary>
public static partial class DatabaseBackup
{
    private const string Prefix = "taskotron-";

    /// <summary>The backup folder: <c>Backup:Folder</c> (default "backups") under the app's content root.</summary>
    public static string Folder(IConfiguration config, IHostEnvironment env) =>
        Path.GetFullPath(Path.Combine(env.ContentRootPath, config["Backup:Folder"] ?? "backups"));

    /// <summary>
    /// True for a backup file name this app writes ("taskotron-20261212-143659.db"). Names from a
    /// request are checked with this before touching the disk, so a path can never be smuggled in.
    /// </summary>
    public static bool IsValidName(string? name) => name is not null && NamePattern().IsMatch(name);

    [GeneratedRegex(@"^taskotron-\d{8}-\d{6}\.db$")]
    private static partial Regex NamePattern();
    private const string Extension = ".db";
    private const string StampFormat = "yyyyMMdd-HHmmss";

    public static string FileName(DateTime when) =>
        Prefix + when.ToString(StampFormat, CultureInfo.InvariantCulture) + Extension;

    /// <summary>The backups in <paramref name="folder"/>, newest first. Other files are ignored.</summary>
    public static List<(string Path, DateTime Taken)> List(string folder)
    {
        if (!Directory.Exists(folder)) return [];
        var found = new List<(string, DateTime)>();
        foreach (var path in Directory.EnumerateFiles(folder, Prefix + "*" + Extension))
        {
            var name = System.IO.Path.GetFileNameWithoutExtension(path);
            if (DateTime.TryParseExact(name[Prefix.Length..], StampFormat, CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var taken))
                found.Add((path, taken));
        }
        return found.OrderByDescending(b => b.Item2).ToList();
    }

    /// <summary>True when there is no backup yet, or the newest is at least <paramref name="interval"/> old.</summary>
    public static bool IsDue(string folder, TimeSpan interval, DateTime now)
    {
        var newest = List(folder).FirstOrDefault();
        return newest.Path is null || now - newest.Taken >= interval;
    }

    /// <summary>Writes a snapshot of the database to <paramref name="folder"/> and returns its path.</summary>
    public static async Task<string> CreateAsync(AppDbContext db, string folder, DateTime now, CancellationToken ct = default)
    {
        Directory.CreateDirectory(folder);
        var path = System.IO.Path.Combine(folder, FileName(now));
        if (File.Exists(path)) File.Delete(path); // VACUUM INTO refuses to overwrite
        await db.Database.ExecuteSqlRawAsync("VACUUM INTO {0}", [path], ct);
        return path;
    }

    /// <summary>
    /// Replaces the live database's contents with the backup at <paramref name="backupPath"/>, using
    /// SQLite's backup API (safe while the app runs), then applies any migrations the backup is
    /// older than — a backup from before a new feature gets that feature's columns. Throws
    /// <see cref="InvalidDataException"/> if the file is not a TASK-O-TRON database; then nothing
    /// is changed. Take a backup of the current state first: this cannot be undone otherwise.
    /// </summary>
    public static async Task RestoreAsync(AppDbContext db, string backupPath, CancellationToken ct = default)
    {
        await using (var probe = new SqliteConnection($"Data Source={backupPath};Mode=ReadOnly;Pooling=False"))
        {
            await probe.OpenAsync(ct);
            await using var cmd = probe.CreateCommand();
            cmd.CommandText = "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('Todos', '__EFMigrationsHistory')";
            if (Convert.ToInt64(await cmd.ExecuteScalarAsync(ct)) != 2)
                throw new InvalidDataException("Not a TASK-O-TRON database.");
        }

        var live = (SqliteConnection)db.Database.GetDbConnection();
        var opened = live.State != System.Data.ConnectionState.Open;
        if (opened) await live.OpenAsync(ct);
        try
        {
            await using var source = new SqliteConnection($"Data Source={backupPath};Mode=ReadOnly;Pooling=False");
            await source.OpenAsync(ct);
            source.BackupDatabase(live);
        }
        finally
        {
            if (opened) await live.CloseAsync();
        }
        // Pooled connections may hold the old pages' state; start fresh, then bring the schema up.
        SqliteConnection.ClearAllPools();
        await db.Database.MigrateAsync(ct);
    }

    /// <summary>Deletes all but the newest <paramref name="keep"/> backups. Returns how many went.</summary>
    public static int Prune(string folder, int keep)
    {
        var old = List(folder).Skip(Math.Max(keep, 1)).ToList();
        foreach (var (path, _) in old) File.Delete(path);
        return old.Count;
    }
}

/// <summary>
/// Backs the database up when the app starts (if the last backup is older than the interval)
/// and then checks every hour, keeping the newest <c>Backup:Keep</c> copies in <c>Backup:Folder</c>.
/// Off with <c>Backup:Enabled = false</c>; never runs for an in-memory database.
/// </summary>
public sealed class DatabaseBackupService(
    IServiceScopeFactory scopes,
    IConfiguration config,
    IHostEnvironment env,
    ILogger<DatabaseBackupService> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!config.GetValue("Backup:Enabled", true)) return;
        var connection = config.GetConnectionString("Default") ?? "";
        if (connection.Contains(":memory:", StringComparison.OrdinalIgnoreCase)
            || connection.Contains("Mode=Memory", StringComparison.OrdinalIgnoreCase)) return;

        var folder = DatabaseBackup.Folder(config, env);
        var keep = config.GetValue("Backup:Keep", 14);
        var interval = TimeSpan.FromHours(config.GetValue("Backup:IntervalHours", 24.0));

        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (DatabaseBackup.IsDue(folder, interval, DateTime.Now))
                {
                    using var scope = scopes.CreateScope();
                    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                    var path = await DatabaseBackup.CreateAsync(db, folder, DateTime.Now, ct);
                    var removed = DatabaseBackup.Prune(folder, keep);
                    log.LogInformation("Database backed up to {Path} ({Removed} old backup(s) removed)", path, removed);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception e)
            {
                // A failed backup must never take the app down; try again at the next check.
                log.LogError(e, "Database backup failed");
            }

            try { await Task.Delay(TimeSpan.FromHours(1), ct); }
            catch (OperationCanceledException) { return; }
        }
    }
}
