package ch.seniornett.kiosk;

import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.pm.PackageInstaller;
import android.util.Log;

import org.json.JSONObject;

import java.io.OutputStream;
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
    private static final String APK_PREFIX = "https://seniornett/kiosk/";
    private static final int TIMEOUT_MS = 20000;

    private UpdateChecker() {
    }

    /** Fetches the manifest and installs a newer build. Not for the main thread. */
    static void check(Context context) {
        try {
            JSONObject manifest = new JSONObject(
                new String(Http.get(MANIFEST_URL, TIMEOUT_MS), StandardCharsets.UTF_8));
            int available = manifest.getInt("versionCode");
            int installed = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), 0).versionCode;

            if (available <= installed) {
                return;
            }

            String url = manifest.getString("url");
            if (!url.startsWith(APK_PREFIX)) {
                // The checksum below comes from this same document, so it
                // proves the download is intact, not that it is ours. Pinning
                // the host is what makes it ours.
                Log.w(TAG, "Update rejected: the manifest points somewhere else.");
                return;
            }

            Log.i(TAG, "Updating from " + installed + " to " + available);
            byte[] apk = Http.get(url, TIMEOUT_MS);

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
            Intent intent = new Intent(context, InstallResultReceiver.class);
            IntentSender sender = android.app.PendingIntent.getBroadcast(
                context, sessionId, intent,
                android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_MUTABLE
            ).getIntentSender();

            session.commit(sender);
        } catch (Exception error) {
            // Abandoned explicitly: closing a session does not discard it, so
            // a tablet that failed here repeatedly would fill its quota of
            // open sessions and stop being able to update at all.
            installer.abandonSession(sessionId);
            throw error;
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
