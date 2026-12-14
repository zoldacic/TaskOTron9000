using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>The phone widget's feed: the app's Today list, in order, with a summary and text lines.</summary>
public class WidgetFeedTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 8, 30, 0);
    private static readonly DateOnly Today = DateOnly.FromDateTime(Now);

    private static Todo T(int id, string title, DateOnly? due, bool done = false, DateKind kind = DateKind.Due, DateTime? alarm = null) =>
        new() { Id = id, Title = title, Due = due, Done = done, DateKind = kind, MainId = "m", AlarmAt = alarm };

    [Fact]
    public void Lists_open_tasks_due_today_or_earlier_overdue_first_then_by_alarm()
    {
        var feed = WidgetFeed.Build(
        [
            T(1, "Gym", Today),
            T(2, "Call dentist", Today, alarm: Today.ToDateTime(new TimeOnly(14, 0))),
            T(3, "Pay rent", Today.AddDays(-2)),
            T(4, "Tomorrow's thing", Today.AddDays(1)),
            T(5, "Done already", Today, done: true),
            T(6, "ICA", Today, kind: DateKind.Transaction),
            T(7, "No date", null),
            T(8, "Morning pills", Today, alarm: Today.ToDateTime(new TimeOnly(7, 0))),
            T(9, "Alarm another day", Today, alarm: Today.AddDays(1).ToDateTime(new TimeOnly(6, 0))),
        ], Now, "en");

        Assert.Equal(["Pay rent", "Morning pills", "Call dentist", "Alarm another day", "Gym"], feed.Tasks.Select(t => t.Title));
        Assert.Equal(5, feed.Count);
        Assert.Equal(1, feed.Overdue);
        Assert.Equal("5 tasks today · 1 overdue", feed.Summary);
        Assert.Equal("• Pay rent (overdue)\n• Morning pills 07:00\n• Call dentist 14:00\n• Alarm another day\n• Gym", feed.Text);
        Assert.Equal("2026-12-14", feed.Date);
        Assert.Equal("08:30", feed.Updated);
        Assert.Null(feed.Tasks.Single(t => t.Title == "Alarm another day").Alarm);
    }

    [Fact]
    public void Speaks_swedish_and_says_when_there_is_nothing()
    {
        Assert.Equal("Inget att göra idag", WidgetFeed.Build([], Now, "sv").Summary);
        Assert.Equal("Nothing to do today", WidgetFeed.PlainText(WidgetFeed.Build([], Now, "en")));
        var one = WidgetFeed.Build([T(1, "Städa", Today.AddDays(-1))], Now, "sv");
        Assert.Equal("1 uppgift idag · 1 försenad", one.Summary);
        Assert.Equal("1 uppgift idag · 1 försenad\n• Städa (försenad)", WidgetFeed.PlainText(one));
    }

    [Fact]
    public void Long_lists_are_cut_with_a_count_of_the_rest()
    {
        var many = Enumerable.Range(1, 15).Select(i => T(i, $"Task {i:00}", Today)).ToList();
        var feed = WidgetFeed.Build(many, Now, "en");
        var lines = feed.Text.Split('\n');
        Assert.Equal(WidgetFeed.MaxLines + 1, lines.Length);
        Assert.Equal("+3 more", lines[^1]);
        Assert.Equal(15, feed.Tasks.Count);
    }
}
