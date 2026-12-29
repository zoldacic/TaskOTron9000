using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

public static class BudgetEndpoints
{
    public static void MapBudgetEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/budgets");

        // Newest plan first. PlannedTotal is the signed sum of the items.
        g.MapGet("", async (AppDbContext db) =>
        {
            var budgets = await db.Budgets.OrderByDescending(b => b.From).ThenBy(b => b.Name)
                .AsNoTracking()
                .Select(b => new BudgetSummaryDto(
                    b.Id, b.Name,
                    b.From.ToString("yyyy-MM-dd"), b.To.ToString("yyyy-MM-dd"),
                    b.Items.Count,
                    b.Items.Sum(i => (decimal?)i.Amount) ?? 0m,
                    Mapping.SplitMonths(b.BaselineMonths)))
                .ToListAsync();
            return Results.Ok(budgets);
        });

        // GET /api/budgets/baseline?months=2026-10,2026-11&from=YYYY-MM-DD&to=YYYY-MM-DD
        // A suggested budget: the mean of those months, scaled to the period. Nothing is saved.
        g.MapGet("/baseline", async (AppDbContext db, string? months, string? from, string? to) =>
        {
            var f = Mapping.ParseDate(from);
            var t = Mapping.ParseDate(to);
            if (f is null || t is null || f > t) return Results.BadRequest("A valid from and to date are required.");
            var chosen = BudgetBaseline.ParseMonths((months ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries));
            if (chosen is null) return Results.BadRequest("Months must be yyyy-MM.");
            var lines = BudgetBaseline.Build(await LoadTasks(db), chosen, f.Value, t.Value);
            return Results.Ok(new BudgetBaselineDto(
                BudgetBaseline.MonthsIn(f.Value, t.Value),
                lines.Select(l => new BudgetBaselineLineDto(l.MainId, l.SubId, l.Amount)).ToList()));
        });

        g.MapGet("/{id}", async (string id, AppDbContext db) =>
        {
            var b = await db.Budgets
                .Include(x => x.Items).ThenInclude(i => i.Categories)
                .AsNoTracking()
                .FirstOrDefaultAsync(x => x.Id == id);
            return b is null ? Results.NotFound() : Results.Ok(b.ToDto());
        });

        g.MapPost("", async (BudgetWriteDto dto, AppDbContext db) =>
        {
            if (Validate(dto, out var name, out var from, out var to) is string err)
                return Results.BadRequest(err);
            if (await ValidateItems(db, dto.Items) is string itemErr) return Results.BadRequest(itemErr);
            // Names are not unique: two plans may legitimately share one (different ranges).
            var id = await UniqueId(db, "bg", async gid => await db.Budgets.AnyAsync(b => b.Id == gid));
            var b = new Budget { Id = id, Name = name, From = from, To = to, BaselineMonths = JoinMonths(dto.BaselineMonths) };
            await AddItems(db, b, dto.Items);
            db.Budgets.Add(b);
            await db.SaveChangesAsync();
            return Results.Created($"/api/budgets/{b.Id}", b.ToDto());
        });

        g.MapPut("/{id}", async (string id, BudgetWriteDto dto, AppDbContext db) =>
        {
            var b = await db.Budgets.Include(x => x.Items).ThenInclude(i => i.Categories)
                .FirstOrDefaultAsync(x => x.Id == id);
            if (b is null) return Results.NotFound();
            if (Validate(dto, out var name, out var from, out var to) is string err)
                return Results.BadRequest(err);
            if (dto.Items is { Count: > 0 } && b.Items.Count > 0)
                return Results.BadRequest("This budget already has items.");
            if (await ValidateItems(db, dto.Items) is string itemErr) return Results.BadRequest(itemErr);

            if (dto.BaselineMonths is not null) b.BaselineMonths = JoinMonths(dto.BaselineMonths);
            await AddItems(db, b, dto.Items);
            b.Name = name;
            b.From = from;
            b.To = to;
            await db.SaveChangesAsync();
            return Results.Ok(b.ToDto());
        });

        // Deleting a budget takes its items with it (cascade); nothing else references them.
        g.MapDelete("/{id}", async (string id, AppDbContext db) =>
        {
            var b = await db.Budgets.FindAsync(id);
            if (b is null) return Results.NotFound();
            db.Budgets.Remove(b);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // ---- items ----

        g.MapPost("/{id}/items", async (string id, BudgetItemWriteDto dto, AppDbContext db) =>
        {
            if (!await db.Budgets.AnyAsync(b => b.Id == id)) return Results.NotFound();
            if (await ValidateItem(db, dto) is string err) return Results.BadRequest(err);

            var maxOrder = await db.BudgetItems.Where(i => i.BudgetId == id)
                .MaxAsync(i => (int?)i.SortOrder) ?? -1;
            var item = await NewItem(db, dto, maxOrder + 1);
            item.BudgetId = id;
            db.BudgetItems.Add(item);
            await db.SaveChangesAsync();
            return Results.Created($"/api/budgets/{id}/items/{item.Id}", item.ToDto());
        });

        g.MapPut("/{id}/items/{itemId:int}", async (string id, int itemId, BudgetItemWriteDto dto, AppDbContext db) =>
        {
            var item = await db.BudgetItems.Include(i => i.Categories)
                .FirstOrDefaultAsync(i => i.Id == itemId && i.BudgetId == id);
            if (item is null) return Results.NotFound();
            if (await ValidateItem(db, dto) is string err) return Results.BadRequest(err);

            item.Title = dto.Title.Trim();
            item.Amount = ResolveAmount(dto);
            item.Quantity = dto.Quantity;
            item.UnitPrice = dto.UnitPrice;
            item.MainId = string.IsNullOrEmpty(dto.MainId) ? null : dto.MainId;
            item.Note = NormalizeNote(dto.Note);
            item.Categories.Clear();
            foreach (var s in await LoadSubs(db, dto.CatIds)) item.Categories.Add(s);

            await db.SaveChangesAsync();
            return Results.Ok(item.ToDto());
        });

        g.MapDelete("/{id}/items/{itemId:int}", async (string id, int itemId, AppDbContext db) =>
        {
            var item = await db.BudgetItems.FirstOrDefaultAsync(i => i.Id == itemId && i.BudgetId == id);
            if (item is null) return Results.NotFound();
            db.BudgetItems.Remove(item);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // New planned amounts for several items at once: all are changed, or none.
        g.MapPut("/{id}/amounts", async (string id, List<BudgetAmountDto> dto, AppDbContext db) =>
        {
            var b = await db.Budgets.Include(x => x.Items).ThenInclude(i => i.Categories)
                .FirstOrDefaultAsync(x => x.Id == id);
            if (b is null) return Results.NotFound();
            foreach (var a in dto)
            {
                var item = b.Items.FirstOrDefault(i => i.Id == a.Id);
                if (item is null) return Results.BadRequest($"Unknown item {a.Id}.");
                // Its amount follows from quantity x unit price, see ResolveAmount.
                if (item.Quantity is not null && item.UnitPrice is not null) return Results.BadRequest($"Item {a.Id} is priced by quantity.");
                item.Amount = a.Amount;
            }
            await db.SaveChangesAsync();
            return Results.Ok(b.ToDto());
        });

        // ---- planned vs actual ----
        // GET /api/budgets/{id}/comparison?groupBy=main|sub
        // The actual side comes from ReportBuilder over the budget's range with every category
        // selected — the same numbers the spending report shows, read here and never written.
        g.MapGet("/{id}/comparison", async (HttpContext ctx, string id, AppDbContext db) =>
        {
            var budget = await db.Budgets
                .Include(b => b.Items).ThenInclude(i => i.Categories)
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Id == id);
            if (budget is null) return Results.NotFound();

            var groupBy = ctx.Request.Query.TryGetValue("groupBy", out var gb) && gb.ToString() == "sub"
                ? "sub" : "main";

            // Insertion order (no OrderBy) mirrors the report endpoint's category ordering.
            var mains = await db.Mains.AsNoTracking().ToListAsync();
            var subs = await db.Subs.AsNoTracking().ToListAsync();
            var tasks = await LoadTasks(db);

            var reportMains = mains
                .Select(m => new ReportMain(m.Id, m.Name, subs.Where(s => s.MainId == m.Id).Select(s => s.Id).ToList()))
                .ToList();
            var reportSubs = subs.Select(s => new ReportSub(s.Id, s.Name, s.MainId)).ToList();

            var actuals = ReportBuilder.Build(
                tasks, budget.From, budget.To, repSel: null, groupBy, reportMains, reportSubs);

            var planned = PlannedItems(budget);

            var r = BudgetComparison.Build(planned, actuals, groupBy, reportMains, reportSubs);

            // What the budget's earlier months come to, keyed like the rows.
            var months = Mapping.SplitMonths(budget.BaselineMonths);
            var usual = BudgetBaseline.Build(tasks, months, budget.From, budget.To)
                .GroupBy(l => (groupBy == "sub" ? l.SubId : l.MainId) ?? ReportBuilder.Uncategorized)
                .ToDictionary(x => x.Key, x => x.Sum(l => l.Amount));

            // How it is going on the day we are at, while the period is running.
            var today = DateOnly.FromDateTime(DateTime.Now);
            var pace = BudgetPace.IsRunning(budget.From, budget.To, today)
                ? BudgetPace.Build(planned, tasks, months, budget.From, budget.To, today,
                    ReportBuilder.Build(tasks, budget.From, today, repSel: null, groupBy, reportMains, reportSubs), groupBy)
                : null;
            // Outside the period, as on its last day or the day before it.
            var day = today > budget.To ? budget.To : today < budget.From ? budget.From.AddDays(-1) : today;
            var spending = BudgetForecast.Build(planned, tasks, months, budget.From, budget.To, day);
            var forecast = pace is null ? null : spending;

            return Results.Ok(new BudgetCompareDto(
                groupBy, r.Planned, r.Actual, r.Diff,
                r.Rows.Select(x => new BudgetCompareRowDto(x.Id, x.Name, x.Planned, x.Actual, x.Diff,
                    months.Count > 0 ? usual.GetValueOrDefault(x.Id) : null,
                    pace is null ? null : pace.GetValueOrDefault(x.Id)?.Expected ?? 0m,
                    pace is null ? null : pace.GetValueOrDefault(x.Id)?.Diff ?? 0m)).ToList(),
                pace is null ? null : today.ToString("yyyy-MM-dd"),
                pace?.Values.Sum(p => p.Expected), pace?.Values.Sum(p => p.Diff),
                forecast is null ? null : new BudgetForecastDto(forecast.Planned, forecast.Forecast,
                    forecast.Lines.Select(ToDto).ToList(), forecast.Outside.Select(ToDto).ToList()),
                spending is null ? null : new BudgetSpendingDto(spending.Planned, spending.Lines.Sum(l => l.Actual),
                    pace is null ? null : spending.Expected)));
        });
    }

    /// <summary>A budget's items (loaded with their categories) for the calculations.</summary>
    internal static List<PlannedItem> PlannedItems(Budget budget) => budget.Items
        .OrderBy(i => i.SortOrder).ThenBy(i => i.Id)
        .Select(i => new PlannedItem(i.Amount, i.MainId, i.Categories.Select(c => c.Id).ToList()))
        .ToList();

    private static BudgetForecastLineDto ToDto(ForecastLine l) => new(l.MainId, l.SubId, l.Planned, l.Actual, l.Forecast);

    /// <summary>Name + range checks shared by create and update. Returns an error, or null when valid.</summary>
    private static string? Validate(BudgetWriteDto dto, out string name, out DateOnly from, out DateOnly to)
    {
        name = dto.Name?.Trim() ?? "";
        from = default;
        to = default;
        if (string.IsNullOrEmpty(name)) return "Name is required.";
        var f = Mapping.ParseDate(dto.From);
        var t = Mapping.ParseDate(dto.To);
        if (f is null || t is null) return "A from and to date are required.";
        if (f > t) return "The from date must not be after the to date.";
        if (!BudgetMonth.IsWhole(f.Value, t.Value)) return "A budget must cover one or more whole months from its start date.";
        if (BudgetBaseline.ParseMonths(dto.BaselineMonths) is null) return "Months must be yyyy-MM.";
        from = f.Value;
        to = t.Value;
        return null;
    }

    private static string? JoinMonths(List<string>? months) =>
        BudgetBaseline.ParseMonths(months) is { Count: > 0 } m ? string.Join(',', m) : null;

    internal static async Task<List<ReportTask>> LoadTasks(AppDbContext db) =>
        (await db.Todos.Include(t => t.Categories).AsNoTracking().ToListAsync())
            .Select(t => new ReportTask(t.Due, t.Amount, t.MainId, t.Categories.Select(c => c.Id).ToList()))
            .ToList();

    private static async Task<string?> ValidateItems(AppDbContext db, List<BudgetItemWriteDto>? items)
    {
        foreach (var i in items ?? [])
            if (await ValidateItem(db, i) is string err) return err;
        return null;
    }

    private static async Task AddItems(AppDbContext db, Budget b, List<BudgetItemWriteDto>? items)
    {
        foreach (var i in items ?? []) b.Items.Add(await NewItem(db, i, b.Items.Count));
    }

    private static async Task<BudgetItem> NewItem(AppDbContext db, BudgetItemWriteDto dto, int sortOrder) => new()
    {
        Title = dto.Title.Trim(),
        Amount = ResolveAmount(dto),
        Quantity = dto.Quantity,
        UnitPrice = dto.UnitPrice,
        MainId = string.IsNullOrEmpty(dto.MainId) ? null : dto.MainId,
        Note = NormalizeNote(dto.Note),
        Categories = await LoadSubs(db, dto.CatIds),
        SortOrder = sortOrder,
    };

    private static async Task<string?> ValidateItem(AppDbContext db, BudgetItemWriteDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.Title)) return "Title is required.";
        if (!HasPricing(dto) && dto.Amount is null)
            return "An amount, or a quantity and unit price, is required.";
        if (!string.IsNullOrEmpty(dto.MainId) && !await db.Mains.AnyAsync(m => m.Id == dto.MainId))
            return $"Unknown main category '{dto.MainId}'.";
        if (dto.CatIds is { Count: > 0 })
        {
            var known = await db.Subs.Where(s => dto.CatIds.Contains(s.Id)).Select(s => s.Id).ToListAsync();
            var unknown = dto.CatIds.Except(known).ToList();
            if (unknown.Count > 0) return $"Unknown sub category '{unknown[0]}'.";
        }
        return null;
    }

    private static bool HasPricing(BudgetItemWriteDto dto) => dto.Quantity is not null && dto.UnitPrice is not null;

    /// <summary>Quantity x unit price wins when both are given, so the stored amount can never
    /// drift from the pricing that produced it; otherwise the posted amount is used.</summary>
    private static decimal ResolveAmount(BudgetItemWriteDto dto) =>
        HasPricing(dto)
            ? Math.Round(dto.Quantity!.Value * dto.UnitPrice!.Value, 2, MidpointRounding.AwayFromZero)
            : dto.Amount!.Value;

    /// <summary>Trim a note; blank/whitespace becomes null ("no note"), as on tasks.</summary>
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

    // Backend-generated string id, mirroring the scheme in BankAccountEndpoints/CategoryEndpoints.
    private static async Task<string> UniqueId(AppDbContext db, string prefix, Func<string, Task<bool>> exists)
    {
        var baseTs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        for (var bump = 0; ; bump++)
        {
            var id = prefix + (baseTs + bump);
            if (!await exists(id)) return id;
        }
    }
}
