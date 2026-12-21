package uk.workmate.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.text.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The "On shift" notification and the notes its buttons leave.
 *
 * The buttons work while WorkMate is closed. They don't change the saved shifts: they add a note
 * ("drop at 21:14 on shift X") to a small queue kept here, and the app applies the notes with its
 * own code the next time it opens (js/actions.js), so the pay maths stays in one place.
 * Same idea as the web version's sw.js, but the notes live in Android's storage instead of IndexedDB.
 */
final class ShiftNotice {

    static final String CHANNEL = "shift";
    static final int LIVE_ID = 1;
    static final int DONE_ID = 2;
    static final String ACTION_DROP = "uk.workmate.app.DROP";
    static final String ACTION_FINISH = "uk.workmate.app.FINISH";
    static final String EXTRA_WRAP = "wrap";

    private static final String PREFS = "workmate_notice";
    private static final String KEY_LIVE = "live"; // what the notification shows, as JSON
    private static final String KEY_QUEUE = "queue"; // notes not yet applied by the app, as a JSON array
    private static final String KEY_DONE = "done"; // shift id shown on "Finished · tap to add mileage"

    private ShiftNotice() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    // ---------- queue ----------

    static synchronized JSONArray queue(Context c) {
        try {
            return new JSONArray(prefs(c).getString(KEY_QUEUE, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** Returns all notes and removes them in the same step, so none is applied twice. */
    static synchronized JSONArray takeQueue(Context c) {
        JSONArray q = queue(c);
        prefs(c).edit().remove(KEY_QUEUE).commit();
        return q;
    }

    private static synchronized void addNote(Context c, String type, String shiftId, String at) throws JSONException {
        JSONArray q = queue(c);
        JSONObject n = new JSONObject();
        n.put("type", type);
        n.put("at", at);
        n.put("shiftId", shiftId);
        n.put("id", UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        q.put(n);
        prefs(c).edit().putString(KEY_QUEUE, q.toString()).commit();
    }

    private static int queuedDrops(Context c, String shiftId) {
        JSONArray q = queue(c);
        int n = 0;
        for (int i = 0; i < q.length(); i++) {
            JSONObject a = q.optJSONObject(i);
            if (a != null && "drop".equals(a.optString("type")) && shiftId.equals(a.optString("shiftId"))) n++;
        }
        return n;
    }

    private static boolean queuedFinish(Context c, String shiftId) {
        JSONArray q = queue(c);
        for (int i = 0; i < q.length(); i++) {
            JSONObject a = q.optJSONObject(i);
            if (a != null && "finish".equals(a.optString("type")) && shiftId.equals(a.optString("shiftId"))) return true;
        }
        return false;
    }

    // ---------- drawing ----------

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "On shift", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shows while you're on shift, with +1 Delivery and Finish buttons");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private static PendingIntent openApp(Context c, String wrapShiftId, int code) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (wrapShiftId != null) i.putExtra(EXTRA_WRAP, wrapShiftId);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent button(Context c, String action, String shiftId, int code) {
        Intent i = new Intent(c, ShiftActionReceiver.class);
        i.setAction(action);
        i.putExtra("shiftId", shiftId);
        return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean allowed(Context c) {
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    /**
     * Shows or updates the notification for the live shift, or removes it when live is null.
     * Removes "Finished · tap to add mileage" once that shift is no longer waiting for its wrap-up.
     */
    static void update(Context c, JSONObject live, JSONArray wrapPending) {
        SharedPreferences p = prefs(c);
        String done = p.getString(KEY_DONE, null);
        boolean doneStillWaiting = false;
        if (done != null && wrapPending != null) {
            for (int i = 0; i < wrapPending.length(); i++) if (done.equals(wrapPending.optString(i))) doneStillWaiting = true;
        }
        if (done != null && !doneStillWaiting && !queuedFinish(c, done)) {
            NotificationManagerCompat.from(c).cancel(DONE_ID);
            p.edit().remove(KEY_DONE).commit();
        }
        if (live == null) {
            p.edit().remove(KEY_LIVE).commit();
            NotificationManagerCompat.from(c).cancel(LIVE_ID);
            return;
        }
        p.edit().putString(KEY_LIVE, live.toString()).commit();
        drawLive(c);
    }

    /** Draws the live-shift notification from what was saved by update(), plus any drops still queued. */
    static void drawLive(Context c) {
        JSONObject live;
        try {
            String raw = prefs(c).getString(KEY_LIVE, null);
            if (raw == null) return;
            live = new JSONObject(raw);
        } catch (JSONException e) {
            return;
        }
        if (!allowed(c)) return;
        ensureChannel(c);
        String shiftId = live.optString("shiftId");
        boolean delivery = live.optBoolean("delivery");
        int drops = live.optInt("drops") + queuedDrops(c, shiftId);
        long started = live.optLong("startedAt", System.currentTimeMillis());
        String job = live.optString("job", "");

        // Amounts are left off on purpose: notifications show on the Lock Screen.
        String text = (delivery ? drops + (drops == 1 ? " drop" : " drops") + " · " : "") + "since " + time(c, started);
        String title = "On shift" + (job.isEmpty() ? "" : " · " + job);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_workmate)
            .setContentTitle(title)
            .setContentText(text)
            .setWhen(started)
            .setShowWhen(true)
            .setUsesChronometer(true) // a running shift timer
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openApp(c, null, 10));
        if (delivery) {
            b.addAction(0, "+1 Delivery", button(c, ACTION_DROP, shiftId, 11));
            // Folded up, Android hides the buttons, so the folded view has its own +1 button.
            RemoteViews small = new RemoteViews(c.getPackageName(), R.layout.notice_collapsed);
            small.setTextViewText(R.id.notice_title, title);
            small.setTextViewText(R.id.notice_text, text);
            small.setOnClickPendingIntent(R.id.notice_drop, button(c, ACTION_DROP, shiftId, 13));
            RemoteViews big = new RemoteViews(c.getPackageName(), R.layout.notice_expanded);
            big.setTextViewText(R.id.notice_title, title);
            big.setTextViewText(R.id.notice_text, text);
            b.setStyle(new NotificationCompat.DecoratedCustomViewStyle()).setCustomContentView(small).setCustomBigContentView(big);
        }
        b.addAction(0, delivery ? "Finish" : "Finish shift", button(c, ACTION_FINISH, shiftId, 12));
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        try {
            NotificationManagerCompat.from(c).notify(LIVE_ID, b.build());
        } catch (SecurityException e) {
            // Notifications were turned off in the phone's settings.
        }
    }

    private static String time(Context c, long ms) {
        DateFormat f = android.text.format.DateFormat.getTimeFormat(c);
        return f.format(new Date(ms));
    }

    // ---------- buttons ----------

    /** A notification button was pressed. Returns true if a note was added. */
    static boolean handle(Context c, String action, String shiftId) {
        JSONObject live;
        try {
            String raw = prefs(c).getString(KEY_LIVE, null);
            live = raw == null ? null : new JSONObject(raw);
        } catch (JSONException e) {
            live = null;
        }
        // An old notification for a shift that has already finished: just tidy it away.
        if (live == null || shiftId == null || !shiftId.equals(live.optString("shiftId")) || queuedFinish(c, shiftId)) {
            if (live == null) NotificationManagerCompat.from(c).cancel(LIVE_ID);
            return false;
        }
        String at = isoNow();
        try {
            addNote(c, ACTION_DROP.equals(action) ? "drop" : "finish", shiftId, at);
        } catch (JSONException e) {
            return false;
        }
        if (ACTION_DROP.equals(action)) {
            drawLive(c);
            return true;
        }
        // Finished: swap the shift notification for one that opens the wrap-up.
        prefs(c).edit().remove(KEY_LIVE).putString(KEY_DONE, shiftId).commit();
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        nm.cancel(LIVE_ID);
        if (!allowed(c)) return true;
        boolean delivery = live.optBoolean("delivery");
        Notification n = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_workmate)
            .setContentTitle("Finished " + time(c, System.currentTimeMillis()))
            .setContentText(delivery ? "Tap to add mileage and tips" : "Tap to check your shift")
            .setAutoCancel(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openApp(c, shiftId, 20))
            .build();
        try {
            nm.notify(DONE_ID, n);
        } catch (SecurityException e) {
            // Notifications were turned off.
        }
        return true;
    }
}
