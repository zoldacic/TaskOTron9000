using TaskOTron.Api.Models;

namespace TaskOTron.Api.Services;

/// <summary>One occurrence of a repeating task: its day, and its time of day for a several-times-a-day task.</summary>
public readonly record struct Slot(DateOnly Due, TimeOnly? Time)
{
    public DateTime At => Due.ToDateTime(Time ?? TimeOnly.MinValue);
}

/// <summary>
/// The occurrences of a repeating task that can be ticked off one by one, also afterwards: the
/// recent ones up to the open task (or today, once nothing is open), newest first. They go back a
/// week for a several-times-a-day task, two weeks for a daily one, and a few steps for longer
/// repeats, but never before the series began.
/// </summary>
public static class RecurrenceInstances
{
    public static int Steps(Recurrence every) => every switch
    {
        Recurrence.Daily => 14,
        Recurrence.Weekly => 8,
        Recurrence.Monthly => 6,
        Recurrence.Quarterly => 4,
        Recurrence.Yearly => 3,
        _ => 0,
    };

    public const int DaysWithTimes = 7;

    /// <param name="every">How the series repeats.</param>
    /// <param name="times">Its times of day; empty for once per step.</param>
    /// <param name="last">The newest occurrence to list: the open task's, else now.</param>
    /// <param name="start">The day the series began (its earliest task); nothing before it.</param>
    public static List<Slot> Slots(Recurrence every, IReadOnlyList<TimeOnly> times, Slot last, DateOnly start)
    {
        var slots = new List<Slot>();
        if (every == Recurrence.None) return slots;
        if (every == Recurrence.Daily && times.Count > 0)
        {
            for (var d = 0; d < DaysWithTimes; d++)
            {
                var day = last.Due.AddDays(-d);
                if (day < start) break;
                foreach (var t in times.OrderDescending())
                    if (d > 0 || last.Time is not { } lt || t <= lt) slots.Add(new(day, t));
            }
            return slots;
        }
        for (var k = 0; k < Steps(every); k++)
        {
            var day = RecurrenceRules.Step(last.Due, every, -k);
            if (day < start) break;
            slots.Add(new(day, null));
        }
        return slots;
    }

    /// <summary>
    /// True when task <paramref name="t"/> is the occurrence <paramref name="s"/>: by its alarm for a
    /// time of day (the alarm is when it is due), else by its date.
    /// </summary>
    public static bool Is(Todo t, Slot s) =>
        s.Time is { } time ? t.AlarmAt == s.Due.ToDateTime(time) : t.Due == s.Due;
}
