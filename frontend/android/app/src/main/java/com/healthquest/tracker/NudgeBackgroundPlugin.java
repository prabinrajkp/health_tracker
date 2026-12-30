package com.healthquest.tracker;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The bridge between the notification planner and the background worker. */
@CapacitorPlugin(name = "NudgeBackground")
public class NudgeBackgroundPlugin extends Plugin {
    private static final String WORK_NAME = "hq_nudge_writer";
    private static final long EVERY_HOURS = 6;

    // The app has just booked everything afresh, so any reworded alarm is out of date
    @PluginMethod
    public void sync(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = NudgeWorker.prefs(context);
        cancelOwnAlarms(context, prefs);

        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        WorkManager work = WorkManager.getInstance(context);
        if (enabled) {
            prefs.edit().putString(NudgeWorker.KEY_BUNDLE, call.getString("bundle", "")).apply();
            Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(NudgeWorker.class, EVERY_HOURS, TimeUnit.HOURS)
                .setConstraints(constraints).build();
            work.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request);
        } else {
            // Turning it off removes the stored copy of the key along with the work
            prefs.edit().remove(NudgeWorker.KEY_BUNDLE).apply();
            work.cancelUniqueWork(WORK_NAME);
        }
        call.resolve();
    }

    private void cancelOwnAlarms(Context context, SharedPreferences prefs) {
        try {
            JSONArray ids = new JSONArray(prefs.getString(NudgeWorker.KEY_ALARMS, "[]"));
            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            for (int i = 0; i < ids.length(); i++) {
                PendingIntent pending = PendingIntent.getBroadcast(context, ids.getInt(i), new Intent(context, NudgeAlarmReceiver.class),
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pending != null) alarms.cancel(pending);
            }
        } catch (JSONException e) {
            // A damaged list only means an old alarm might still fire once
        }
        prefs.edit().remove(NudgeWorker.KEY_ALARMS).apply();
    }

    // ── Notifications with a button (an experiment's last call) ──────────────
    // Booked here instead of with the notification plugin, so the button can write to the inbox with the app closed.
    private static final String KEY_ACTION_ALARMS = "action_alarms";

    private void cancelActionAlarms(Context context, SharedPreferences prefs) {
        try {
            JSONArray ids = new JSONArray(prefs.getString(KEY_ACTION_ALARMS, "[]"));
            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            for (int i = 0; i < ids.length(); i++) {
                PendingIntent pending = PendingIntent.getBroadcast(context, ids.getInt(i), new Intent(context, NudgeAlarmReceiver.class),
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pending != null) alarms.cancel(pending);
            }
        } catch (JSONException e) {
            // A damaged list only means an old alarm might still fire once
        }
        prefs.edit().remove(KEY_ACTION_ALARMS).apply();
    }

    @PluginMethod
    public void cancelActions(PluginCall call) {
        Context context = getContext();
        cancelActionAlarms(context, NudgeWorker.prefs(context));
        call.resolve();
    }

    // An inexact alarm can fire up to an hour late, which is after a last call's cutoff. Use an exact one when
    // Android allows it (always before Android 12; after that, when the app holds the exact-alarm permission).
    private static void setLastCall(AlarmManager alarms, long at, PendingIntent pending) {
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();
        if (exact) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
                return;
            } catch (SecurityException e) {
                // The permission was withdrawn: fall back to the inexact one
            }
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
    }

    @PluginMethod
    public void scheduleActions(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = NudgeWorker.prefs(context);
        cancelActionAlarms(context, prefs);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        JSONArray booked = new JSONArray();
        try {
            JSONArray items = call.getArray("items");
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject o = items.getJSONObject(i);
                int id = o.getInt("id");
                Intent intent = new Intent(context, NudgeAlarmReceiver.class)
                    .putExtra(NudgeAlarmReceiver.EXTRA_ID, id)
                    .putExtra(NudgeAlarmReceiver.EXTRA_TITLE, o.optString("title"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_BODY, o.optString("body"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_CHANNEL, o.optString("channel"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_ROUTE, o.optString("route"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_KEY, o.optString("key"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_ACTION_TYPE, o.optString("actionType"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_ACTION_TITLE, o.optString("actionTitle"))
                    .putExtra(NudgeAlarmReceiver.EXTRA_ACTION_MINUTES, o.optInt("minutes", 0))
                    .putExtra(NudgeAlarmReceiver.EXTRA_NOT_AFTER, o.optLong("notAfter", 0L));
                PendingIntent pending = PendingIntent.getBroadcast(context, id, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                setLastCall(alarms, o.getLong("at"), pending);
                booked.put(id);
            }
        } catch (JSONException e) {
            call.reject("Bad action list");
            return;
        }
        prefs.edit().putString(KEY_ACTION_ALARMS, booked.toString()).apply();
        call.resolve();
    }

    @PluginMethod
    public void consumeCopies(PluginCall call) {
        SharedPreferences prefs = NudgeWorker.prefs(getContext());
        JSObject result = new JSObject();
        result.put("copies", prefs.getString(NudgeWorker.KEY_COPIES, "[]"));
        prefs.edit().remove(NudgeWorker.KEY_COPIES).apply();
        call.resolve(result);
    }

    // What the background writer spent, for the app's usage log, then cleared
    @PluginMethod
    public void consumeUsage(PluginCall call) {
        SharedPreferences prefs = NudgeWorker.prefs(getContext());
        JSObject result = new JSObject();
        result.put("usage", prefs.getString(NudgeWorker.KEY_USAGE, "[]"));
        prefs.edit().remove(NudgeWorker.KEY_USAGE).apply();
        call.resolve(result);
    }

    @PluginMethod
    public void consumeTap(PluginCall call) {
        SharedPreferences prefs = NudgeWorker.prefs(getContext());
        JSObject result = new JSObject();
        result.put("route", prefs.getString(NudgeWorker.KEY_TAP_ROUTE, ""));
        result.put("key", prefs.getString(NudgeWorker.KEY_TAP_KEY, ""));
        prefs.edit().remove(NudgeWorker.KEY_TAP_ROUTE).remove(NudgeWorker.KEY_TAP_KEY).apply();
        call.resolve(result);
    }
}
