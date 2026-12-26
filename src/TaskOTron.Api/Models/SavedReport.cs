namespace TaskOTron.Api.Models;

/// <summary>A named spending report. Only its settings are kept, as a JSON blob (the serialized
/// <c>ReportSettingsDto</c>), so opening one always shows the current tasks.</summary>
public class SavedReport
{
    // String PK, generated backend-side ('r' + timestamp), mirroring the SavedQuery scheme.
    public string Id { get; set; } = default!;
    public string Name { get; set; } = default!;
    public string SettingsJson { get; set; } = default!;
}
