using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>The daily database copies: a backup must hold the data, and pruning must keep the newest.</summary>
public class DatabaseBackupTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "taskotron-backup-tests-" + Guid.NewGuid().ToString("N"));
    private string Backups => Path.Combine(_dir, "backups");

    public DatabaseBackupTests() => Directory.CreateDirectory(_dir);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools(); // release file handles before deleting
        Directory.Delete(_dir, recursive: true);
        GC.SuppressFinalize(this);
    }

    private AppDbContext OpenDb(string path) =>
        new(new DbContextOptionsBuilder<AppDbContext>().UseSqlite($"Data Source={path}").Options);

    [Fact]
    public async Task Backup_is_a_readable_copy_with_the_data()
    {
        await using (var db = OpenDb(Path.Combine(_dir, "live.db")))
        {
            db.Database.EnsureCreated();
            db.Mains.Add(new Main { Id = "m1", Name = "Mat" });
            db.Todos.Add(new Todo { Title = "MAXI ICA STO", MainId = "m1", Amount = -300m, DateKind = DateKind.Transaction });
            await db.SaveChangesAsync();

            var path = await DatabaseBackup.CreateAsync(db, Backups, new DateTime(2026, 12, 12, 14, 30, 0));
            Assert.Equal(Path.Combine(Backups, "taskotron-20261212-143000.db"), path);
        }

        await using var copy = OpenDb(Path.Combine(Backups, "taskotron-20261212-143000.db"));
        var todo = Assert.Single(await copy.Todos.ToListAsync());
        Assert.Equal("MAXI ICA STO", todo.Title);
        Assert.Equal(-300m, todo.Amount);
    }

    [Fact]
    public void Is_due_without_a_backup_or_when_the_newest_is_old_enough()
    {
        var now = new DateTime(2026, 12, 12, 12, 0, 0);
        Assert.True(DatabaseBackup.IsDue(Backups, TimeSpan.FromHours(24), now));

        Directory.CreateDirectory(Backups);
        File.WriteAllText(Path.Combine(Backups, DatabaseBackup.FileName(now.AddHours(-5))), "");
        Assert.False(DatabaseBackup.IsDue(Backups, TimeSpan.FromHours(24), now));
        Assert.True(DatabaseBackup.IsDue(Backups, TimeSpan.FromHours(24), now.AddHours(19)));
    }

    [Fact]
    public void Prune_keeps_the_newest_and_leaves_other_files_alone()
    {
        Directory.CreateDirectory(Backups);
        var start = new DateTime(2026, 12, 1, 3, 0, 0);
        for (var i = 0; i < 5; i++)
            File.WriteAllText(Path.Combine(Backups, DatabaseBackup.FileName(start.AddDays(i))), "");
        File.WriteAllText(Path.Combine(Backups, "my-own-copy.db"), "");
        File.WriteAllText(Path.Combine(Backups, "taskotron-not-a-date.db"), "");

        Assert.Equal(2, DatabaseBackup.Prune(Backups, keep: 3));

        var left = DatabaseBackup.List(Backups).Select(b => b.Taken.Day).ToList();
        Assert.Equal([5, 4, 3], left);
        Assert.True(File.Exists(Path.Combine(Backups, "my-own-copy.db")));
        Assert.True(File.Exists(Path.Combine(Backups, "taskotron-not-a-date.db")));
    }
}
