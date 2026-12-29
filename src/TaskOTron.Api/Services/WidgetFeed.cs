using System.Globalization;
using System.Text;
using TaskOTron.Api.Models;

namespace TaskOTron.Api.Services;

/// <summary>One task in the home-screen widget feed.</summary>
public sealed record WidgetTask(int Id, string Title, string Due, bool Overdue, string? Alarm);

/// <summary>
/// Today's tasks for a phone widget: the list, a one-line summary and ready-made text, plus the
/// tasks due tomorrow (kept apart, so older widgets that read only Tasks still show just today).
/// Budget is how the running budget is going; null when none covers today.
/// </summary>
public sealed record WidgetFeedDto(
    string Date, string Updated, int Count, int Overdue, string Summary, string Text, List<WidgetTask> Tasks,
    List<WidgetTask> Tomorrow, WidgetBudgetDto? Budget = null);

/// <summary>
/// The "Today" smart list for a home-screen widget (KWGT or any app that shows text from a URL):
/// open "do it by" tasks due today or earlier, like the app's own Today list (todo-util.ts
/// matches 'today'). Overdue first, then by alarm time, then by title.
/// </summary>
public static class WidgetFeed
{
    public const int MaxLines = 12;

    public static bool IsToday(Todo t, DateOnly today) =>
        !t.Done && t.DateKind == DateKind.Due && t.Due is { } due && due <= today;

    public static bool IsTomorrow(Todo t, DateOnly today) =>
        !t.Done && t.DateKind == DateKind.Due && t.Due == today.AddDays(1);

    /// <summary>The alarm time, only when it rings on the given day: that is what says something about the day's plan.</summary>
    private static TimeSpan? AlarmOn(Todo t, DateOnly day) =>
        t.AlarmAt is { } a && DateOnly.FromDateTime(a) == day ? a.TimeOfDay : null;

    private static WidgetTask ToTask(Todo t, DateOnly today, DateOnly day) => new(
        t.Id,
        t.Title,
        t.Due!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        t.Due < today,
        AlarmOn(t, day) is { } a ? new DateTime(a.Ticks).ToString("HH:mm", CultureInfo.InvariantCulture) : null);

    public static WidgetFeedDto Build(IEnumerable<Todo> todos, DateTime now, string lang)
    {
        var today = DateOnly.FromDateTime(now);
        var sv = lang == "sv";
        var tasks = todos.Where(t => IsToday(t, today))
            .OrderBy(t => t.Due < today ? 0 : 1)
            .ThenBy(t => t.Due)
            .ThenBy(t => AlarmOn(t, today) ?? TimeSpan.MaxValue)
            .ThenBy(t => t.Title, StringComparer.CurrentCultureIgnoreCase)
            .Select(t => ToTask(t, today, today))
            .ToList();
        var tomorrowDay = today.AddDays(1);
        var tomorrow = todos.Where(t => IsTomorrow(t, today))
            .OrderBy(t => AlarmOn(t, tomorrowDay) ?? TimeSpan.MaxValue)
            .ThenBy(t => t.Title, StringComparer.CurrentCultureIgnoreCase)
            .Select(t => ToTask(t, today, tomorrowDay))
            .ToList();
        var overdue = tasks.Count(t => t.Overdue);

        var summary = tasks.Count == 0
            ? (sv ? "Inget att göra idag" : "Nothing to do today")
            : (sv ? $"{tasks.Count} {(tasks.Count == 1 ? "uppgift" : "uppgifter")} idag" : $"{tasks.Count} {(tasks.Count == 1 ? "task" : "tasks")} today")
              + (overdue > 0 ? (sv ? $" · {overdue} {(overdue == 1 ? "försenad" : "försenade")}" : $" · {overdue} overdue") : "");
        if (tomorrow.Count > 0) summary += sv ? $" · {tomorrow.Count} imorgon" : $" · {tomorrow.Count} tomorrow";

        var text = new StringBuilder();
        foreach (var t in tasks.Take(MaxLines))
        {
            if (text.Length > 0) text.Append('\n');
            text.Append("• ").Append(t.Title);
            if (t.Alarm is not null) text.Append(' ').Append(t.Alarm);
            if (t.Overdue) text.Append(sv ? " (försenad)" : " (overdue)");
        }
        if (tasks.Count > MaxLines) text.Append('\n').Append(sv ? $"+{tasks.Count - MaxLines} till" : $"+{tasks.Count - MaxLines} more");

        return new WidgetFeedDto(
            today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            now.ToString("HH:mm", CultureInfo.InvariantCulture),
            tasks.Count, overdue, summary, text.ToString(), tasks, tomorrow);
    }

    /// <summary>The feed as plain text: the summary, then one task per line.</summary>
    public static string PlainText(WidgetFeedDto f) => f.Text.Length == 0 ? f.Summary : f.Summary + "\n" + f.Text;
}
