using TaskOTron.Api.Models;

namespace TaskOTron.Api.Services;

/// <summary>What happens when a repeating task is ticked off: the next one, and its date.</summary>
public static class RecurrenceRules
{
    /// <summary>
    /// The next due date: one step (week, month, 3 months, year) after the task's due date, or
    /// after today if it has none. A task ticked off long after it was due steps on until the
    /// date is no longer in the past, so catching up never leaves a trail of overdue copies.
    /// Month steps keep the day where the month allows (31 Jan → 28 Feb).
    /// </summary>
    public static DateOnly NextDue(DateOnly? due, Recurrence every, DateOnly today)
    {
        var start = due ?? today;
        var next = Step(start, every, 1);
        for (var n = 2; next < today; n++) next = Step(start, every, n);
        return next;
    }

    private static DateOnly Step(DateOnly from, Recurrence every, int times) => every switch
    {
        Recurrence.Weekly => from.AddDays(7 * times),
        Recurrence.Monthly => from.AddMonths(times),
        Recurrence.Quarterly => from.AddMonths(3 * times),
        Recurrence.Yearly => from.AddYears(times),
        _ => throw new ArgumentOutOfRangeException(nameof(every), every, "The task does not repeat."),
    };

    /// <summary>
    /// The next task for a repeating one that was just ticked off: same title, categories, bank
    /// account and repetition, open, with the next due date (and the alarm moved along with it).
    /// Neither the note (usually about that one occurrence) nor the amount is carried over: a dated
    /// task with an amount counts in the spending report, so a copied amount would count the bill
    /// twice once the bank import brings in the real transaction.
    /// </summary>
    public static Todo CreateNext(Todo done, DateOnly today)
    {
        var due = NextDue(done.Due, done.Recurrence, today);
        return new()
        {
            Title = done.Title,
            Done = false,
            Due = due,
            AlarmAt = AlarmRules.Shift(done, due),
            Amount = null,
            DateKind = DateKind.Due,
            MainId = done.MainId,
            BankAccountId = done.BankAccountId,
            Categories = done.Categories.ToList(),
            Recurrence = done.Recurrence,
            RecurrenceParentId = done.Id,
        };
    }

    /// <summary>
    /// True when <paramref name="next"/> is still exactly what ticking off created, so taking the
    /// tick back can remove it. Once the user has changed or ticked it, it stays.
    /// </summary>
    public static bool IsUntouchedNext(Todo parent, Todo next) =>
        !next.Done
        && next.Title == parent.Title
        && next.Amount is null
        && next.MainId == parent.MainId
        && next.BankAccountId == parent.BankAccountId
        && next.Recurrence == parent.Recurrence
        && string.IsNullOrEmpty(next.Note)
        && next.Categories.Select(c => c.Id).Order().SequenceEqual(parent.Categories.Select(c => c.Id).Order());
}
