package com.healthquest.tracker;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationManagerCompat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The button on an experiment's last call. It writes what was tapped, with the time of the tap, to the same
 * inbox file the widgets use, and the app writes it to the logs at its next open. The app need not be running.
 */
public class ExperimentActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String type = intent.getStringExtra(NudgeAlarmReceiver.EXTRA_ACTION_TYPE);
        if (type == null) return;
        long now = System.currentTimeMillis();
        String date = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(now));
        try {
            JSONObject item = WidgetStore.item(type, now, date);
            int minutes = intent.getIntExtra(NudgeAlarmReceiver.EXTRA_ACTION_MINUTES, 0);
            if (minutes > 0) item.put("minutes", minutes);
            WidgetStore.addToInbox(context, item);
        } catch (JSONException e) {
            return;
        }
        // The tap is done: the notification goes
        NotificationManagerCompat.from(context).cancel(intent.getIntExtra(NudgeAlarmReceiver.EXTRA_ID, 0));
    }
}
