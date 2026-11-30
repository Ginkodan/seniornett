package ch.seniornett.kiosk;

import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.pm.PackageInstaller;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Updating the tablet without visiting it.
 *
 * Tablets live in people's homes. Driving to each one to install a new version
 * is not a plan, so the app installs its own updates: as device owner it
 * approves the install itself, with no prompt and nothing for the senior to
 * agree to. The process restarts afterwards and, being the launcher, comes
 * straight back.
 *
 * This is also why the signing key can never change. A differently signed APK
 * cannot replace this one, and removing a device owner to fix that means a
 * factory reset -- a visit to every tablet, which is the thing being avoided.
 *
 * The downloaded bytes are checked against the manifest before anything is
 * installed. The channel is already inside the tunnel and behind the gateway's
 * allow list, but an APK is the one thing on this device that can change what
 * the device is, so it is worth checking twice.
 */
final class UpdateChecker {

    private static final String TAG = "SeniorNettKiosk";
    private static final String MANIFEST_URL = "https://seniornett/kiosk/manifest.json";
    private static final int TIMEOUT_MS = 20000;

    private UpdateChecker() {
    }

    /** Fetches the manifest and installs a newer build. Not for the main thread. */
    static void check(Context context) {
        try {
            JSONObject manifest = new JSONObject(fetchText(MANIFEST_URL));
            int available = manifest.getInt("versionCode");
            int installed = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), 0).versionCode;

            if (available <= installed) {
                return;
            }

            Log.i(TAG, "Updating from " + installed + " to " + available);
            byte[] apk = fetchBytes(manifest.getString("url"));

            if (!sha256(apk).equalsIgnoreCase(manifest.getString("sha256"))) {
                // Refusing is the safe direction: a tablet on an old version
                // still works, one running unverified bytes might not.
                Log.w(TAG, "Update rejected: checksum does not match the manifest.");
                return;
            }

            install(context, apk);
        } catch (Exception error) {
            // Never fatal. A failed update must leave the tablet exactly as it
            // was, running the version it already had.
            Log.i(TAG, "No update applied: " + error.getMessage());
        }
    }

    private static void install(Context context, byte[] apk) throws Exception {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);

        int sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (OutputStream out = session.openWrite("kiosk", 0, apk.length)) {
                out.write(apk);
                session.fsync(out);
            }

            // A device owner approves its own install, so this needs no
            // interaction -- which is the entire reason updates can be remote.
            Intent intent = new Intent(context, KioskActivity.class);
            IntentSender sender = android.app.PendingIntent.getActivity(
                context, sessionId, intent,
                android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_MUTABLE
            ).getIntentSender();

            session.commit(sender);
        }
    }

    private static String fetchText(String url) throws Exception {
        return new String(fetchBytes(url), StandardCharsets.UTF_8);
    }

    private static byte[] fetchBytes(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);

        try (InputStream stream = connection.getInputStream()) {
            if (connection.getResponseCode() != 200) {
                throw new IllegalStateException("HTTP " + connection.getResponseCode());
            }
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            int read;
            while ((read = stream.read(chunk)) != -1) {
                buffer.write(chunk, 0, read);
            }
            return buffer.toByteArray();
        }
    }

    private static String sha256(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(bytes)) {
            hex.append(String.format("%02x", value));
        }
        return hex.toString();
    }
}
