package uk.workmate.app;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** The bits of Android the web app uses: the shift notification, its notes, and sharing files. */
@CapacitorPlugin(name = "WorkMate", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class WorkMatePlugin extends Plugin {

    private static WeakReference<WorkMatePlugin> current = new WeakReference<>(null);
    private String pendingWrap;

    @Override
    public void load() {
        current = new WeakReference<>(this);
        pendingWrap = getActivity().getIntent().getStringExtra(ShiftNotice.EXTRA_WRAP);
        getActivity().getIntent().removeExtra(ShiftNotice.EXTRA_WRAP);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String wrap = intent.getStringExtra(ShiftNotice.EXTRA_WRAP);
        if (wrap == null) return;
        intent.removeExtra(ShiftNotice.EXTRA_WRAP);
        JSObject d = new JSObject();
        d.put("shiftId", wrap);
        notifyListeners("openWrap", d);
    }

    /** Called by the notification buttons, so an open app applies the note straight away. */
    static void queued() {
        WorkMatePlugin p = current.get();
        if (p != null) p.notifyListeners("queued", new JSObject());
    }

    // ---------- notification ----------

    private boolean allowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    @PluginMethod
    public void noticeState(PluginCall call) {
        JSObject r = new JSObject();
        boolean askable = Build.VERSION.SDK_INT >= 33 && !allowed() && getPermissionState("notifications") != com.getcapacitor.PermissionState.DENIED;
        r.put("granted", allowed());
        r.put("askable", askable);
        call.resolve(r);
    }

    @PluginMethod
    public void askNotice(PluginCall call) {
        if (allowed() || Build.VERSION.SDK_INT < 33) {
            JSObject r = new JSObject();
            r.put("granted", allowed());
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("notifications", call, "askNoticeDone");
    }

    @PermissionCallback
    private void askNoticeDone(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", allowed());
        call.resolve(r);
    }

    /** { live: { shiftId, job, delivery, drops, startedAt } | null, wrapPending: [shiftId, ...] } */
    @PluginMethod
    public void updateNotice(PluginCall call) {
        JSONObject live = call.getObject("live", null);
        JSArray wrap = call.getArray("wrapPending", new JSArray());
        ShiftNotice.update(getContext(), live, wrap);
        call.resolve();
    }

    /** Takes the notes left by the notification buttons, and removes them. */
    @PluginMethod
    public void takeQueued(PluginCall call) {
        JSONArray q = ShiftNotice.takeQueue(getContext());
        JSObject r = new JSObject();
        r.put("notes", q);
        call.resolve(r);
    }

    /** The shift to wrap up when the app was opened from "Finished · tap to add mileage". */
    @PluginMethod
    public void takeLaunchWrap(PluginCall call) {
        JSObject r = new JSObject();
        r.put("shiftId", pendingWrap);
        pendingWrap = null;
        call.resolve(r);
    }

    // ---------- files ----------

    /** Opens Android's share menu with a file, e.g. a backup to save to Drive, Files or WhatsApp. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = call.getString("name", "workmate.txt").replaceAll("[^A-Za-z0-9._-]", "_");
        String text = call.getString("text", "");
        String mime = call.getString("mime", "text/plain");
        try {
            File dir = new File(getContext().getCacheDir(), "share");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File file = new File(dir, name);
            try (OutputStreamWriter w = new OutputStreamWriter(new FileOutputStream(file), StandardCharsets.UTF_8)) {
                w.write(text);
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_TITLE, name);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, call.getString("title", "Save or send"));
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't share the file: " + e.getMessage());
        }
    }
}
