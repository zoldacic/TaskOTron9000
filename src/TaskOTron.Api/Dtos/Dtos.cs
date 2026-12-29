using TaskOTron.Api.Models;

namespace TaskOTron.Api.Dtos;

// ---- Tasks ----
public record TodoDto(
    int Id,
    string Title,
    bool Done,
    string? Due,           // ISO yyyy-MM-dd
    decimal? Amount,
    DateKind DateKind,
    string MainId,         // required single main category
    List<string> CatIds,
    string? BankAccountId,
    string? Note,
    string? DoneAt,       // ISO yyyy-MM-dd; server-stamped when completed, null while open
    Recurrence Recurrence = Recurrence.None,
    string? AlarmAt = null, // local yyyy-MM-ddTHH:mm; null = no alarm
    bool AlarmSent = false, // the alarm has rung (or its time had passed when it was set)
    List<string>? RepeatTimes = null, // daily task's times of day, HH:mm sorted; empty = once a day
    int? SeriesId = null); // the repeating series it belongs to (its first task's id)

public record TodoWriteDto(
    string Title,
    string? Due,
    decimal? Amount,
    DateKind DateKind = DateKind.Due,
    string? MainId = null, // required; validated in the endpoint
    List<string>? CatIds = null,
    string? BankAccountId = null,
    string? Note = null,
    Recurrence Recurrence = Recurrence.None,
    string? AlarmAt = null, // local yyyy-MM-ddTHH:mm; null = no alarm
    List<string>? RepeatTimes = null); // only for Daily: comes back at each of these HH:mm times

// One occurrence of a repeating task, for ticking them off one by one (also afterwards).
public record InstanceDto(
    string Due,     // ISO yyyy-MM-dd
    string? Time,   // HH:mm for a several-times-a-day task, else null
    bool Done,
    int? TodoId,    // the task that is this occurrence, if there is one
    bool Current);  // the open task the list shows

public record InstancesDto(int? CurrentId, List<InstanceDto> Instances);
public record InstanceWriteDto(string Due, string? Time, bool Done);

public record BulkDeleteDto(List<int> Ids);

// Apply one main category (+ optional subs) to the given tasks by id. The caller scopes the
// set (e.g. tasks in the current query whose title matches), so the endpoint just applies it.
public record BulkAccountDto(List<int> Ids, string? BankAccountId = null);
public record BulkCategorizeDto(List<int> Ids, string? MainId = null, List<string>? CatIds = null);

// ---- Categories ----
public record MainDto(string Id, string Name);
public record SubDto(string Id, string MainId, string Name, int TaskCount);
public record CategoriesDto(List<MainDto> Mains, List<SubDto> Subs);

public record MainWriteDto(string Name);
public record SubWriteDto(string MainId, string Name);
public record CategoryRenameDto(string Name);
// Move a sub to a different main. ReassignTasks = also realign the main category on tasks
// (and remembered import defaults) that were filed under the sub's old main.
public record SubMoveDto(string MainId, bool ReassignTasks = false);

// ---- Bank accounts ----
public record BankAccountDto(string Id, string Name, int TaskCount);
public record BankAccountWriteDto(string Name);

// ---- Saved queries ----
// Composable task-query criteria. All fields are "ignore when empty/any":
// Text blank, CatIds empty, null dates, DateKind/AmountKind "any", null amount bounds,
// null BankAccountId. BankAccountId "__none__" matches tasks with no account.
public record TaskQueryDto(
    string Text,
    List<string> CatIds,
    string? DueFrom,        // inclusive ISO yyyy-MM-dd
    string? DueTo,          // inclusive ISO yyyy-MM-dd
    string DateKind,        // "any" | "due" | "transaction"
    string AmountKind,      // "any" | "has" | "none" | "income" | "spend"
    decimal? AmountMin,     // bound on absolute amount
    decimal? AmountMax,     // bound on absolute amount
    string? BankAccountId); // specific id, "__none__", or null

public record SavedQueryDto(string Id, string Name, TaskQueryDto Query);
public record SavedQueryWriteDto(string Name, TaskQueryDto Query);

// ---- Saved reports ----
// How a spending report is set up. A relative period is worked out from today's date by the
// client each time the report is opened; only "custom" keeps its dates.
public record ReportSettingsDto(
    string Period,            // "month" | "last30" | "year" | "custom"
    string? From,             // inclusive ISO yyyy-MM-dd, custom only
    string? To,               // inclusive ISO yyyy-MM-dd, custom only
    List<string>? Categories, // sub ids plus "__none__"; null = all, empty = none
    string GroupBy,           // "main" | "sub"
    string Chart,             // "bars" | "line" | "cumulative"
    string CatChart);         // "bars" | "donut"

public record SavedReportDto(string Id, string Name, ReportSettingsDto Settings);
public record SavedReportWriteDto(string Name, ReportSettingsDto Settings);

// ---- Budgets ----
// Planned money. Kept apart from tasks everywhere except BudgetCompareDto, which is read-only.
// Amounts are signed like TodoDto.Amount: negative = planned spend, positive = planned income.
public record BudgetSummaryDto(
    string Id,
    string Name,
    string From,          // ISO yyyy-MM-dd
    string To,            // ISO yyyy-MM-dd
    int ItemCount,
    decimal PlannedTotal,
    List<string> BaselineMonths); // yyyy-MM, the earlier months it is measured against

public record BudgetItemDto(
    int Id,
    string Title,
    decimal Amount,
    decimal? Quantity,    // null unless priced as quantity x unit price
    decimal? UnitPrice,
    string? MainId,       // optional, unlike a task's
    List<string> CatIds,
    string? Note,
    int SortOrder);

public record BudgetDto(string Id, string Name, string From, string To, List<BudgetItemDto> Items, List<string> BaselineMonths);

/// <param name="BaselineMonths">yyyy-MM; null leaves an existing budget's months as they are.</param>
/// <param name="Items">Lines to fill the budget with; only for one that has none yet.</param>
public record BudgetWriteDto(
    string Name, string From, string To,
    List<string>? BaselineMonths = null, List<BudgetItemWriteDto>? Items = null);

/// <summary>What the chosen months come to over the budget's period, per main and first sub.</summary>
public record BudgetBaselineLineDto(string? MainId, string? SubId, decimal Amount);
/// <param name="Months">How many months the period covers; the monthly mean is multiplied by it.</param>
public record BudgetBaselineDto(decimal Months, List<BudgetBaselineLineDto> Lines);

/// <summary>Amount is required unless both Quantity and UnitPrice are given, in which case
/// the server computes it and ignores any Amount sent.</summary>
public record BudgetItemWriteDto(
    string Title,
    decimal? Amount = null,
    decimal? Quantity = null,
    decimal? UnitPrice = null,
    string? MainId = null,
    List<string>? CatIds = null,
    string? Note = null);

/// <summary>A new planned amount for one of a budget's items.</summary>
public record BudgetAmountDto(int Id, decimal Amount);

/// <param name="Diff">Actual − Planned: negative = over the plan, positive = under it.</param>
/// <param name="Usual">What the budget's earlier months come to for this row; null when it has none.</param>
/// <param name="Expected">While the period is running, how much of Planned should be used by today.</param>
/// <param name="PaceDiff">Actual up to today − Expected.</param>
public record BudgetCompareRowDto(
    string Id, string Name, decimal Planned, decimal Actual, decimal Diff, decimal? Usual = null,
    decimal? Expected = null, decimal? PaceDiff = null);
public record BudgetCompareDto(
    string GroupBy,       // "main" | "sub"
    decimal Planned,
    decimal Actual,
    decimal Diff,
    List<BudgetCompareRowDto> Rows,
    string? Today = null, // the day Expected and PaceDiff are for; null unless the period is running
    decimal? Expected = null,
    decimal? PaceDiff = null,
    BudgetForecastDto? Forecast = null, // null unless the period is running and spending is planned
    BudgetSpendingDto? Spending = null); // null when no spending is planned

/// <summary>The planned spending against what has been spent in its categories, up to today; money in
/// other categories and income are left out.</summary>
/// <param name="Expected">What would usually be spent by today; null unless the period is running.</param>
public record BudgetSpendingDto(decimal Planned, decimal Actual, decimal? Expected);

/// <summary>Where the planned spending is heading by the end of the period, whatever GroupBy is.</summary>
/// <param name="Outside">Spent so far in categories that aren't in the budget; not in the totals.</param>
public record BudgetForecastDto(decimal Planned, decimal Forecast, List<BudgetForecastLineDto> Lines, List<BudgetForecastLineDto> Outside);
public record BudgetForecastLineDto(string? MainId, string? SubId, decimal Planned, decimal Actual, decimal Forecast);

// ---- Title defaults ----
/// <summary>Amount null: the rule applies whatever the amount; otherwise only to that exact amount.</summary>
public record TitleDefaultDto(string NormalizedTitle, List<string> CatIds, string? MainId, decimal? Amount = null);
public record TitleAliasDto(string Match, string Name);
public record TitleDefaultWriteDto(string Match, List<string> CatIds, string? MainId = null, decimal? Amount = null);

// ---- Import ----
public record ImportParseRequest(string Text);
public record ImportRowDto(int Key, string Title, string? Date, decimal? Amount, bool Ok, List<string> CatIds, string? MainId);
public record ImportCommitRow(string Title, string? Date, decimal? Amount, List<string>? CatIds, string? MainId = null, string? BankAccountId = null, string? Note = null);
public record ImportCommitRequest(List<ImportCommitRow> Rows);
/// <summary>Statement texts to ask Claude about — nothing else about the rows is sent.</summary>
public record ImportSuggestRequest(List<string>? Titles);
/// <summary>Claude's pick for one text; Merchant says what it took the text to be.</summary>
public record ImportSuggestionDto(string Title, string MainId, List<string> CatIds, string Merchant);

// ---- Ask Claude ----
/// <summary>One turn of the conversation. Role is "user" or "assistant".</summary>
public record AskMessageDto(string Role, string Content);
public record AskRequest(List<AskMessageDto> Messages);
/// <summary>Whether the server has an Anthropic API key, so the UI can say so up front.</summary>
public record AskStatusDto(bool Configured, string Model);

// ---- Reports ----
public record BucketDto(string Label, decimal Net, List<decimal> Parts);
public record CategoryNetDto(string Id, string Name, decimal Net);
public record ReportDto(
    decimal MoneyIn,
    decimal MoneyOut,
    decimal Net,
    string Granularity,
    List<BucketDto> Buckets,
    List<BucketDto> DailyBuckets,
    List<CategoryNetDto> CategoryBreakdown);

// ---- Push notifications (alarms) ----
// The browser's PushSubscription.toJSON() shape: { endpoint, keys: { p256dh, auth } }.
public record PushKeysDto(string P256dh, string Auth);
public record PushSubscriptionDto(string Endpoint, PushKeysDto? Keys);
public record PushEndpointDto(string? Endpoint);
public record PushTestDto(string? Endpoint, string? Title, string? Body);

/// <summary>The category a new manual task starts in; both null = none chosen.</summary>
public record NewTaskDefaultDto(string? MainId, string? SubId);
