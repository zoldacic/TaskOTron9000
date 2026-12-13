namespace TaskOTron.Api.Models;

/// <summary>
/// A readable name for a bank text that is hard to understand, such as a Swish phone number
/// ("46730396076" → "Mamma") or a cryptic merchant ("OK-Q8 BANK A" → "OKQ8 card bill").
/// Display only: task titles stay as the bank wrote them, so duplicate checks and saved
/// category rules keep working. Matching (text contained in the title, or the same phone
/// number written either way) is done by the client.
/// </summary>
public class TitleAlias
{
    /// <summary>PK: the text or phone number as entered, trimmed and lower-cased.</summary>
    public string Match { get; set; } = default!;
    public string Name { get; set; } = default!;
}
