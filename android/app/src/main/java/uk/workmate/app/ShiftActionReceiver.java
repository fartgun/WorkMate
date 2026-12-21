package uk.workmate.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

/** Runs when +1 Delivery or Finish is pressed on the notification, without opening the app. */
public class ShiftActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!ShiftNotice.ACTION_DROP.equals(action) && !ShiftNotice.ACTION_FINISH.equals(action)) return;
        if (!ShiftNotice.handle(context, action, intent.getStringExtra("shiftId"))) return;
        buzz(context, ShiftNotice.ACTION_DROP.equals(action) ? 30 : 60);
        // If the app is open, it applies the note straight away.
        WorkMatePlugin.queued();
    }

    private static void buzz(Context c, long ms) {
        try {
            Vibrator v = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        } catch (Exception ignored) {
            // Vibration is a nice-to-have.
        }
    }
}
