using System.Globalization;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Services;

/// <summary>What happens when a repeating task is ticked off: the next one, and its date.</summary>
public static class RecurrenceRules
{
    /// <summary>
    /// The next due date: one step (day, week, month, 3 months, year) after the task's due date, or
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

    public static DateOnly Step(DateOnly from, Recurrence every, int times) => every switch
    {
        Recurrence.Daily => from.AddDays(times),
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
    public static Todo CreateNext(Todo done, DateOnly today) => CreateNext(done, today.ToDateTime(TimeOnly.MinValue));

    /// <inheritdoc cref="CreateNext(Todo, DateOnly)"/>
    /// <remarks>
    /// A daily task with times of day comes back at the next of them (see <see cref="NextSlot"/>),
    /// with its alarm at that time, so it can come back several times a day.
    /// </remarks>
    public static Todo CreateNext(Todo done, DateTime now)
    {
        var today = DateOnly.FromDateTime(now);
        DateOnly due;
        DateTime? alarm;
        if (done.Recurrence == Recurrence.Daily && Times(done.RepeatTimes) is { Count: > 0 } times)
        {
            var slot = NextSlot(done, times, now);
            due = DateOnly.FromDateTime(slot);
            alarm = slot;
        }
        else
        {
            due = NextDue(done.Due, done.Recurrence, today);
            alarm = AlarmRules.Shift(done, due);
        }
        return new()
        {
            Title = done.Title,
            Done = false,
            Due = due,
            AlarmAt = alarm,
            Amount = null,
            DateKind = DateKind.Due,
            MainId = done.MainId,
            BankAccountId = done.BankAccountId,
            Categories = done.Categories.ToList(),
            Recurrence = done.Recurrence,
            RepeatTimes = done.RepeatTimes,
            RecurrenceParentId = done.Id,
            SeriesId = done.SeriesId ?? done.Id,
        };
    }

    /// <summary>
    /// The next time a several-times-a-day task is due: the first of its times after the one just
    /// ticked off (its alarm, else the start of its day) and after now, so a late tick skips the
    /// times already gone by instead of leaving overdue copies. Tomorrow's first time after the last.
    /// </summary>
    public static DateTime NextSlot(Todo done, IReadOnlyList<TimeOnly> times, DateTime now)
    {
        var current = done.AlarmAt ?? (done.Due ?? DateOnly.FromDateTime(now)).ToDateTime(TimeOnly.MinValue).AddMinutes(-1);
        var after = current > now ? current : now;
        var day = DateOnly.FromDateTime(after);
        for (var d = 0; d < 2; d++)
            foreach (var t in times)
                if (day.AddDays(d).ToDateTime(t) is var at && at > after) return at;
        return day.AddDays(2).ToDateTime(times[0]); // not reached: tomorrow always has the first time
    }

    /// <summary>The stored "HH:mm,HH:mm" times of day, in order; empty when there are none.</summary>
    public static List<TimeOnly> Times(string? stored) =>
        string.IsNullOrEmpty(stored)
            ? []
            : stored.Split(',').Select(s => TimeOnly.ParseExact(s, "HH:mm", CultureInfo.InvariantCulture)).Order().ToList();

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
        && next.RepeatTimes == parent.RepeatTimes
        && string.IsNullOrEmpty(next.Note)
        && next.Categories.Select(c => c.Id).Order().SequenceEqual(parent.Categories.Select(c => c.Id).Order());
}
