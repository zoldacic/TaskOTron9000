package app.taskotron.widget;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/**
 * Acts on a tap in the widget's task list. List rows can only add to one shared click intent, and
 * Android requires that intent to name a component of this app, so both kinds of tap come here:
 * a row's checkbox passes its task id (ticked off by {@link TodayWidget}), a row's text passes the
 * task's address, which is handed on to the browser or the installed web app. Shows no window.
 */
public class OpenActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent tap = getIntent();
        Uri page = tap.getData();
        if (tap.hasExtra(TodayWidget.EXTRA_TASK)) {
            sendBroadcast(new Intent(this, TodayWidget.class)
                .setAction(TodayWidget.ACTION_DONE)
                .putExtra(TodayWidget.EXTRA_TASK, tap.getLongExtra(TodayWidget.EXTRA_TASK, -1)));
        } else if (page != null) {
            startActivity(new Intent(Intent.ACTION_VIEW, page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        finish();
    }
}
