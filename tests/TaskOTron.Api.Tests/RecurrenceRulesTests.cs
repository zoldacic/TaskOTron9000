using TaskOTron.Api.Models;
using TaskOTron.Api.Services;
using Xunit;

namespace TaskOTron.Api.Tests;

/// <summary>Repeating tasks: the next date, the copy made on ticking off, and when it can be taken back.</summary>
public class RecurrenceRulesTests
{
    private static readonly DateOnly Today = new(2026, 12, 12);
    private static DateOnly D(int y, int m, int d) => new(y, m, d);

    [Theory]
    [InlineData(Recurrence.Weekly, "2026-12-10", "2026-12-17")]
    [InlineData(Recurrence.Monthly, "2026-12-25", "2027-01-25")]
    [InlineData(Recurrence.Quarterly, "2026-12-20", "2027-03-20")]
    [InlineData(Recurrence.Yearly, "2026-12-31", "2027-12-31")]
    [InlineData(Recurrence.Monthly, "2027-01-31", "2027-02-28")] // the month allows no 31st
    public void Next_due_is_one_step_after_the_due_date(Recurrence every, string due, string expected) =>
        Assert.Equal(DateOnly.Parse(expected), RecurrenceRules.NextDue(DateOnly.Parse(due), every, Today));

    [Fact]
    public void A_task_ticked_off_late_steps_on_until_the_date_is_not_in_the_past()
    {
        // Due 25 Aug, ticked off 12 Dec: Sep/Oct/Nov 25 are past, so the next is 25 Dec.
        Assert.Equal(D(2026, 12, 25), RecurrenceRules.NextDue(D(2026, 8, 25), Recurrence.Monthly, Today));
        // Stepping counts from the original date, so the day is kept (31 → 31, not 28 → 28).
        Assert.Equal(D(2026, 12, 31), RecurrenceRules.NextDue(D(2026, 1, 31), Recurrence.Monthly, Today));
    }

    [Fact]
    public void A_task_without_a_due_date_counts_from_today() =>
        Assert.Equal(D(2026, 12, 19), RecurrenceRules.NextDue(null, Recurrence.Weekly, Today));

    private static Todo Bill() => new()
    {
        Id = 7, Title = "Bahnhof", Done = true, Due = D(2026, 12, 27), Amount = -399m,
        DateKind = DateKind.Transaction, MainId = "hem", BankAccountId = "kort", Note = "betald med swish",
        Categories = [new Sub { Id = "bredband", MainId = "hem", Name = "Bredband" }],
        Recurrence = Recurrence.Monthly,
    };

    [Fact]
    public void The_next_task_copies_the_bill_but_not_its_note_or_amount()
    {
        var next = RecurrenceRules.CreateNext(Bill(), Today);
        Assert.Equal("Bahnhof", next.Title);
        Assert.False(next.Done);
        Assert.Equal(D(2027, 1, 27), next.Due);
        Assert.Null(next.Amount); // the bank import brings the real amount; no double counting
        Assert.Equal(DateKind.Due, next.DateKind);
        Assert.Equal("hem", next.MainId);
        Assert.Equal("kort", next.BankAccountId);
        Assert.Equal(["bredband"], next.Categories.Select(c => c.Id));
        Assert.Equal(Recurrence.Monthly, next.Recurrence);
        Assert.Equal(7, next.RecurrenceParentId);
        Assert.Null(next.Note);
    }

    [Fact]
    public void Only_an_unchanged_next_task_counts_as_untouched()
    {
        var bill = Bill();
        Assert.True(RecurrenceRules.IsUntouchedNext(bill, RecurrenceRules.CreateNext(bill, Today)));

        var changed = RecurrenceRules.CreateNext(bill, Today);
        changed.Title = "Bahnhof bredband";
        Assert.False(RecurrenceRules.IsUntouchedNext(bill, changed));

        var noted = RecurrenceRules.CreateNext(bill, Today);
        noted.Note = "höjt pris";
        Assert.False(RecurrenceRules.IsUntouchedNext(bill, noted));

        var ticked = RecurrenceRules.CreateNext(bill, Today);
        ticked.Done = true;
        Assert.False(RecurrenceRules.IsUntouchedNext(bill, ticked));
    }
}
