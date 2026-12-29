package app.taskotron.widget;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * Runs only while the widget shows the spending figures, and hides them when the screen goes off or
 * the time is up. A service because Android tells only a running app that the screen went off, and
 * may otherwise stop or freeze the widget's process seconds after the tap.
 */
public class SpendingService extends Service {
    private static final String CHANNEL = "spending";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeUp = this::stopSelf;
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            TodayWidget.hideSpending(SpendingService.this); // at once, before the service winds down
            stopSelf();
        }
    };

    @Override
    public void onCreate() {
        registerReceiver(screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, getString(R.string.spending_shown), NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_checked)
            .setContentTitle(getString(R.string.spending_shown))
            .build());
        TodayWidget.showSpending(this);
        handler.removeCallbacks(timeUp);
        handler.postDelayed(timeUp, TodayWidget.SPENDING_SHOWN_MS);
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId) {
        stopSelf(); // Android's own limit for a short service (about three minutes)
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(timeUp);
        unregisterReceiver(screenOff);
        TodayWidget.hideSpending(this); // however it ended, nothing stays on show
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
