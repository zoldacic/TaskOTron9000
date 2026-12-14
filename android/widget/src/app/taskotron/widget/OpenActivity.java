package app.taskotron.widget;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/**
 * Opens the TASK-O-TRON page for a task tapped in the widget's list. List rows can only add to one
 * shared click intent, and Android requires that intent to name a component of this app, so the
 * row's address comes here and is passed on to the browser or the installed web app.
 */
public class OpenActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri page = getIntent().getData();
        if (page != null) startActivity(new Intent(Intent.ACTION_VIEW, page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}
