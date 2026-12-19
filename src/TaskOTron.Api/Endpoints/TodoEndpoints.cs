using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

public static class TodoEndpoints
{
    public static void MapTodoEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/todos");

        g.MapGet("", async (AppDbContext db) =>
        {
            var todos = await db.Todos.Include(t => t.Categories).AsNoTracking().ToListAsync();
            return Results.Ok(todos.Select(t => t.ToDto()));
        });

        g.MapGet("/{id:int}", async (int id, AppDbContext db) =>
        {
            var t = await db.Todos.Include(x => x.Categories).FirstOrDefaultAsync(x => x.Id == id);
            return t is null ? Results.NotFound() : Results.Ok(t.ToDto());
        });

        g.MapPost("", async (TodoWriteDto dto, AppDbContext db) =>
        {
            var title = dto.Title?.Trim();
            if (string.IsNullOrEmpty(title))
                return Results.BadRequest("Title is required.");
            if (string.IsNullOrEmpty(dto.MainId))
                return Results.BadRequest("A main category is required.");
            if (!await MainValid(db, dto.MainId))
                return Results.BadRequest($"Unknown main category '{dto.MainId}'.");
            if (!await BankAccountValid(db, dto.BankAccountId))
                return Results.BadRequest($"Unknown bank account '{dto.BankAccountId}'.");
            if (dto.DateKind == DateKind.Transaction && string.IsNullOrEmpty(dto.BankAccountId))
                return Results.BadRequest("A bank account is required for a transaction.");

            var t = new Todo
            {
                Title = title,
                Done = false,
                Due = Mapping.ParseDate(dto.Due),
                Amount = dto.Amount,
                DateKind = dto.DateKind,
                MainId = dto.MainId,
                BankAccountId = dto.BankAccountId,
                Note = NormalizeNote(dto.Note),
                Categories = await LoadSubs(db, dto.CatIds),
                Recurrence = RecurrenceFor(dto),
                RepeatTimes = Mapping.ParseRepeatTimes(RecurrenceFor(dto), dto.RepeatTimes),
            };
            AlarmRules.Set(t, Mapping.ParseAlarm(dto.AlarmAt), DateTime.Now);
            db.Todos.Add(t);
            await db.SaveChangesAsync();
            return Results.Created($"/api/todos/{t.Id}", t.ToDto());
        });

        g.MapPut("/{id:int}", async (int id, TodoWriteDto dto, AppDbContext db) =>
        {
            var t = await db.Todos.Include(x => x.Categories).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();

            var title = dto.Title?.Trim();
            if (string.IsNullOrEmpty(title))
                return Results.BadRequest("Title is required.");
            if (string.IsNullOrEmpty(dto.MainId))
                return Results.BadRequest("A main category is required.");
            if (!await MainValid(db, dto.MainId))
                return Results.BadRequest($"Unknown main category '{dto.MainId}'.");
            if (!await BankAccountValid(db, dto.BankAccountId))
                return Results.BadRequest($"Unknown bank account '{dto.BankAccountId}'.");
            if (dto.DateKind == DateKind.Transaction && string.IsNullOrEmpty(dto.BankAccountId))
                return Results.BadRequest("A bank account is required for a transaction.");

            t.Title = title;
            t.Due = Mapping.ParseDate(dto.Due);
            t.Amount = dto.Amount;
            t.DateKind = dto.DateKind;
            t.MainId = dto.MainId;
            t.BankAccountId = dto.BankAccountId;
            t.Note = NormalizeNote(dto.Note);
            t.Recurrence = RecurrenceFor(dto);
            t.RepeatTimes = Mapping.ParseRepeatTimes(t.Recurrence, dto.RepeatTimes);
            AlarmRules.Set(t, Mapping.ParseAlarm(dto.AlarmAt), DateTime.Now);
            t.Categories.Clear();
            foreach (var s in await LoadSubs(db, dto.CatIds)) t.Categories.Add(s);
            // Done is intentionally preserved (matches the prototype's edit path).

            await db.SaveChangesAsync();
            return Results.Ok(t.ToDto());
        });

        g.MapPatch("/{id:int}/toggle", async (int id, AppDbContext db) =>
        {
            var t = await db.Todos.Include(x => x.Categories).FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            await SetDoneAsync(db, t, !t.Done);
            return Results.Ok(t.ToDto());
        });

        g.MapDelete("/{id:int}", async (int id, AppDbContext db) =>
        {
            var t = await db.Todos.FirstOrDefaultAsync(x => x.Id == id);
            if (t is null) return Results.NotFound();
            db.Todos.Remove(t);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // Delete many at once. Unknown ids are ignored; returns the count actually removed.
        g.MapPost("/bulk-delete", async (BulkDeleteDto dto, AppDbContext db) =>
        {
            var ids = dto.Ids?.Distinct().ToList() ?? [];
            if (ids.Count == 0) return Results.Ok(new { deleted = 0 });
            var toDelete = await db.Todos.Where(t => ids.Contains(t.Id)).ToListAsync();
            db.Todos.RemoveRange(toDelete);
            await db.SaveChangesAsync();
            return Results.Ok(new { deleted = toDelete.Count });
        });

        // Undo of a delete: put tasks back exactly as they were (same id, done state, dates). Tasks
        // whose id is in use again are skipped; a category or bank account deleted in the meantime
        // is dropped (a vanished main skips the task, since every task needs one). Returns the count.
        g.MapPost("/restore", async (List<TodoDto> dtos, AppDbContext db) =>
        {
            var ids = dtos.Select(d => d.Id).ToList();
            var taken = (await db.Todos.Where(t => ids.Contains(t.Id)).Select(t => t.Id).ToListAsync()).ToHashSet();
            var mains = (await db.Mains.Select(m => m.Id).ToListAsync()).ToHashSet();
            var accounts = (await db.BankAccounts.Select(a => a.Id).ToListAsync()).ToHashSet();
            var restored = 0;
            foreach (var d in dtos.DistinctBy(d => d.Id))
            {
                if (taken.Contains(d.Id) || !mains.Contains(d.MainId) || string.IsNullOrWhiteSpace(d.Title)) continue;
                db.Todos.Add(new Todo
                {
                    Id = d.Id,
                    Title = d.Title.Trim(),
                    Done = d.Done,
                    DoneAt = Mapping.ParseDate(d.DoneAt),
                    Due = Mapping.ParseDate(d.Due),
                    Amount = d.Amount,
                    DateKind = d.DateKind,
                    MainId = d.MainId,
                    BankAccountId = d.BankAccountId is not null && accounts.Contains(d.BankAccountId) ? d.BankAccountId : null,
                    Note = NormalizeNote(d.Note),
                    Categories = await LoadSubs(db, d.CatIds),
                    Recurrence = d.Recurrence,
                    RepeatTimes = Mapping.ParseRepeatTimes(d.Recurrence, d.RepeatTimes),
                    AlarmAt = Mapping.ParseAlarm(d.AlarmAt),
                    AlarmSent = d.AlarmSent,
                });
                restored++;
            }
            await db.SaveChangesAsync();
            return Results.Ok(new { restored });
        });

        // Set the bank account of the given tasks (e.g. transactions imported without one). A null
        // account is accepted only so that undo can put back what was there before.
        g.MapPost("/bulk-account", async (BulkAccountDto dto, AppDbContext db) =>
        {
            var ids = dto.Ids?.Distinct().ToList() ?? [];
            if (ids.Count == 0) return Results.Ok(new { updated = 0 });
            var account = string.IsNullOrEmpty(dto.BankAccountId) ? null : dto.BankAccountId;
            if (!await BankAccountValid(db, account))
                return Results.BadRequest($"Unknown bank account '{account}'.");
            var todos = await db.Todos.Where(t => ids.Contains(t.Id)).ToListAsync();
            foreach (var t in todos) t.BankAccountId = account;
            await db.SaveChangesAsync();
            return Results.Ok(new { updated = todos.Count });
        });

        // Apply a main category (+ optional subs) to the given tasks by id. The caller decides the
        // set (e.g. the current query's tasks whose title matches). Returns the count updated.
        g.MapPost("/bulk-categorize", async (BulkCategorizeDto dto, AppDbContext db) =>
        {
            var ids = dto.Ids?.Distinct().ToList() ?? [];
            if (ids.Count == 0) return Results.Ok(new { updated = 0 });
            if (string.IsNullOrEmpty(dto.MainId))
                return Results.BadRequest("A main category is required.");
            if (!await MainValid(db, dto.MainId))
                return Results.BadRequest($"Unknown main category '{dto.MainId}'.");

            var todos = await db.Todos.Include(t => t.Categories)
                .Where(t => ids.Contains(t.Id)).ToListAsync();
            var subs = await LoadSubs(db, dto.CatIds);
            foreach (var t in todos)
            {
                t.MainId = dto.MainId;
                t.Categories.Clear();
                foreach (var s in subs) t.Categories.Add(s);
            }
            await db.SaveChangesAsync();
            return Results.Ok(new { updated = todos.Count });
        });
    }

    /// <summary>Trim a note; blank/whitespace becomes null ("no note").</summary>
    private static string? NormalizeNote(string? note)
    {
        var trimmed = note?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }

    private static async Task<List<Sub>> LoadSubs(AppDbContext db, List<string>? ids)
    {
        if (ids is null || ids.Count == 0) return [];
        return await db.Subs.Where(s => ids.Contains(s.Id)).ToListAsync();
    }

    private static async Task<bool> MainValid(AppDbContext db, string? id)
    {
        if (string.IsNullOrEmpty(id)) return false; // main is required
        return await db.Mains.AnyAsync(m => m.Id == id);
    }

    private static async Task<bool> BankAccountValid(AppDbContext db, string? id)
    {
        if (string.IsNullOrEmpty(id)) return true; // null = no account
        return await db.BankAccounts.AnyAsync(a => a.Id == id);
    }

    // Only "do it by" tasks repeat: a bank transaction is a fixed past date.
    private static Recurrence RecurrenceFor(TodoWriteDto dto) =>
        dto.DateKind == DateKind.Due ? dto.Recurrence : Recurrence.None;

    /// <summary>
    /// Ticks a task off or reopens it, and saves. Shared by the app's toggle and the phone
    /// widget's "done". <paramref name="t"/> must be tracked and include its categories.
    /// </summary>
    internal static async Task SetDoneAsync(AppDbContext db, Todo t, bool done)
    {
        t.Done = done;
        // Stamp the completion day (server-local, like the client's "today"); clear it on reopen.
        var today = DateOnly.FromDateTime(DateTime.Now);
        t.DoneAt = t.Done ? today : null;

        // A repeating task: ticking it off brings in the next one (once — not again if it is
        // ticked, unticked and ticked); unticking takes that copy back if it is unchanged.
        var next = await db.Todos.Include(x => x.Categories)
            .Where(x => x.RecurrenceParentId == t.Id).OrderBy(x => x.Id).FirstOrDefaultAsync();
        if (t.Done && t.Recurrence != Recurrence.None && next is null)
        {
            var copy = RecurrenceRules.CreateNext(t, DateTime.Now);
            // Its alarm moves with the date; one whose time has already passed does not ring.
            copy.AlarmSent = copy.AlarmAt is null || copy.AlarmAt <= DateTime.Now;
            db.Todos.Add(copy);
        }
        else if (!t.Done && next is not null && RecurrenceRules.IsUntouchedNext(t, next))
            db.Todos.Remove(next);

        await db.SaveChangesAsync();
    }
}
