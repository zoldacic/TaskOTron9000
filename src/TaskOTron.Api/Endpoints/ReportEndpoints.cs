using System.Globalization;
using Microsoft.EntityFrameworkCore;
using TaskOTron.Api.Data;
using TaskOTron.Api.Dtos;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Endpoints;

public static class ReportEndpoints
{
    public static void MapReportEndpoints(this IEndpointRouteBuilder app)
    {
        // GET /api/report?from=YYYY-MM-DD&to=YYYY-MM-DD&groupBy=main|sub&categories=personal,home,__none__
        // `groupBy` chooses the breakdown grain (default "main"); `categories` carries main ids
        // or sub ids, as `selectBy=main|sub` says (default: the same as groupBy). Omitting `categories` selects
        // all (repSel = null); an empty value selects none.
        app.MapGet("/api/report", async (HttpContext ctx, AppDbContext db, string? from, string? to) =>
        {
            var repStart = ParseOr(from, new DateOnly(2026, 7, 1));
            var repEnd = ParseOr(to, new DateOnly(2026, 7, 31));
            var groupBy = ctx.Request.Query.TryGetValue("groupBy", out var g) && g.ToString() == "sub"
                ? "sub" : "main";
            var selectBy = Grain(ctx.Request.Query["selectBy"]);

            IReadOnlyCollection<string>? repSel = null;
            if (ctx.Request.Query.TryGetValue("categories", out var raw))
            {
                repSel = raw.ToString()
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            }

            // Insertion order (no OrderBy) mirrors the prototype's mains array order.
            var mains = await db.Mains.AsNoTracking().ToListAsync();
            var subs = await db.Subs.AsNoTracking().ToListAsync();
            var todos = await db.Todos.Include(t => t.Categories).AsNoTracking().ToListAsync();

            var reportMains = mains
                .Select(m => new ReportMain(m.Id, m.Name, subs.Where(s => s.MainId == m.Id).Select(s => s.Id).ToList()))
                .ToList();
            var reportSubs = subs.Select(s => new ReportSub(s.Id, s.Name, s.MainId)).ToList();
            var tasks = todos
                .Select(t => new ReportTask(t.Due, t.Amount, t.MainId, t.Categories.Select(c => c.Id).ToList()))
                .ToList();

            var r = ReportBuilder.Build(tasks, repStart, repEnd, repSel, groupBy, reportMains, reportSubs, selectBy: selectBy);

            return Results.Ok(new ReportDto(
                r.MoneyIn, r.MoneyOut, r.Net, r.Granularity,
                r.Buckets.Select(b => new BucketDto(b.Label, b.Net, b.Parts.ToList())).ToList(),
                r.DailyBuckets.Select(b => new BucketDto(b.Label, b.Net, b.Parts.ToList())).ToList(),
                r.CategoryBreakdown.Select(c => new CategoryNetDto(c.Id, c.Name, c.Net)).ToList()));
        });

        // The report as an Excel workbook with fixed sheets and native charts — see ReportExport.
        app.MapPost("/api/export/report", async (ReportExportRequest req, AppDbContext db) =>
        {
            var from = ParseOr(req.From, new DateOnly(2026, 7, 1));
            var to = ParseOr(req.To, new DateOnly(2026, 7, 31));
            if (to < from) return Results.BadRequest("The end date is before the start date.");
            var groupBy = req.GroupBy == "sub" ? "sub" : "main";

            var mains = await db.Mains.AsNoTracking().ToListAsync();
            var subs = await db.Subs.AsNoTracking().ToListAsync();
            var accounts = await db.BankAccounts.AsNoTracking().ToDictionaryAsync(a => a.Id, a => a.Name);
            var todos = await db.Todos.Include(t => t.Categories).AsNoTracking().ToListAsync();
            var mainNames = mains.ToDictionary(m => m.Id, m => m.Name);
            var subOrder = subs.Select((x, i) => (x.Id, i)).ToDictionary(p => p.Id, p => p.i);

            var tasks = todos.Select(t => new ExportTask(
                t.Due, t.Amount, t.Title, t.MainId, t.Categories.Select(c => c.Id).ToList(),
                mainNames.GetValueOrDefault(t.MainId ?? "", ""),
                string.Join(", ", t.Categories.OrderBy(c => subOrder.GetValueOrDefault(c.Id)).Select(c => c.Name)),
                t.BankAccountId is not null ? accounts.GetValueOrDefault(t.BankAccountId, "") : "",
                t.Note ?? "", t.Done)).ToList();

            var bytes = ReportExport.Build(tasks, from, to, req.Categories, groupBy,
                mains.Select(m => new ReportMain(m.Id, m.Name, subs.Where(x => x.MainId == m.Id).Select(x => x.Id).ToList())).ToList(),
                subs.Select(x => new ReportSub(x.Id, x.Name, x.MainId)).ToList(),
                req.Labels, DateOnly.FromDateTime(DateTime.Now), Grain(req.SelectBy));
            return Results.File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                $"taskotron-{from:yyyy-MM-dd}_{to:yyyy-MM-dd}.xlsx");
        });
    }

    /// <summary>
    /// Body of POST /api/export/report: the report's period and selection as the report view
    /// holds them (Categories null = all), plus the workbook's wording in the app's language.
    /// </summary>
    public record ReportExportRequest(
        string? From, string? To, string? GroupBy, List<string>? Categories, Dictionary<string, string>? Labels,
        string? SelectBy = null);

    /// <summary>"main" or "sub"; anything else is null, which means "the same as groupBy".</summary>
    private static string? Grain(string? s) => s is "main" or "sub" ? s : null;

    private static DateOnly ParseOr(string? iso, DateOnly fallback) =>
        DateOnly.TryParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d
            : fallback;
}
