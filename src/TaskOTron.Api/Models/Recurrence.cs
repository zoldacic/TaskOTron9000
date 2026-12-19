namespace TaskOTron.Api.Models;

/// <summary>
/// How often a task comes back. When a repeating task is ticked off, the next one is created
/// with the next due date (see <see cref="Services.RecurrenceRules"/>). Serialized camelCase.
/// </summary>
public enum Recurrence
{
    None,
    Weekly,
    Monthly,
    Quarterly,
    Yearly,
    // Stored as a number, so a new value goes last whatever order the app shows them in.
    Daily,
}
