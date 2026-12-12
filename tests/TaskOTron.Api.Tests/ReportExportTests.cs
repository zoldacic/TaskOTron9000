using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;
using DocumentFormat.OpenXml.Validation;
using TaskOTron.Api.Services;
using Xunit;
using C = DocumentFormat.OpenXml.Drawing.Charts;

namespace TaskOTron.Api.Tests;

/// <summary>
/// The Excel export: the file must be valid Office Open XML (checked with Microsoft's own
/// validator, as Excel would), and hold the same sheets and charts every time.
/// </summary>
public class ReportExportTests
{
    private static readonly List<ReportMain> Mains =
    [
        new("mat", "Mat", ["matvaror", "snabbmat"]),
        new("hem", "Hem", ["el"]),
        new("lon", "Lön", []),
    ];
    private static readonly List<ReportSub> Subs =
    [
        new("matvaror", "Matvaror", "mat"), new("snabbmat", "Snabbmat", "mat"), new("el", "El", "hem"),
    ];

    private static ExportTask T(string date, decimal amount, string title, string main, params string[] subs) =>
        new(DateOnly.Parse(date), amount, title, main, subs, main, string.Join(", ", subs), "Kort", "", false);

    private static readonly List<ExportTask> Tasks =
    [
        T("2026-05-03", -300m, "MAXI ICA STO/26-05-03", "mat", "matvaror"),
        T("2026-05-25", 25000m, "LÖN", "lon"),
        T("2026-06-02", -120.5m, "MAX BURGERS", "mat", "snabbmat"),
        T("2026-06-10", -900m, "SKELLEFTEÅ KRAFT", "hem", "el"),
        T("2026-06-28", -410m, "WILLYS <&> \"special\"", "mat", "matvaror"),
        T("2026-08-01", -50m, "OUTSIDE THE PERIOD", "mat", "matvaror"),
        new(null, -10m, "NO DATE", "mat", [], "Mat", "", "", "", false),
    ];

    private static byte[] Export(IReadOnlyCollection<string>? selection = null, string groupBy = "main") =>
        ReportExport.Build(Tasks, new DateOnly(2026, 5, 1), new DateOnly(2026, 6, 30), selection, groupBy,
            Mains, Subs, new Dictionary<string, string> { ["sheetSummary"] = "Sammanfattning", ["net"] = "Netto" },
            new DateOnly(2026, 12, 12));

    private static SpreadsheetDocument Open(byte[] bytes) => SpreadsheetDocument.Open(new MemoryStream(bytes), false);

    private static List<string> Errors(byte[] bytes)
    {
        using var doc = Open(bytes);
        return new OpenXmlValidator().Validate(doc)
            .Select(e => $"{e.Part?.Uri} {e.Path?.XPath}: {e.Description}").ToList();
    }

    [Fact]
    public void Is_valid_office_open_xml()
    {
        Assert.Empty(Errors(Export()));
        Assert.Empty(Errors(Export(groupBy: "sub")));
    }

    [Fact]
    public void Has_the_same_sheets_and_charts_every_time()
    {
        using var doc = Open(Export());
        var wb = doc.WorkbookPart!;
        Assert.Equal(["Sammanfattning", "Per month", "Transactions"],
            wb.Workbook.Sheets!.Elements<Sheet>().Select(s => s.Name!.Value!).ToList());

        var parts = wb.Workbook.Sheets!.Elements<Sheet>()
            .Select(s => (WorksheetPart)wb.GetPartById(s.Id!)).ToList();
        var charts = parts.Select(p => p.DrawingsPart?.ChartParts.ToList() ?? []).ToList();
        Assert.Equal(2, charts[0].Count);
        Assert.Equal(2, charts[1].Count);
        Assert.Empty(charts[2]);

        var plots = charts.SelectMany(c => c).Select(c => c.ChartSpace.Descendants<C.PlotArea>().Single()).ToList();
        Assert.NotNull(plots[0].GetFirstChild<C.BarChart>());
        Assert.NotNull(plots[1].GetFirstChild<C.PieChart>());
        Assert.NotNull(plots[2].GetFirstChild<C.BarChart>());
        Assert.NotNull(plots[3].GetFirstChild<C.LineChart>());
        // Per month: one series per category in the report.
        Assert.Equal(3, plots[2].Descendants<C.BarChartSeries>().Count());
    }

    [Fact]
    public void Lists_only_the_tasks_behind_the_totals_in_date_order()
    {
        using var doc = Open(Export());
        var titles = Column(doc, 2, "B").Skip(1).ToList();
        Assert.Equal(["MAXI ICA STO/26-05-03", "LÖN", "MAX BURGERS", "SKELLEFTEÅ KRAFT", "WILLYS <&> \"special\""], titles);
    }

    [Fact]
    public void Respects_the_category_selection()
    {
        using var doc = Open(Export(selection: ["hem"]));
        Assert.Equal(["SKELLEFTEÅ KRAFT"], Column(doc, 2, "B").Skip(1).ToList());
    }

    [Fact]
    public void Has_one_row_per_calendar_month_with_a_running_balance()
    {
        using var doc = Open(Export());
        Assert.Equal(["2026-05", "2026-06"], Column(doc, 1, "A").Skip(1).ToList());
        // Columns: Month, Mat, Hem, Lön, Net, Running balance.
        Assert.Equal(["24700", "23269.5"], Column(doc, 1, "F").Skip(1).ToList());
    }

    [Fact]
    public void An_empty_period_still_gives_a_valid_file_without_charts()
    {
        var bytes = ReportExport.Build(Tasks, new DateOnly(2025, 1, 1), new DateOnly(2025, 1, 31), null, "main",
            Mains, Subs, null, new DateOnly(2026, 12, 12));
        Assert.Empty(Errors(bytes));
        using var doc = Open(bytes);
        Assert.All(doc.WorkbookPart!.WorksheetParts, p => Assert.Null(p.DrawingsPart));
    }

    [Fact]
    public void Month_labels_cover_every_month_of_the_range()
    {
        Assert.Equal(["2026-11", "2026-12", "2027-01"],
            ReportExport.MonthLabels(new DateOnly(2026, 11, 15), new DateOnly(2027, 1, 2)));
    }

    /// <summary>The text or number in one column of a sheet (0-based index), top to bottom.</summary>
    private static IEnumerable<string> Column(SpreadsheetDocument doc, int sheet, string col)
    {
        var wb = doc.WorkbookPart!;
        var s = wb.Workbook.Sheets!.Elements<Sheet>().ElementAt(sheet);
        var part = (WorksheetPart)wb.GetPartById(s.Id!);
        return part.Worksheet.Descendants<Row>()
            .Select(r => r.Elements<Cell>().FirstOrDefault(c => c.CellReference!.Value == col + r.RowIndex!.Value))
            .Where(c => c is not null)
            .Select(c => c!.InlineString?.Text?.Text ?? c.CellValue?.Text ?? "");
    }
}
