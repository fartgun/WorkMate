package uk.workmate.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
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
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONObject;

/** The bits of Android the web app uses: the shift notification, its notes, Google Drive permission, and sharing files. */
@CapacitorPlugin(name = "WorkMate", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class WorkMatePlugin extends Plugin {

    private static WeakReference<WorkMatePlugin> current = new WeakReference<>(null);
    private String pendingWrap;

    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private ActivityResultLauncher<IntentSenderRequest> askGoogle;
    private PluginCall askingGoogle; // waiting for the person to answer Google's screen

    @Override
    public void load() {
        current = new WeakReference<>(this);
        askGoogle = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::googleAnswered);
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

    // ---------- updates ----------

    /** This app's version, to compare with the newest one published. */
    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject r = new JSObject();
        try {
            android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
            r.put("versionName", pi.versionName);
        } catch (Exception e) {
            r.put("versionCode", 0);
        }
        call.resolve(r);
    }

    /**
     * Downloads a new version and opens Android's installer for it. The first time, Android asks
     * the person to allow WorkMate to install apps; then they tap Update again.
     */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://raw.githubusercontent.com/fartgun/WorkMate/")) {
            call.reject("Not a WorkMate download");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(allow);
            call.reject("Allow WorkMate to install updates, then tap Update again.", "needs-permission");
            return;
        }
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "update");
                dir.mkdirs();
                File apk = new File(dir, "WorkMate.apk");
                java.net.HttpURLConnection con = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                con.setConnectTimeout(15000);
                con.setReadTimeout(30000);
                if (con.getResponseCode() != 200) throw new Exception("download failed (" + con.getResponseCode() + ")");
                try (java.io.InputStream in = con.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(install);
                call.resolve();
            } catch (Exception e) {
                call.reject("Couldn't download the update. Check your signal and try again.");
            }
        }).start();
    }

    // ---------- Google Drive ----------
    // Only fetches a short-lived pass from Google; js/drive.js does the backing up. The pass is
    // handed straight to the web code and never saved or logged ("loggingBehavior" in
    // capacitor.config.json is off so that Capacitor doesn't log it either).

    /**
     * { tap, choose } gives { token }, { needsTap }, { cancelled } or { refused }.
     * Google's screen is only shown when tap is true. choose lets the person pick the account.
     */
    @PluginMethod
    public void driveToken(PluginCall call) {
        boolean tap = call.getBoolean("tap", false);
        askForToken(call, tap, tap && call.getBoolean("choose", false));
    }

    private void askForToken(PluginCall call, boolean tap, boolean choose) {
        AuthorizationRequest.Builder request = AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(DRIVE_SCOPE)));
        if (choose) request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT);
        Identity.getAuthorizationClient(getActivity())
            .authorize(request.build())
            .addOnSuccessListener((result) -> {
                if (!result.hasResolution()) {
                    giveToken(call, result);
                } else if (!tap) {
                    answer(call, "needsTap");
                } else {
                    try {
                        if (askingGoogle != null) answer(askingGoogle, "cancelled");
                        askingGoogle = call;
                        askGoogle.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                    } catch (Exception e) {
                        askingGoogle = null;
                        call.reject("Couldn't open Google's sign-in. Try again.");
                    }
                }
            })
            .addOnFailureListener((e) -> {
                // Error 8 is a fault inside Google's part of the phone. Ask once more, the plainest way.
                if (choose && codeOf(e) == CommonStatusCodes.INTERNAL_ERROR) askForToken(call, tap, false);
                else googleFailed(call, e, "before you picked an account");
            });
    }

    private void googleAnswered(ActivityResult res) {
        PluginCall call = askingGoogle;
        askingGoogle = null;
        if (call == null) return; // Android closed the app meanwhile: the person can tap again
        if (res.getData() == null) {
            if (res.getResultCode() == Activity.RESULT_CANCELED) answer(call, "cancelled");
            else call.reject("Google sign-in didn't finish. Try again.");
            return;
        }
        try {
            giveToken(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(res.getData()));
        } catch (ApiException e) {
            googleFailed(call, e, "after you picked an account");
        }
    }

    private void giveToken(PluginCall call, AuthorizationResult result) {
        if (result.getAccessToken() == null || !result.getGrantedScopes().contains(DRIVE_SCOPE)) {
            answer(call, "refused");
            return;
        }
        JSObject r = new JSObject();
        r.put("token", result.getAccessToken());
        call.resolve(r);
    }

    private void answer(PluginCall call, String what) {
        JSObject r = new JSObject();
        r.put(what, true);
        call.resolve(r);
    }

    private static int codeOf(Exception e) {
        return e instanceof ApiException ? ((ApiException) e).getStatusCode() : -1;
    }

    /** `when` and Google's own words are shown to the person: the number alone says too little to fix it. */
    private void googleFailed(PluginCall call, Exception e, String when) {
        int code = codeOf(e);
        String said = e.getMessage() == null ? "" : e.getMessage().replaceFirst("^" + code + ": ?", "").trim();
        String detail = " It stopped " + when + "." + (said.isEmpty() ? "" : " Google said: " + said);
        if (code == CommonStatusCodes.CANCELED) answer(call, "cancelled");
        else if (code == CommonStatusCodes.NETWORK_ERROR || code == CommonStatusCodes.TIMEOUT) call.reject("Couldn't reach Google. Check your signal and try again.", "offline");
        else if (code == CommonStatusCodes.DEVELOPER_ERROR) call.reject("Google doesn't recognise this version of WorkMate, so it can't back up to Drive. Whoever makes WorkMate needs to add it (error 10)." + detail);
        else call.reject("Google sign-in didn't work (error " + code + ")." + detail);
    }

    /** Makes Android forget a pass that Google no longer accepts, so the next one is new. */
    @PluginMethod
    public void driveForget(PluginCall call) {
        String token = call.getString("token", "");
        if (token.isEmpty()) {
            call.resolve();
            return;
        }
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnCompleteListener((t) -> call.resolve());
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
