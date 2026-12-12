using System.Globalization;
using System.IO.Compression;
using System.Security;
using System.Text;

namespace TaskOTron.Api.Services;

/// <summary>How a cell is formatted. The numbers are indexes into the fixed cellXfs list below.</summary>
public enum XlsxStyle { Normal = 0, Money = 1, Date = 2, Header = 3, MoneyBold = 4, Title = 5, Muted = 6 }

/// <summary>One cell: a string, number or date, with a style.</summary>
public readonly record struct XlsxCell(object? Value, XlsxStyle Style = XlsxStyle.Normal)
{
    public static implicit operator XlsxCell(string? s) => new(s);
    public static implicit operator XlsxCell(decimal d) => new(d);
}

public enum XlsxChartKind { Column, StackedColumn, Bar, Pie, Line }

/// <summary>A series: its name cell, and the value cells (one column, rows First..Last).</summary>
public sealed record XlsxSeries(string Name, int NameRow, int Col, int FirstRow, int LastRow, IReadOnlyList<decimal> Values);

/// <summary>
/// A native Excel chart drawn from cells on the same sheet. Categories are read from column
/// <see cref="CategoryCol"/>, rows FirstRow..LastRow (0-based). Placed at From/To (col, row).
/// </summary>
public sealed record XlsxChart(
    XlsxChartKind Kind, string Title,
    int CategoryCol, int FirstRow, int LastRow, IReadOnlyList<string> Categories,
    IReadOnlyList<XlsxSeries> Series,
    (int Col, int Row) From, (int Col, int Row) To);

public sealed class XlsxSheet(string name)
{
    public string Name { get; } = SafeName(name);
    public List<List<XlsxCell>> Rows { get; } = [];
    public List<double> ColumnWidths { get; } = [];
    public List<XlsxChart> Charts { get; } = [];
    /// <summary>Freeze the rows above this one (0 = no freeze).</summary>
    public int FreezeRows { get; set; }
    /// <summary>Autofilter over a range "A1:H20", or null.</summary>
    public string? AutoFilter { get; set; }

    public void Add(params XlsxCell[] cells) => Rows.Add([.. cells]);

    private static string SafeName(string n)
    {
        var clean = new string(n.Where(c => !"[]:*?/\\".Contains(c)).ToArray()).Trim();
        if (clean.Length == 0) clean = "Sheet";
        return clean.Length > 31 ? clean[..31] : clean;
    }
}

/// <summary>
/// Writes a small .xlsx (Office Open XML) with values, a few fixed styles, frozen headers,
/// autofilters and native charts — enough for the report export, with no third-party library.
/// Charts reference the sheet's cells and carry a cached copy of the values, so they show
/// up in viewers that do not recalculate (phone previews) as well as in Excel and Sheets.
/// </summary>
public static class XlsxWriter
{
    private const string NsMain = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private const string NsRel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private const string NsPkgRel = "http://schemas.openxmlformats.org/package/2006/relationships";
    private const string NsDrawing = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
    private const string NsA = "http://schemas.openxmlformats.org/drawingml/2006/main";
    private const string NsChart = "http://schemas.openxmlformats.org/drawingml/2006/chart";
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    private static readonly DateOnly Epoch = new(1899, 12, 30);

    public static byte[] Write(IReadOnlyList<XlsxSheet> sheets)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var chartNo = 0;
            var drawingNo = 0;
            var contentTypes = new StringBuilder();
            contentTypes.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>""");

            var workbookSheets = new StringBuilder();
            var workbookRels = new StringBuilder();
            var definedNames = new StringBuilder();
            for (var i = 0; i < sheets.Count; i++)
            {
                var sheet = sheets[i];
                var n = i + 1;
                string? drawingRel = null;
                if (sheet.Charts.Count > 0)
                {
                    drawingNo++;
                    drawingRel = "rId1";
                    var anchors = new StringBuilder();
                    var drawingRels = new StringBuilder();
                    for (var c = 0; c < sheet.Charts.Count; c++)
                    {
                        chartNo++;
                        var chart = sheet.Charts[c];
                        Put(zip, $"xl/charts/chart{chartNo}.xml", ChartXml(sheet.Name, chart));
                        contentTypes.Append($"""<Override PartName="/xl/charts/chart{chartNo}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>""");
                        drawingRels.Append($"""<Relationship Id="rId{c + 1}" Type="{NsRel}/chart" Target="../charts/chart{chartNo}.xml"/>""");
                        anchors.Append(AnchorXml(chart, c + 1));
                    }
                    Put(zip, $"xl/drawings/drawing{drawingNo}.xml",
                        $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="{NsDrawing}" xmlns:a="{NsA}">{anchors}</xdr:wsDr>""");
                    Put(zip, $"xl/drawings/_rels/drawing{drawingNo}.xml.rels",
                        $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NsPkgRel}">{drawingRels}</Relationships>""");
                    Put(zip, $"xl/worksheets/_rels/sheet{n}.xml.rels",
                        $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NsPkgRel}"><Relationship Id="rId1" Type="{NsRel}/drawing" Target="../drawings/drawing{drawingNo}.xml"/></Relationships>""");
                    contentTypes.Append($"""<Override PartName="/xl/drawings/drawing{drawingNo}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>""");
                }
                Put(zip, $"xl/worksheets/sheet{n}.xml", SheetXml(sheet, drawingRel));
                contentTypes.Append($"""<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>""");
                workbookSheets.Append($"""<sheet name="{X(sheet.Name)}" sheetId="{n}" r:id="rId{n}"/>""");
                workbookRels.Append($"""<Relationship Id="rId{n}" Type="{NsRel}/worksheet" Target="worksheets/sheet{n}.xml"/>""");
                if (sheet.AutoFilter is not null)
                    definedNames.Append($"""<definedName name="_xlnm._FilterDatabase" localSheetId="{i}" hidden="1">{X(Abs(sheet.Name, sheet.AutoFilter))}</definedName>""");
            }
            workbookRels.Append($"""<Relationship Id="rId{sheets.Count + 1}" Type="{NsRel}/styles" Target="styles.xml"/>""");
            contentTypes.Append("</Types>");

            Put(zip, "[Content_Types].xml", contentTypes.ToString());
            Put(zip, "_rels/.rels",
                $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NsPkgRel}"><Relationship Id="rId1" Type="{NsRel}/officeDocument" Target="xl/workbook.xml"/></Relationships>""");
            var names = definedNames.Length > 0 ? $"<definedNames>{definedNames}</definedNames>" : "";
            Put(zip, "xl/workbook.xml",
                $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="{NsMain}" xmlns:r="{NsRel}"><bookViews><workbookView/></bookViews><sheets>{workbookSheets}</sheets>{names}</workbook>""");
            Put(zip, "xl/_rels/workbook.xml.rels",
                $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NsPkgRel}">{workbookRels}</Relationships>""");
            Put(zip, "xl/styles.xml", StylesXml);
        }
        return ms.ToArray();
    }

    // ---- cells ----

    /// <summary>"A", "B", … "AA" for a 0-based column.</summary>
    public static string Col(int col)
    {
        var s = "";
        for (col++; col > 0; col = (col - 1) / 26) s = (char)('A' + (col - 1) % 26) + s;
        return s;
    }

    public static string Ref(int col, int row) => $"{Col(col)}{row + 1}";

    private static string Abs(string sheet, string range) =>
        $"'{sheet.Replace("'", "''")}'!" + string.Join(":", range.Split(':').Select(r =>
        {
            var letters = new string(r.TakeWhile(char.IsLetter).ToArray());
            return $"${letters}${r[letters.Length..]}";
        }));

    private static string SheetXml(XlsxSheet sheet, string? drawingRel)
    {
        var sb = new StringBuilder();
        sb.Append($"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="{NsMain}" xmlns:r="{NsRel}">""");
        sb.Append("<sheetViews><sheetView workbookViewId=\"0\">");
        if (sheet.FreezeRows > 0)
            sb.Append($"""<pane ySplit="{sheet.FreezeRows}" topLeftCell="A{sheet.FreezeRows + 1}" activePane="bottomLeft" state="frozen"/>""");
        sb.Append("</sheetView></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>");
        if (sheet.ColumnWidths.Count > 0)
        {
            sb.Append("<cols>");
            for (var c = 0; c < sheet.ColumnWidths.Count; c++)
                sb.Append($"""<col min="{c + 1}" max="{c + 1}" width="{sheet.ColumnWidths[c].ToString(Inv)}" customWidth="1"/>""");
            sb.Append("</cols>");
        }
        sb.Append("<sheetData>");
        for (var r = 0; r < sheet.Rows.Count; r++)
        {
            sb.Append($"<row r=\"{r + 1}\">");
            var row = sheet.Rows[r];
            for (var c = 0; c < row.Count; c++)
            {
                var cell = row[c];
                var at = $"r=\"{Ref(c, r)}\"" + (cell.Style != XlsxStyle.Normal ? $" s=\"{(int)cell.Style}\"" : "");
                switch (cell.Value)
                {
                    case null:
                        if (cell.Style != XlsxStyle.Normal) sb.Append($"<c {at}/>");
                        break;
                    case string s:
                        sb.Append($"<c {at} t=\"inlineStr\"><is><t xml:space=\"preserve\">{X(s)}</t></is></c>");
                        break;
                    case DateOnly d:
                        sb.Append($"<c {at}><v>{d.DayNumber - Epoch.DayNumber}</v></c>");
                        break;
                    case decimal m:
                        sb.Append($"<c {at}><v>{m.ToString(Inv)}</v></c>");
                        break;
                    case int i:
                        sb.Append($"<c {at}><v>{i.ToString(Inv)}</v></c>");
                        break;
                    default:
                        sb.Append($"<c {at} t=\"inlineStr\"><is><t xml:space=\"preserve\">{X(cell.Value.ToString() ?? "")}</t></is></c>");
                        break;
                }
            }
            sb.Append("</row>");
        }
        sb.Append("</sheetData>");
        if (sheet.AutoFilter is not null) sb.Append($"<autoFilter ref=\"{sheet.AutoFilter}\"/>");
        if (drawingRel is not null) sb.Append($"<drawing r:id=\"{drawingRel}\"/>");
        sb.Append("</worksheet>");
        return sb.ToString();
    }

    // Fonts: 0 normal, 1 bold, 2 bold 14pt, 3 grey. Formats: 164 money, 165 ISO date.
    private const string StylesXml = """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts>
        <fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF7F7F7F"/><name val="Calibri"/></font></fonts>
        <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/><bgColor indexed="64"/></patternFill></fill></fills>
        <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
        <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
        <cellXfs count="7">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
        <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
        <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
        <xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
        <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
        <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
        </cellXfs>
        <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
        </styleSheet>
        """;

    // ---- charts ----

    private static string AnchorXml(XlsxChart chart, int relId) => $"""
        <xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>{chart.From.Col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{chart.From.Row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>{chart.To.Col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{chart.To.Row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="{relId + 1}" name="Chart {relId}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="{NsChart}"><c:chart xmlns:c="{NsChart}" xmlns:r="{NsRel}" r:id="rId{relId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>
        """;

    private static string ChartXml(string sheetName, XlsxChart ch)
    {
        string Range(int col, int first, int last) => Abs(sheetName, $"{Ref(col, first)}:{Ref(col, last)}");
        var cats = new StringBuilder();
        cats.Append($"<c:cat><c:strRef><c:f>{X(Range(ch.CategoryCol, ch.FirstRow, ch.LastRow))}</c:f><c:strCache><c:ptCount val=\"{ch.Categories.Count}\"/>");
        for (var i = 0; i < ch.Categories.Count; i++) cats.Append($"<c:pt idx=\"{i}\"><c:v>{X(ch.Categories[i])}</c:v></c:pt>");
        cats.Append("</c:strCache></c:strRef></c:cat>");

        var series = new StringBuilder();
        for (var s = 0; s < ch.Series.Count; s++)
        {
            var se = ch.Series[s];
            series.Append($"<c:ser><c:idx val=\"{s}\"/><c:order val=\"{s}\"/>");
            series.Append($"<c:tx><c:strRef><c:f>{X(Abs(sheetName, Ref(se.Col, se.NameRow)))}</c:f><c:strCache><c:ptCount val=\"1\"/><c:pt idx=\"0\"><c:v>{X(se.Name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>");
            if (ch.Kind == XlsxChartKind.Line)
                series.Append("<c:spPr><a:ln w=\"28575\"/></c:spPr><c:marker><c:symbol val=\"none\"/></c:marker>");
            if (ch.Kind is XlsxChartKind.Column or XlsxChartKind.Bar or XlsxChartKind.StackedColumn)
                series.Append("<c:invertIfNegative val=\"0\"/>");
            if (ch.Kind == XlsxChartKind.Pie)
                series.Append("<c:dLbls><c:showLegendKey val=\"0\"/><c:showVal val=\"0\"/><c:showCatName val=\"0\"/><c:showSerName val=\"0\"/><c:showPercent val=\"1\"/><c:showBubbleSize val=\"0\"/><c:showLeaderLines val=\"1\"/></c:dLbls>");
            series.Append(cats);
            series.Append($"<c:val><c:numRef><c:f>{X(Range(se.Col, se.FirstRow, se.LastRow))}</c:f><c:numCache><c:formatCode>#,##0.00</c:formatCode><c:ptCount val=\"{se.Values.Count}\"/>");
            for (var i = 0; i < se.Values.Count; i++) series.Append($"<c:pt idx=\"{i}\"><c:v>{se.Values[i].ToString(Inv)}</c:v></c:pt>");
            series.Append("</c:numCache></c:numRef></c:val>");
            if (ch.Kind == XlsxChartKind.Line) series.Append("<c:smooth val=\"0\"/>");
            series.Append("</c:ser>");
        }

        const string Axes = "<c:axId val=\"500\"/><c:axId val=\"600\"/>";
        var plot = ch.Kind switch
        {
            XlsxChartKind.Pie => $"<c:pieChart><c:varyColors val=\"1\"/>{series}<c:firstSliceAng val=\"0\"/></c:pieChart>",
            XlsxChartKind.Line => $"<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{series}<c:marker val=\"1\"/>{Axes}</c:lineChart>",
            _ => $"<c:barChart><c:barDir val=\"{(ch.Kind == XlsxChartKind.Bar ? "bar" : "col")}\"/><c:grouping val=\"{(ch.Kind == XlsxChartKind.StackedColumn ? "stacked" : "clustered")}\"/><c:varyColors val=\"0\"/>{series}<c:gapWidth val=\"60\"/>{(ch.Kind == XlsxChartKind.StackedColumn ? "<c:overlap val=\"100\"/>" : "")}{Axes}</c:barChart>",
        };
        var axes = ch.Kind == XlsxChartKind.Pie ? "" :
            // A horizontal bar chart lists its first category at the bottom; reverse it so the
            // order matches the table. Labels sit at the low end so negative bars don't hide them.
            $"<c:catAx><c:axId val=\"500\"/><c:scaling><c:orientation val=\"{(ch.Kind == XlsxChartKind.Bar ? "maxMin" : "minMax")}\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{(ch.Kind == XlsxChartKind.Bar ? "l" : "b")}\"/><c:numFmt formatCode=\"General\" sourceLinked=\"0\"/><c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"low\"/><c:crossAx val=\"600\"/><c:crosses val=\"autoZero\"/><c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/></c:catAx>"
            + $"<c:valAx><c:axId val=\"600\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{(ch.Kind == XlsxChartKind.Bar ? "b" : "l")}\"/><c:majorGridlines/><c:numFmt formatCode=\"#,##0\" sourceLinked=\"0\"/><c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/><c:crossAx val=\"500\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"between\"/></c:valAx>";
        var legend = ch.Series.Count > 1 || ch.Kind == XlsxChartKind.Pie
            ? "<c:legend><c:legendPos val=\"r\"/><c:overlay val=\"0\"/></c:legend>" : "";

        return $"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="{NsChart}" xmlns:a="{NsA}" xmlns:r="{NsRel}"><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>{X(ch.Title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>{plot}{axes}</c:plotArea>{legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>""";
    }

    // ---- helpers ----

    private static string X(string s) => SecurityElement.Escape(StripInvalid(s)) ?? "";

    /// <summary>Drops characters XML 1.0 cannot hold (control characters from odd bank exports).</summary>
    private static string StripInvalid(string s) =>
        s.Any(c => c < 0x20 && c is not ('\t' or '\n' or '\r'))
            ? new string(s.Where(c => c >= 0x20 || c is '\t' or '\n' or '\r').ToArray())
            : s;

    private static void Put(ZipArchive zip, string path, string content)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
        using var w = new StreamWriter(entry.Open(), new UTF8Encoding(false));
        w.Write(content.Trim());
    }
}
