using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>Which occurrences of a repeating task can be ticked off one by one, newest first.</summary>
public class RecurrenceInstancesTests
{
    private static readonly DateOnly Today = new(2026, 12, 19);
    private static TimeOnly T(int h) => new(h, 0);

    [Fact]
    public void Several_times_a_day_lists_a_week_of_times_up_to_the_open_one()
    {
        var slots = RecurrenceInstances.Slots(Recurrence.Daily, [T(8), T(14), T(20)], new(Today, T(14)), Today.AddDays(-30));
        Assert.Equal(new Slot(Today, T(14)), slots[0]); // today's 20:00 is still to come
        Assert.Equal(new Slot(Today, T(8)), slots[1]);
        Assert.Equal(new Slot(Today.AddDays(-1), T(20)), slots[2]);
        Assert.Equal(2 + 6 * 3, slots.Count);
        Assert.Equal(new Slot(Today.AddDays(-6), T(8)), slots[^1]);
    }

    [Fact]
    public void Never_lists_days_before_the_series_began()
    {
        var slots = RecurrenceInstances.Slots(Recurrence.Daily, [T(8), T(20)], new(Today, T(20)), Today.AddDays(-1));
        Assert.Equal(4, slots.Count);
        Assert.All(slots, s => Assert.True(s.Due >= Today.AddDays(-1)));
    }

    [Theory]
    [InlineData(Recurrence.Daily, 14, "2026-12-06")]
    [InlineData(Recurrence.Weekly, 8, "2026-10-31")]
    [InlineData(Recurrence.Monthly, 6, "2026-07-19")]
    [InlineData(Recurrence.Quarterly, 4, "2026-03-19")]
    [InlineData(Recurrence.Yearly, 3, "2024-12-19")]
    public void Longer_repeats_step_back_a_few_times(Recurrence every, int count, string oldest)
    {
        var slots = RecurrenceInstances.Slots(every, [], new(Today, null), new DateOnly(2000, 1, 1));
        Assert.Equal(count, slots.Count);
        Assert.Equal(Today, slots[0].Due);
        Assert.Equal(DateOnly.Parse(oldest), slots[^1].Due);
        Assert.All(slots, s => Assert.Null(s.Time));
    }

    [Fact]
    public void A_task_is_the_occurrence_of_its_day_and_alarm_time()
    {
        var t = new Todo { Title = "Pills", MainId = "m", Due = Today, AlarmAt = Today.ToDateTime(T(14)) };
        Assert.True(RecurrenceInstances.Is(t, new(Today, T(14))));
        Assert.False(RecurrenceInstances.Is(t, new(Today, T(8))));
        Assert.True(RecurrenceInstances.Is(t, new(Today, null)));
        // A time of day goes by the alarm, also when the date says otherwise.
        var early = new Todo { Title = "Pills", MainId = "m", Due = Today, AlarmAt = Today.AddDays(1).ToDateTime(T(8)) };
        Assert.True(RecurrenceInstances.Is(early, new(Today.AddDays(1), T(8))));
        Assert.False(RecurrenceInstances.Is(early, new(Today, T(8))));
        Assert.False(RecurrenceInstances.Is(t, new(Today.AddDays(-1), null)));
    }
}
