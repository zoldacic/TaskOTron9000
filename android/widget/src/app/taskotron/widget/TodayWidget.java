package app.taskotron.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.format.DateFormat;
import android.text.style.ForegroundColorSpan;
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
import java.util.Date;

/**
 * Home-screen widget with TASK-O-TRON's Today list, read from the server's /api/widget/today feed.
 * Android refreshes it every 30 minutes; the refresh button does it at once. The last good feed is
 * kept, so the widget still shows something while the server (or Tailscale) is unreachable.
 */
public class TodayWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "app.taskotron.widget.REFRESH";

    private static final String PREFS = "feed";
    private static final int OVERDUE = 0xFFFF99A4;
    private static final int ALARM = 0xFFFFC857;
    private static final int TIMEOUT_MS = 10_000;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_REFRESH.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            refresh(context);
        } else {
            super.onReceive(context, intent);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    private void refresh(Context context) {
        final Context app = context.getApplicationContext();
        if (widgetIds(app).length == 0) return;
        final PendingResult pending = goAsync();
        render(app, true);
        new Thread(() -> {
            try {
                fetch(app);
            } catch (Exception e) {
                String why = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
                Log.w("TaskOTronWidget", "Fetch failed", e);
                prefs(app).edit().putBoolean("ok", false).putString("error", why).apply();
            } finally {
                render(app, false);
                pending.finish();
            }
        }).start();
    }

    private static void fetch(Context c) throws IOException, JSONException {
        String lang = "sv".equals(c.getResources().getConfiguration().getLocales().get(0).getLanguage()) ? "sv" : "en";
        HttpURLConnection http = (HttpURLConnection) new URL(serverUrl(c) + "/api/widget/today?lang=" + lang).openConnection();
        http.setConnectTimeout(TIMEOUT_MS);
        http.setReadTimeout(TIMEOUT_MS);
        http.setUseCaches(false);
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

    private static void render(Context c, boolean updating) {
        SharedPreferences p = prefs(c);
        RemoteViews views = new RemoteViews(c.getPackageName(), R.layout.widget_today);

        CharSequence summary = c.getString(R.string.loading);
        RemoteViews.RemoteCollectionItems list = null;
        int count = 0;
        String json = p.getString("json", null);
        if (json != null) {
            try {
                JSONObject feed = new JSONObject(json);
                summary = feed.getString("summary");
                JSONArray tasks = feed.getJSONArray("tasks");
                count = tasks.length();
                list = items(c, tasks);
            } catch (JSONException ignored) {
                // A stored feed that no longer parses is shown as "Loading…" until the next fetch.
            }
        }
        views.setTextViewText(R.id.summary, summary);
        if (list != null) views.setRemoteAdapter(R.id.list, list);
        views.setViewVisibility(R.id.list, count == 0 ? View.INVISIBLE : View.VISIBLE);
        // A tapped task fills in its own address (see items) and OpenActivity opens it.
        views.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(c, 4,
            new Intent(c, OpenActivity.class), PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        long at = p.getLong("at", 0);
        String time = at == 0 ? "" : DateFormat.getTimeFormat(c).format(new Date(at));
        String status = updating ? c.getString(R.string.updating)
            : p.getBoolean("ok", false) ? c.getString(R.string.updated, time)
            : at == 0 ? c.getString(R.string.never)
            : c.getString(R.string.offline, time);
        String error = p.getString("error", null);
        if (!updating && !p.getBoolean("ok", false) && error != null) status += "\n" + error;
        views.setTextViewText(R.id.status, status);

        views.setOnClickPendingIntent(android.R.id.background, open(c, "/tasks?list=today", 1));
        views.setOnClickPendingIntent(R.id.add, open(c, "/tasks?new=1", 2));
        Intent refresh = new Intent(c, TodayWidget.class).setAction(ACTION_REFRESH);
        views.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(
            c, 3, refresh, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        AppWidgetManager.getInstance(c).updateAppWidget(new ComponentName(c, TodayWidget.class), views);
    }

    /** One scrollable row per task: overdue tasks in red, today's alarm time in amber. */
    private static RemoteViews.RemoteCollectionItems items(Context c, JSONArray tasks) throws JSONException {
        RemoteViews.RemoteCollectionItems.Builder list = new RemoteViews.RemoteCollectionItems.Builder()
            .setHasStableIds(true)
            .setViewTypeCount(1);
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.getJSONObject(i);
            SpannableStringBuilder s = new SpannableStringBuilder("• ").append(t.getString("title"));
            if (t.optBoolean("overdue")) color(s, 0, OVERDUE);
            if (!t.isNull("alarm")) {
                s.append("  ");
                int alarm = s.length();
                s.append("⏰ ").append(t.getString("alarm"));
                color(s, alarm, ALARM);
            }
            RemoteViews row = new RemoteViews(c.getPackageName(), R.layout.widget_item);
            row.setTextViewText(R.id.item, s);
            long id = t.getLong("id");
            row.setOnClickFillInIntent(R.id.item, new Intent().setData(Uri.parse(serverUrl(c) + "/tasks?task=" + id)));
            list.addItem(id, row);
        }
        return list.build();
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
