package app.taskotron.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.format.DateFormat;
import android.text.style.ForegroundColorSpan;
import android.text.style.StrikethroughSpan;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Date;
import java.util.HashSet;
import java.util.Set;

/**
 * Home-screen widget with TASK-O-TRON's Today list and, under a heading, tomorrow's tasks, read from
 * the server's /api/widget/today feed. Each task has a checkbox that ticks it off on the server. The list refreshes every 30 minutes,
 * just after midnight, when one of today's alarms is due, and on the refresh button. The last good
 * feed is kept, so the widget still shows something while the server (or Tailscale) is unreachable.
 * Below the tasks, a part of its own shows how the budget that covers today is going. Its figures
 * are hidden until tapped, and again when the screen goes off or after two minutes (SpendingService).
 */
public class TodayWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "app.taskotron.widget.REFRESH";
    static final String ACTION_DONE = "app.taskotron.widget.DONE";
    static final String ACTION_HIDE_SPENDING = "app.taskotron.widget.HIDE_SPENDING";
    static final String EXTRA_TASK = "task";
    /** How long the spending figures stay on show after a tap. */
    static final long SPENDING_SHOWN_MS = 2 * 60_000;

    private static final String TAG = "TaskOTronWidget";
    private static final String PREFS = "feed";
    private static final int OVERDUE = 0xFFFF99A4;
    private static final int ALARM = 0xFFFFC857;
    private static final int MUTED = 0xFF8A8A8A;
    /** Stable id of the "Tomorrow" heading row; task ids are always positive. */
    private static final long HEADER_ID = -1;
    private static final int ACCENT = 0xFF60CDFF;
    /** Below this height (dp) the budget part is left out, so the tasks keep some room. */
    private static final int BUDGET_MIN_HEIGHT = 210;
    private static final int TIMEOUT_MS = 10_000;
    /** Android delivers inexact alarms within a window; ten minutes is the shortest it honors. */
    private static final long WAKE_WINDOW_MS = 10 * 60_000;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_REFRESH.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            refresh(context);
        } else if (ACTION_DONE.equals(action)) {
            markDone(context, intent.getLongExtra(EXTRA_TASK, -1));
        } else if (ACTION_HIDE_SPENDING.equals(action)) {
            hideSpending(context);
            context.stopService(new Intent(context, SpendingService.class));
        } else {
            super.onReceive(context, intent);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context.getApplicationContext(), false); // resized: the budget part may fit now, or no longer
    }

    @Override
    public void onDisabled(Context context) {
        context.getSystemService(AlarmManager.class).cancel(wakeIntent(context));
        context.stopService(new Intent(context, SpendingService.class));
    }

    /** Shows the spending figures; the alarm is only a backup should Android kill SpendingService. */
    static void showSpending(Context c) {
        long until = System.currentTimeMillis() + SPENDING_SHOWN_MS;
        prefs(c).edit().putLong("spendingUntil", until).apply();
        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, until, hideIntent(c));
        render(c, false);
    }

    static void hideSpending(Context c) {
        c.getSystemService(AlarmManager.class).cancel(hideIntent(c));
        prefs(c).edit().remove("spendingUntil").apply();
        render(c, false);
    }

    private static boolean spendingShown(Context c) {
        long left = prefs(c).getLong("spendingUntil", 0) - System.currentTimeMillis();
        return left > 0 && left <= SPENDING_SHOWN_MS; // more left than that: the clock was set back
    }

    private static PendingIntent hideIntent(Context c) {
        return PendingIntent.getBroadcast(c, 9, new Intent(c, TodayWidget.class).setAction(ACTION_HIDE_SPENDING),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void refresh(Context context) {
        final Context app = context.getApplicationContext();
        if (widgetIds(app).length == 0) return;
        final PendingResult result = goAsync();
        render(app, true);
        new Thread(() -> {
            try {
                call(app, "GET", "/api/widget/today");
                checkForUpdate(app);
            } catch (Exception e) {
                failed(app, e);
            } finally {
                render(app, false);
                scheduleNextWake(app);
                result.finish();
            }
        }).start();
    }

    /** Ticks a task off: shown as done at once, then sent; the server answers with the new list. */
    private void markDone(Context context, final long id) {
        final Context app = context.getApplicationContext();
        if (id < 0 || widgetIds(app).length == 0) return;
        final PendingResult result = goAsync();
        setPending(app, id, true);
        render(app, false);
        new Thread(() -> {
            try {
                call(app, "POST", "/api/widget/tasks/" + id + "/done");
            } catch (Exception e) {
                failed(app, e);
            } finally {
                setPending(app, id, false);
                render(app, false);
                scheduleNextWake(app);
                result.finish();
            }
        }).start();
    }

    /** Calls a widget endpoint that answers with the feed, and keeps that feed. */
    private static void call(Context c, String method, String path) throws IOException, JSONException {
        String lang = "sv".equals(c.getResources().getConfiguration().getLocales().get(0).getLanguage()) ? "sv" : "en";
        HttpURLConnection http = (HttpURLConnection) new URL(serverUrl(c) + path + "?lang=" + lang).openConnection();
        http.setRequestMethod(method);
        http.setConnectTimeout(TIMEOUT_MS);
        http.setReadTimeout(TIMEOUT_MS);
        http.setUseCaches(false);
        if ("POST".equals(method)) {
            http.setDoOutput(true);
            http.setFixedLengthStreamingMode(0);
        }
        try {
            int code = http.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = http.getInputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            String body = out.toString("UTF-8");
            new JSONObject(body); // keep only a feed that parses
            prefs(c).edit()
                .putString("json", body)
                .putLong("at", System.currentTimeMillis())
                .putBoolean("ok", true)
                .remove("error")
                .apply();
        } finally {
            http.disconnect();
        }
    }

    /** Asks which widget version the server offers; the widget shows an update line when it is newer. */
    private static void checkForUpdate(Context c) {
        try {
            HttpURLConnection http = (HttpURLConnection) new URL(serverUrl(c) + "/api/widget/app").openConnection();
            http.setConnectTimeout(TIMEOUT_MS);
            http.setReadTimeout(TIMEOUT_MS);
            http.setUseCaches(false);
            try {
                if (http.getResponseCode() != 200) return; // nothing published
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                try (InputStream in = http.getInputStream()) {
                    byte[] buf = new byte[1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                JSONObject v = new JSONObject(out.toString("UTF-8"));
                prefs(c).edit()
                    .putLong("latestCode", v.getLong("versionCode"))
                    .putString("latestName", v.optString("versionName"))
                    .apply();
            } finally {
                http.disconnect();
            }
        } catch (Exception e) {
            Log.w(TAG, "Update check failed", e); // the task list matters more; try again next refresh
        }
    }

    private static long ownVersion(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode();
        } catch (Exception e) {
            return Long.MAX_VALUE;
        }
    }

    private static String ownVersionName(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    private static void failed(Context c, Exception e) {
        String why = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
        Log.w(TAG, "Request failed", e);
        prefs(c).edit().putBoolean("ok", false).putString("error", why).apply();
    }

    /** Synchronized, so a refresh that began while spending was shown can't draw it again after it was hidden. */
    private static synchronized void render(Context c, boolean updating) {
        SharedPreferences p = prefs(c);
        RemoteViews views = new RemoteViews(c.getPackageName(), R.layout.widget_today);

        CharSequence summary = c.getString(R.string.loading);
        JSONObject budget = null;
        RemoteViews.RemoteCollectionItems list = null;
        int count = 0;
        String json = p.getString("json", null);
        if (json != null) {
            try {
                JSONObject feed = new JSONObject(json);
                summary = feed.getString("summary");
                budget = feed.optJSONObject("budget"); // none from an older server, or when no budget covers today
                JSONArray tasks = feed.getJSONArray("tasks");
                // A feed from before tomorrow was added, or one fetched yesterday whose "tomorrow"
                // is now today's list again (it is refetched just after midnight), shows no heading.
                JSONArray tomorrow = isToday(feed) ? feed.optJSONArray("tomorrow") : null;
                if (tomorrow == null) tomorrow = new JSONArray();
                count = tasks.length() + tomorrow.length();
                list = items(c, tasks, tomorrow, isToday(feed), pending(c));
            } catch (JSONException ignored) {
                // A stored feed that no longer parses is shown as "Loading…" until the next fetch.
            }
        }
        views.setTextViewText(R.id.summary, summary);
        showBudget(c, views, budget);
        if (list != null) views.setRemoteAdapter(R.id.list, list);
        views.setViewVisibility(R.id.list, count == 0 ? View.INVISIBLE : View.VISIBLE);
        // A tapped row fills in either its address or its "done" (see items); OpenActivity acts on it.
        views.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(c, 4,
            new Intent(c, OpenActivity.class), PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        long at = p.getLong("at", 0);
        String time = at == 0 ? "" : DateFormat.getTimeFormat(c).format(new Date(at));
        String status = updating ? c.getString(R.string.updating)
            : p.getBoolean("ok", false) ? c.getString(R.string.updated, time)
            : at == 0 ? c.getString(R.string.never)
            : c.getString(R.string.offline, time);
        status += " · v" + ownVersionName(c); // shows at a glance that an update arrived
        String error = p.getString("error", null);
        if (!updating && !p.getBoolean("ok", false) && error != null) status += "\n" + error;
        views.setTextViewText(R.id.status, status);

        boolean update = p.getLong("latestCode", 0) > ownVersion(c);
        views.setViewVisibility(R.id.update, update ? View.VISIBLE : View.GONE);
        if (update) {
            views.setTextViewText(R.id.update, c.getString(R.string.update_available, p.getString("latestName", "")));
            views.setOnClickPendingIntent(R.id.update, PendingIntent.getActivity(c, 6,
                new Intent(c, UpdateActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }

        views.setOnClickPendingIntent(android.R.id.background, open(c, "/tasks?list=today", 1));
        views.setOnClickPendingIntent(R.id.add, open(c, "/tasks?new=1", 2));
        views.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(c, 3,
            new Intent(c, TodayWidget.class).setAction(ACTION_REFRESH),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        AppWidgetManager.getInstance(c).updateAppWidget(new ComponentName(c, TodayWidget.class), views);
    }

    /**
     * The budget part: only "Show spending" until tapped, then spent of planned, a bar like the app's,
     * and where it is heading. A tap on its heading hides it again, one below opens the budget.
     */
    private static void showBudget(Context c, RemoteViews views, JSONObject b) {
        boolean show = b != null && height(c) >= BUDGET_MIN_HEIGHT;
        views.setViewVisibility(R.id.budget, show ? View.VISIBLE : View.GONE);
        if (!show) return;
        boolean open = spendingShown(c);
        views.setViewVisibility(R.id.budget_details, open ? View.VISIBLE : View.GONE);
        if (!open) {
            // Cleared, not just hidden, so no figure is left in what the home screen keeps.
            views.setTextViewText(R.id.budget_name, "▸ " + c.getString(R.string.spending_show));
            for (int id : new int[] { R.id.budget_spent, R.id.budget_forecast, R.id.budget_over }) views.setTextViewText(id, "");
            views.setImageViewResource(R.id.budget_bar, 0);
            views.setOnClickPendingIntent(R.id.budget_head, PendingIntent.getForegroundService(c, 10,
                new Intent(c, SpendingService.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            return;
        }
        String state = b.optString("state");
        int color = "over".equals(state) ? OVERDUE : "fast".equals(state) ? ALARM : ACCENT;
        views.setTextViewText(R.id.budget_name, "▾ " + b.optString("name") + " · " + b.optString("daysLeft"));
        views.setTextViewText(R.id.budget_spent, b.optString("spent"));
        views.setImageViewBitmap(R.id.budget_bar, bar(b.optInt("percent"), b.optInt("expectedPercent"), color));
        views.setTextViewText(R.id.budget_forecast, b.optString("forecast"));
        views.setViewVisibility(R.id.budget_over, b.isNull("over") ? View.GONE : View.VISIBLE);
        views.setTextViewText(R.id.budget_over, b.isNull("over") ? "" : b.optString("over"));
        views.setOnClickPendingIntent(R.id.budget_head, hideIntent(c));
        views.setOnClickPendingIntent(R.id.budget_details, open(c, "/budgets/" + Uri.encode(b.optString("id")), 8));
    }

    /** A bar of how much is spent, with a mark where it usually is by today. Drawn, as widgets can't lay one out. */
    private static Bitmap bar(int percent, int expected, int color) {
        final int w = 720, h = 24;
        Bitmap bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(0x33FFFFFF);
        canvas.drawRoundRect(0, 5, w, h - 5, 6, 6, paint);
        paint.setColor(color);
        canvas.drawRoundRect(0, 5, w * Math.min(100, Math.max(0, percent)) / 100f, h - 5, 6, 6, paint);
        float x = Math.min(w - 5, w * Math.min(100, Math.max(0, expected)) / 100f);
        paint.setColor(0xFFFFFFFF);
        canvas.drawRect(x, 0, x + 5, h, paint);
        return bitmap;
    }

    /** The widget's height in dp when held upright; the lowest when there are several. */
    private static int height(Context c) {
        int res = Integer.MAX_VALUE;
        for (int id : widgetIds(c)) {
            int h = AppWidgetManager.getInstance(c).getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
            if (h > 0) res = Math.min(res, h);
        }
        return res;
    }

    /**
     * One scrollable row per task: a checkbox, then the title (red when overdue) and the alarm time
     * (amber; today's turn grey once they have passed). A task being ticked off shows checked and
     * struck through. Tomorrow's tasks follow under a "Tomorrow" heading.
     */
    private static RemoteViews.RemoteCollectionItems items(Context c, JSONArray tasks, JSONArray tomorrow,
        boolean today, Set<String> pending) throws JSONException {
        RemoteViews.RemoteCollectionItems.Builder list = new RemoteViews.RemoteCollectionItems.Builder()
            .setHasStableIds(true)
            .setViewTypeCount(2);
        addTasks(c, list, tasks, today, pending);
        if (tomorrow.length() > 0) {
            RemoteViews header = new RemoteViews(c.getPackageName(), R.layout.widget_header);
            header.setTextViewText(R.id.header, c.getString(R.string.tomorrow));
            list.addItem(HEADER_ID, header);
            addTasks(c, list, tomorrow, false, pending);
        }
        return list.build();
    }

    /** Adds task rows; alarms only turn grey as passed when the rows are today's ("today"). */
    private static void addTasks(Context c, RemoteViews.RemoteCollectionItems.Builder list, JSONArray tasks,
        boolean today, Set<String> pending) throws JSONException {
        LocalTime now = LocalTime.now();
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.getJSONObject(i);
            long id = t.getLong("id");
            boolean ticking = pending.contains(Long.toString(id));

            SpannableStringBuilder s = new SpannableStringBuilder(t.getString("title"));
            if (ticking) {
                s.setSpan(new StrikethroughSpan(), 0, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                color(s, 0, MUTED);
            } else if (t.optBoolean("overdue")) {
                color(s, 0, OVERDUE);
            }
            if (!t.isNull("alarm")) {
                String alarm = t.getString("alarm");
                s.append("  ");
                int from = s.length();
                s.append("⏰ ").append(alarm);
                color(s, from, ticking || (today && !now.isBefore(parseTime(alarm))) ? MUTED : ALARM);
            }

            RemoteViews row = new RemoteViews(c.getPackageName(), R.layout.widget_item);
            row.setTextViewText(R.id.item, s);
            row.setImageViewResource(R.id.check, ticking ? R.drawable.ic_checked : R.drawable.ic_unchecked);
            row.setOnClickFillInIntent(R.id.item, new Intent().setData(Uri.parse(serverUrl(c) + "/tasks?task=" + id)));
            row.setOnClickFillInIntent(R.id.check, new Intent().putExtra(EXTRA_TASK, id));
            list.addItem(id, row);
        }
    }

    /**
     * Wakes the widget for the next moment its list changes without anyone touching it: just after
     * midnight (a new day) or when one of today's alarms is due. Inexact, so it costs no battery.
     */
    private static void scheduleNextWake(Context c) {
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime next = LocalDate.now().plusDays(1).atTime(0, 1);
        String json = prefs(c).getString("json", null);
        if (json != null) {
            try {
                JSONObject feed = new JSONObject(json);
                JSONArray tasks = feed.getJSONArray("tasks");
                if (isToday(feed)) {
                    for (int i = 0; i < tasks.length(); i++) {
                        JSONObject t = tasks.getJSONObject(i);
                        if (t.isNull("alarm")) continue;
                        LocalDateTime ring = LocalDate.now().atTime(parseTime(t.getString("alarm")));
                        if (ring.isAfter(now) && ring.isBefore(next)) next = ring;
                    }
                }
            } catch (Exception ignored) {
                // No usable feed: the midnight wake still comes.
            }
        }
        long when = next.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        c.getSystemService(AlarmManager.class).setWindow(AlarmManager.RTC, when, WAKE_WINDOW_MS, wakeIntent(c));
    }

    private static PendingIntent wakeIntent(Context c) {
        return PendingIntent.getBroadcast(c, 5, new Intent(c, TodayWidget.class).setAction(ACTION_REFRESH),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static boolean isToday(JSONObject feed) {
        return LocalDate.now().toString().equals(feed.optString("date"));
    }

    private static LocalTime parseTime(String hhmm) {
        return LocalTime.parse(hhmm);
    }

    private static synchronized Set<String> pending(Context c) {
        return new HashSet<>(prefs(c).getStringSet("pending", new HashSet<>()));
    }

    private static synchronized void setPending(Context c, long id, boolean on) {
        Set<String> ids = pending(c);
        if (on) ids.add(Long.toString(id)); else ids.remove(Long.toString(id));
        prefs(c).edit().putStringSet("pending", ids).apply();
    }

    private static void color(SpannableStringBuilder s, int start, int argb) {
        s.setSpan(new ForegroundColorSpan(argb), start, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }

    /** Opens a TASK-O-TRON page; Android hands it to the installed web app when there is one. */
    private static PendingIntent open(Context c, String path, int requestCode) {
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(serverUrl(c) + path))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, requestCode, view,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static String serverUrl(Context c) {
        return c.getString(R.string.server_url);
    }

    private static int[] widgetIds(Context c) {
        return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, TodayWidget.class));
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
