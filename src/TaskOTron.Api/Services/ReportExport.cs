using System.Globalization;

namespace TaskOTron.Api.Services;

/// <summary>A task as the export lists it, with names already looked up.</summary>
public record ExportTask(
    DateOnly? Due, decimal? Amount, string Title, string? MainId, IReadOnlyList<string> CatIds,
    string MainName, string SubNames, string BankAccount, string Note, bool Done);

/// <summary>
/// Builds the spending-report workbook. The layout is fixed, so every export has the same
/// sheets, tables and charts in the same places — only the numbers change:
/// <list type="number">
/// <item>Summary: period, money in/out/net, a table per category, a bar chart of the net per
/// category and a pie chart of the share of spending.</item>
/// <item>Per month: a month × category table (always by calendar month, whatever the range),
/// a stacked column chart per month and a line chart of the running balance.</item>
/// <item>Transactions: every task behind the totals, with a filter on each column.</item>
/// </list>
/// All wording comes from <paramref name="labels"/>, so the file follows the app's language.
/// </summary>
public static class ReportExport
{
    /// <summary>Label keys the client sends; an absent key falls back to its English text.</summary>
    public static readonly IReadOnlyDictionary<string, string> EnglishLabels = new Dictionary<string, string>
    {
        ["sheetSummary"] = "Summary", ["sheetMonths"] = "Per month", ["sheetTransactions"] = "Transactions",
        ["title"] = "Spending report", ["period"] = "Period", ["grouping"] = "Grouped by",
        ["groupMain"] = "Main categories", ["groupSub"] = "Subcategories", ["generated"] = "Created",
        ["moneyIn"] = "Money in", ["moneyOut"] = "Money out", ["net"] = "Net", ["count"] = "Transactions",
        ["category"] = "Category", ["spent"] = "Spent", ["income"] = "Income", ["month"] = "Month",
        ["cumulative"] = "Running balance", ["chartByCategory"] = "Net per category",
        ["chartShare"] = "Share of spending", ["chartPerMonth"] = "Net per month by category",
        ["chartBalance"] = "Running balance", ["date"] = "Date", ["colTitle"] = "Title", ["amount"] = "Amount",
        ["mainCategory"] = "Category", ["subcategories"] = "Subcategories", ["bankAccount"] = "Bank account",
        ["note"] = "Note", ["done"] = "Done", ["yes"] = "Yes", ["uncategorized"] = "Uncategorized",
        ["empty"] = "No transactions in this period and selection.",
    };

    public static byte[] Build(
        IReadOnlyList<ExportTask> tasks, DateOnly from, DateOnly to, IReadOnlyCollection<string>? selection,
        string groupBy, IReadOnlyList<ReportMain> mains, IReadOnlyList<ReportSub> subs,
        IReadOnlyDictionary<string, string>? labels, DateOnly today, string? selectBy = null)
    {
        string L(string key) => labels is not null && labels.TryGetValue(key, out var v) && !string.IsNullOrWhiteSpace(v)
            ? v : EnglishLabels[key];
        string Name(ReportCategory c) => c.Id == ReportBuilder.Uncategorized ? L("uncategorized") : c.Name;

        var reportTasks = tasks.Select(t => new ReportTask(t.Due, t.Amount, t.MainId, t.CatIds)).ToList();
        var report = ReportBuilder.Build(reportTasks, from, to, selection, groupBy, mains, subs, granularity: "month", selectBy);
        var included = ReportBuilder.Selector(from, to, selection, selectBy ?? groupBy, mains, subs);
        var listed = tasks.Where((t, i) => included(reportTasks[i]))
            .OrderBy(t => t.Due).ThenBy(t => t.Title, StringComparer.CurrentCultureIgnoreCase).ToList();
        var cats = report.CategoryBreakdown;

        // ---- 1. Summary ----
        var summary = new XlsxSheet(L("sheetSummary"));
        summary.ColumnWidths.AddRange([28, 16, 16, 16]);
        summary.Add(new XlsxCell("TASK-O-TRON 9000 — " + L("title"), XlsxStyle.Title));
        summary.Add(L("period"), $"{Iso(from)} – {Iso(to)}");
        summary.Add(L("grouping"), groupBy == "sub" ? L("groupSub") : L("groupMain"));
        summary.Add(L("generated"), Iso(today));
        summary.Add();
        summary.Add(L("moneyIn"), new XlsxCell(report.MoneyIn, XlsxStyle.MoneyBold));
        summary.Add(L("moneyOut"), new XlsxCell(report.MoneyOut, XlsxStyle.MoneyBold));
        summary.Add(L("net"), new XlsxCell(report.Net, XlsxStyle.MoneyBold));
        summary.Add(L("count"), new XlsxCell(listed.Count));
        summary.Add();
        const int CatHeader = 10;
        summary.Add(H(L("category")), H(L("net")), H(L("spent")), H(L("income")));
        foreach (var c in cats)
            summary.Add(Name(c), M(c.Net), M(c.Net < 0 ? -c.Net : 0m), M(c.Net > 0 ? c.Net : 0m));
        if (cats.Count == 0)
        {
            summary.Add(new XlsxCell(L("empty"), XlsxStyle.Muted));
        }
        else
        {
            int first = CatHeader + 1, last = CatHeader + cats.Count;
            var names = cats.Select(Name).ToList();
            var chartRows = Math.Max(18, cats.Count + 4);
            summary.Charts.Add(new XlsxChart(XlsxChartKind.Bar, L("chartByCategory"), 0, first, last, names,
                [new XlsxSeries(L("net"), CatHeader, 1, first, last, cats.Select(c => c.Net).ToList())],
                (5, 0), (14, chartRows)));
            summary.Charts.Add(new XlsxChart(XlsxChartKind.Pie, L("chartShare"), 0, first, last, names,
                [new XlsxSeries(L("spent"), CatHeader, 2, first, last, cats.Select(c => c.Net < 0 ? -c.Net : 0m).ToList())],
                (5, chartRows + 1), (14, chartRows + 20)));
        }

        // ---- 2. Per month ----
        var months = new XlsxSheet(L("sheetMonths"));
        months.ColumnWidths.Add(12);
        months.ColumnWidths.AddRange(Enumerable.Repeat(14.0, cats.Count + 2));
        months.FreezeRows = 1;
        months.Add([H(L("month")), .. cats.Select(c => H(Name(c))), H(L("net")), H(L("cumulative"))]);
        var monthLabels = MonthLabels(from, to);
        var running = 0m;
        var balances = new List<decimal>();
        for (var i = 0; i < report.Buckets.Count; i++)
        {
            var b = report.Buckets[i];
            running += b.Net;
            balances.Add(running);
            months.Add([monthLabels[i], .. b.Parts.Select(M), M(b.Net), M(running)]);
        }
        if (cats.Count > 0 && report.Buckets.Count > 0)
        {
            int first = 1, last = report.Buckets.Count;
            var top = last + 2;
            months.Charts.Add(new XlsxChart(XlsxChartKind.StackedColumn, L("chartPerMonth"), 0, first, last, monthLabels,
                cats.Select((c, ci) => new XlsxSeries(Name(c), 0, ci + 1, first, last,
                    report.Buckets.Select(b => b.Parts[ci]).ToList())).ToList(),
                (0, top), (10, top + 20)));
            var balanceCol = cats.Count + 2;
            months.Charts.Add(new XlsxChart(XlsxChartKind.Line, L("chartBalance"), 0, first, last, monthLabels,
                [new XlsxSeries(L("cumulative"), 0, balanceCol, first, last, balances)],
                (0, top + 21), (10, top + 39)));
        }

        // ---- 3. Transactions ----
        var list = new XlsxSheet(L("sheetTransactions"));
        list.ColumnWidths.AddRange([12, 36, 14, 18, 28, 18, 36, 8]);
        list.FreezeRows = 1;
        list.Add(H(L("date")), H(L("colTitle")), H(L("amount")), H(L("mainCategory")), H(L("subcategories")),
            H(L("bankAccount")), H(L("note")), H(L("done")));
        foreach (var t in listed)
            list.Add(t.Due is DateOnly d ? new XlsxCell(d, XlsxStyle.Date) : default, t.Title,
                t.Amount is decimal a ? M(a) : default, t.MainName, t.SubNames, t.BankAccount, t.Note,
                t.Done ? L("yes") : "");
        list.AutoFilter = $"A1:H{Math.Max(listed.Count + 1, 2)}";

        return XlsxWriter.Write([summary, months, list]);
    }

    /// <summary>"2026-06", one per calendar month from <paramref name="from"/> to <paramref name="to"/>.</summary>
    public static List<string> MonthLabels(DateOnly from, DateOnly to)
    {
        var labels = new List<string>();
        for (var m = new DateOnly(from.Year, from.Month, 1); m <= to; m = m.AddMonths(1))
            labels.Add(m.ToString("yyyy-MM", CultureInfo.InvariantCulture));
        return labels;
    }

    private static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static XlsxCell H(string s) => new(s, XlsxStyle.Header);
    private static XlsxCell M(decimal d) => new(d, XlsxStyle.Money);
}
