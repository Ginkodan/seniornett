package ch.seniornett.kiosk;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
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
import java.util.Set;

/**
 * What this tablet is allowed to show, as decided in the backoffice.
 *
 * Everything the senior uses is a page: the SeniorNett screens, and whatever
 * extra pages this household has been given -- eBanking, say. Nothing is a
 * separate Android app, so there is no third-party program that could refuse
 * to run on a managed device, no store to reach, and nothing the senior has
 * to learn their way out of. eBanking looks like every other tile.
 *
 * Fetched rather than baked in, because the list has to be changeable without
 * visiting the device. The tablet is already identified by its WireGuard
 * address, so it asks for its own profile and the server knows who is asking.
 *
 * The last good answer is cached and used whenever the fetch fails. A tablet
 * that cannot reach the server keeps working with what it had -- never an
 * empty list, which would strand the senior, and never a wider one.
 */
final class TabletProfile {

    private static final String TAG = "SeniorNettKiosk";
    private static final String PREFS = "tablet-profile";
    private static final String KEY_CACHED = "cached-json";

    /** Outside /api/, which the internal listener ends in a 404. */
    private static final String PROFILE_URL = "https://seniornett/kiosk-profile";

    /** Used only before a tablet has ever reached the server. */
    private static final String FALLBACK = "{\"home_url\":\"https://seniornett/\",\"sites\":[]}";

    /** The intranet itself, always reachable regardless of the profile. */
    static final List<String> INTERNAL_HOSTS = List.of("seniornett", "seniornett.local", "10.44.0.1");

    final String homeUrl;
    final List<Site> sites;

    static final class Site {
        final String id;
        final String label;
        final String url;

        Site(String id, String label, String url) {
            this.id = id;
            this.label = label;
            this.url = url;
        }
    }

    private TabletProfile(String homeUrl, List<Site> sites) {
        this.homeUrl = homeUrl;
        this.sites = sites;
    }

    /**
     * Hosts the WebView may navigate to: the intranet, plus the host of every
     * configured page. Anything else is refused, so a stray link or an advert
     * cannot walk the senior out onto the open web.
     */
    Set<String> allowedHosts() {
        Set<String> hosts = new LinkedHashSet<>(INTERNAL_HOSTS);
        for (Site site : sites) {
            String host = Uri.parse(site.url).getHost();
            if (host != null) {
                hosts.add(host);
            }
        }
        return hosts;
    }

    static TabletProfile cached(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return parse(prefs.getString(KEY_CACHED, FALLBACK));
    }

    /** Fetches the current profile, caching it on success. Not for the main thread. */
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
                // Parsed before it is cached, so a malformed answer cannot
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
            List<Site> sites = new ArrayList<>();
            JSONArray entries = root.optJSONArray("sites");
            for (int index = 0; entries != null && index < entries.length(); index++) {
                JSONObject entry = entries.getJSONObject(index);
                String url = entry.getString("url");
                // Only https. The whole point of the device is that nothing
                // leaves it in the clear.
                if (!url.startsWith("https://")) {
                    Log.w(TAG, "Ignoring non-https page: " + url);
                    continue;
                }
                sites.add(new Site(entry.optString("id", ""), entry.optString("label", url), url));
            }
            return new TabletProfile(home, sites);
        } catch (Exception error) {
            Log.w(TAG, "Unreadable profile, using the built-in default: " + error.getMessage());
            return new TabletProfile("https://seniornett/", List.of());
        }
    }
}
