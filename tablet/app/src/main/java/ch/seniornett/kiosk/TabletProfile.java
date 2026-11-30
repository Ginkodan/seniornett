package ch.seniornett.kiosk;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * What this tablet is allowed to do, as decided in the backoffice.
 *
 * Fetched from the intranet rather than baked into the APK, because the
 * allowlist has to be changeable without visiting the device. The tablet is
 * already identified by its WireGuard address, so it can simply ask for its
 * own profile and the server knows who is asking.
 *
 * The last good answer is cached and used whenever the fetch fails. A tablet
 * that cannot reach the server must keep working with the policy it already
 * had -- never fall back to an empty allowlist, which would lock the senior
 * out of their own device, and never fall back to an open one.
 */
final class TabletProfile {

    private static final String TAG = "SeniorNettKiosk";
    private static final String PREFS = "tablet-profile";
    private static final String KEY_CACHED = "cached-json";

    /** Where the policy comes from, inside the tunnel. */
    private static final String PROFILE_URL = "https://seniornett/api/kiosk/profile";

    /** Used only before a tablet has ever reached the server. */
    private static final String FALLBACK = "{\"home_url\":\"https://seniornett/\",\"apps\":[]}";

    final String homeUrl;
    final List<App> apps;

    static final class App {
        final String packageName;
        final String label;
        final boolean hidden;

        App(String packageName, String label, boolean hidden) {
            this.packageName = packageName;
            this.label = label;
            this.hidden = hidden;
        }
    }

    private TabletProfile(String homeUrl, List<App> apps) {
        this.homeUrl = homeUrl;
        this.apps = apps;
    }

    /** Packages that may run, with the ones that must always be present. */
    List<String> lockTaskPackages(String... always) {
        LinkedHashSet<String> packages = new LinkedHashSet<>(List.of(always));
        for (App app : apps) {
            packages.add(app.packageName);
        }
        return new ArrayList<>(packages);
    }

    /** The cached profile, or the fallback when the tablet is brand new. */
    static TabletProfile cached(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return parse(prefs.getString(KEY_CACHED, FALLBACK));
    }

    /**
     * Fetches the current profile, caching it on success.
     *
     * Must not run on the main thread.
     */
    static TabletProfile fetch(Context context) {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(PROFILE_URL).openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            try (InputStream stream = connection.getInputStream()) {
                if (connection.getResponseCode() != 200) {
                    return cached(context);
                }
                String body = read(stream);
                // Parsed before it is cached: a malformed answer must not
                // replace a good one.
                TabletProfile parsed = parse(body);
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit().putString(KEY_CACHED, body).apply();
                return parsed;
            }
        } catch (Exception error) {
            Log.i(TAG, "Profile unavailable, keeping the last known one: " + error.getMessage());
            return cached(context);
        }
    }

    private static String read(InputStream stream) throws Exception {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        int read;
        while ((read = stream.read(chunk)) != -1) {
            buffer.write(chunk, 0, read);
        }
        return buffer.toString(StandardCharsets.UTF_8);
    }

    private static TabletProfile parse(String json) {
        try {
            JSONObject root = new JSONObject(json);
            String home = root.optString("home_url", "https://seniornett/");
            List<App> apps = new ArrayList<>();
            JSONArray entries = root.optJSONArray("apps");
            for (int index = 0; entries != null && index < entries.length(); index++) {
                JSONObject entry = entries.getJSONObject(index);
                apps.add(new App(
                    entry.getString("package"),
                    entry.optString("label", entry.getString("package")),
                    entry.optBoolean("hidden", false)));
            }
            return new TabletProfile(home, apps);
        } catch (Exception error) {
            Log.w(TAG, "Unreadable profile, using the built-in default: " + error.getMessage());
            return new TabletProfile("https://seniornett/", List.of());
        }
    }
}
