namespace TaskOTron.Api.Models;

/// <summary>A task. Replaces the prototype's in-memory todo objects.</summary>
public class Todo
{
    // Int PK, autoincrement — replaces the prototype's nextId counter.
    public int Id { get; set; }
    public string Title { get; set; } = default!;
    public bool Done { get; set; }

    // The day the task was ticked off, stamped by the server when Done flips to true and cleared
    // when it flips back. Not editable from the UI — it exists so "done today" can ignore Due.
    public DateOnly? DoneAt { get; set; }

    // Free-text note attached to the task. null/blank = no note.
    public string? Note { get; set; }

    // ISO yyyy-MM-dd, nullable. Stored as TEXT by SQLite; sorts lexically like the prototype's strings.
    public DateOnly? Due { get; set; }

    // null = "no amount". Positive = income, negative = spend.
    public decimal? Amount { get; set; }

    public DateKind DateKind { get; set; } = DateKind.Due;

    // The bank account this task belongs to (set on import). null = none.
    public string? BankAccountId { get; set; }
    public BankAccount? BankAccount { get; set; }

    // The required single "main" category. Exactly one per task (business rule);
    // independent of the sub-categories below, which may span other mains.
    public string MainId { get; set; } = default!;
    public Main Main { get; set; } = default!;

    // Many-to-many with Sub (the prototype's catIds[]). Zero-to-many, and a sub
    // may belong to a different main than MainId.
    public ICollection<Sub> Categories { get; set; } = new List<Sub>();

    // How often the task comes back; ticking off a repeating task creates the next one.
    public Recurrence Recurrence { get; set; } = Recurrence.None;

    // For a daily task that comes back several times a day: its times, "HH:mm" sorted and
    // comma-separated ("08:00,14:00,20:00"). null for any other task, or once a day.
    public string? RepeatTimes { get; set; }

    // Set on a task created by ticking off a repeating one: the id of that task. Lets un-ticking
    // remove the copy again. A plain column, not a foreign key — deleting the parent is fine.
    public int? RecurrenceParentId { get; set; }

    // Every task of one repeating series (the first task, its copies, and occurrences ticked off
    // afterwards) carries the first task's id; the first task itself may leave it null.
    public int? SeriesId { get; set; }

    // An alarm: a notification pushed to the user's phone/computer at this time. Local wall-clock
    // time (the server runs in the user's own time zone), minute precision. null = no alarm.
    public DateTime? AlarmAt { get; set; }

    // True once the alarm has rung (or its time had already passed when it was set), so it rings once.
    public bool AlarmSent { get; set; }
}
