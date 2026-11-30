package ch.seniornett.kiosk;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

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

    /** Where a tablet goes before it has ever reached the server. */
    static final String DEFAULT_HOME = "https://seniornett/";

    /** The intranet itself, always reachable regardless of the profile. */
    static final List<String> INTERNAL_HOSTS = List.of("seniornett", "seniornett.local", "10.44.0.1");

    final String homeUrl;
    final List<Site> sites;
    private final Set<String> allowedHosts;

    static final class Site {
        final String label;
        final String url;

        Site(String label, String url) {
            this.label = label;
            this.url = url;
        }
    }

    private TabletProfile(String homeUrl, List<Site> sites) {
        this.homeUrl = homeUrl;
        this.sites = sites;

        // Computed once. This is read on every navigation, which is the only
        // hot path the app has.
        Set<String> hosts = new LinkedHashSet<>(INTERNAL_HOSTS);
        for (Site site : sites) {
            String host = Uri.parse(site.url).getHost();
            if (host != null) {
                hosts.add(host);
            }
        }
        this.allowedHosts = hosts;
    }

    private static TabletProfile defaults() {
        return new TabletProfile(DEFAULT_HOME, List.of());
    }

    /**
     * Hosts the WebView may navigate to: the intranet, plus the host of every
     * configured page. Anything else is refused, so a stray link or an advert
     * cannot walk the senior out onto the open web.
     */
    Set<String> allowedHosts() {
        return allowedHosts;
    }

    static TabletProfile cached(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String json = prefs.getString(KEY_CACHED, null);
        if (json == null) {
            return defaults();
        }
        try {
            return parse(json);
        } catch (JSONException error) {
            Log.w(TAG, "Cached profile is unreadable, using the built-in default.");
            return defaults();
        }
    }

    /** Fetches the current profile, caching it on success. Not for the main thread. */
    static TabletProfile fetch(Context context) {
        try {
            String body = new String(Http.get(PROFILE_URL, 8000), StandardCharsets.UTF_8);
            // Parsed before it is cached, and `parse` throws rather than
            // quietly degrading -- otherwise a malformed answer replaced a
            // good cache and the tiles stayed gone until the server recovered.
            TabletProfile parsed = parse(body);
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_CACHED, body).apply();
            return parsed;
        } catch (Exception error) {
            Log.i(TAG, "Profile unavailable, keeping the last known one: " + error.getMessage());
            return cached(context);
        }
    }

    private static TabletProfile parse(String json) throws JSONException {
        JSONObject root = new JSONObject(json);
        String home = root.optString("home_url", DEFAULT_HOME);
        if (!isPermitted(home)) {
            // The home URL is loaded directly, so it never passes the host
            // check every other navigation goes through. It is the one value
            // that could take the kiosk somewhere else entirely.
            Log.w(TAG, "Refusing a home page outside the intranet: " + home);
            home = DEFAULT_HOME;
        }

        List<Site> sites = new ArrayList<>();
        JSONArray entries = root.optJSONArray("sites");
        for (int index = 0; entries != null && index < entries.length(); index++) {
            JSONObject entry = entries.optJSONObject(index);
            String url = entry == null ? null : entry.optString("url", "");
            // Only https. The whole point of the device is that nothing
            // leaves it in the clear. One bad entry is skipped rather than
            // taken as a reason to drop every tile.
            if (url == null || !url.startsWith("https://")) {
                Log.w(TAG, "Ignoring page without an https address at position " + index);
                continue;
            }
            sites.add(new Site(entry.optString("label", url), url));
        }
        return new TabletProfile(home, sites);
    }

    private static boolean isPermitted(String url) {
        return url.startsWith("https://") && INTERNAL_HOSTS.contains(Uri.parse(url).getHost());
    }
}
