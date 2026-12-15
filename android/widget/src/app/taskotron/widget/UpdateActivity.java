package app.taskotron.widget;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.widget.TextView;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Updates the widget app from the PC: downloads the APK the server offers (/api/widget/app.apk)
 * into an install session and hands it to Android, which asks the user to confirm. The first time,
 * Android must be told this app may install apps; the activity sends the user there and carries on
 * when they come back. Android then replaces the app and the widget refreshes itself.
 */
public class UpdateActivity extends Activity {
    private static final String ACTION_STATUS = "app.taskotron.widget.INSTALL_STATUS";
    private static final String TAG = "TaskOTronWidget";
    private static final int TIMEOUT_MS = 30_000;

    private TextView message;
    private boolean started;
    private boolean askedPermission;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_update);
        setTitle(R.string.update_title);
        message = findViewById(R.id.message);
        if (ACTION_STATUS.equals(getIntent().getAction())) {
            started = true; // a status for an install already under way
            onStatus(getIntent());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (started) return;
        if (!getPackageManager().canRequestPackageInstalls()) {
            message.setText(R.string.update_allow);
            if (!askedPermission) {
                askedPermission = true;
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())));
            }
            return;
        }
        started = true;
        message.setText(R.string.update_downloading);
        new Thread(this::install).start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (ACTION_STATUS.equals(intent.getAction())) onStatus(intent);
    }

    private void install() {
        PackageInstaller installer = getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(getPackageName());
        int id = -1;
        try {
            id = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(id)) {
                HttpURLConnection http = (HttpURLConnection) new URL(
                    getString(R.string.server_url) + "/api/widget/app.apk").openConnection();
                http.setConnectTimeout(TIMEOUT_MS);
                http.setReadTimeout(TIMEOUT_MS);
                http.setUseCaches(false);
                try {
                    int code = http.getResponseCode();
                    if (code != 200) throw new IOException("HTTP " + code);
                    try (InputStream in = http.getInputStream();
                         OutputStream out = session.openWrite("taskotron-widget.apk", 0, http.getContentLengthLong())) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        session.fsync(out);
                    }
                } finally {
                    http.disconnect();
                }
                PendingIntent status = PendingIntent.getActivity(this, 7,
                    new Intent(this, UpdateActivity.class).setAction(ACTION_STATUS),
                    PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                session.commit(status.getIntentSender());
            }
            runOnUiThread(() -> message.setText(R.string.update_installing));
        } catch (Exception e) {
            Log.w(TAG, "Update failed", e);
            if (id >= 0) installer.abandonSession(id);
            String why = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
            runOnUiThread(() -> message.setText(getString(R.string.update_failed, why)));
        }
    }

    private void onStatus(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
            if (confirm != null) startActivity(confirm);
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            finish();
        } else {
            String why = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            message.setText(getString(R.string.update_failed, why == null ? "#" + status : why));
        }
    }
}
