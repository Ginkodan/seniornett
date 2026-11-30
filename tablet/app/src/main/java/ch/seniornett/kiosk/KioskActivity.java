package ch.seniornett.kiosk;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;
import java.util.concurrent.Executors;

/**
 * The tablet's home screen.
 *
 * It is a WebView onto the intranet, because that is where the SeniorNett
 * experience lives -- Lotti, news, the chat, the timetable. Shipping those as
 * a bundled app would mean visiting every tablet to change a word; served from
 * the cluster, a normal deploy reaches the whole fleet.
 *
 * Beside it sits a rail of the other apps this tablet is allowed to open. That
 * list comes from the backoffice, so adding eBanking to a household is a
 * configuration change rather than a release.
 */
public final class KioskActivity extends Activity {

    private static final String TAG = "SeniorNettKiosk";

    /** Hosts the WebView may navigate to. Anything else is refused. */
    /** How long to wait before trying the intranet again. */
    private static final int RETRY_MS = 5000;

    private static final List<String> INTERNAL_HOSTS = List.of("seniornett", "seniornett.local", "10.44.0.1");

    /** Set while the home page failed, so a finished error page cannot hide
     *  the calm screen that replaced it. */
    private boolean offline;

    private WebView web;
    private LinearLayout rail;
    private TextView status;
    private TabletProfile profile;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_kiosk);

        web = findViewById(R.id.web);
        rail = findViewById(R.id.rail);
        status = findViewById(R.id.status);

        profile = TabletProfile.cached(this);
        configureWebView();
        renderRail();
        web.loadUrl(profile.homeUrl);

        // Policy first, then lock task. startLockTask() is only permitted for
        // a package that setLockTaskPackages has already allowed, so calling it
        // before the policy is applied fails on a freshly provisioned tablet --
        // which is every tablet, exactly once, in the field.
        DevicePolicy.apply(this, profile);
        if (DevicePolicy.isDeviceOwner(this)) {
            startLockTask();
        }

        refreshProfile();
    }

    /**
     * Policy is re-applied on every return to the launcher, not only at
     * provisioning: it is cheap, and it closes the window where a policy that
     * failed once stays un-applied until somebody notices.
     */
    @Override
    protected void onResume() {
        super.onResume();
        DevicePolicy.apply(this, profile);
    }

    private void refreshProfile() {
        Executors.newSingleThreadExecutor().execute(() -> {
            TabletProfile fetched = TabletProfile.fetch(this);
            runOnUiThread(() -> {
                profile = fetched;
                renderRail();
                DevicePolicy.apply(this, fetched);
            });
        });
    }

    private void configureWebView() {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        // The chat's private key lives in localStorage. Turning this off, or
        // clearing storage on a schedule, would silently destroy the tablet's
        // chat identity on every restart.
        settings.setDomStorageEnabled(true);
        // Radio and video otherwise refuse to start without a tap the senior
        // has no reason to know about.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " SeniorNettKiosk");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (INTERNAL_HOSTS.contains(target.getHost())) {
                    return false;
                }
                if ("tel".equals(target.getScheme())) {
                    // The emergency screen needs to be able to dial.
                    startActivity(new Intent(Intent.ACTION_DIAL, target));
                    return true;
                }
                // Swallowed rather than handed to the system: market://,
                // mailto: and intent:// are all ways out of the kiosk.
                Log.i(TAG, "Refused navigation to " + target);
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) {
                    return;
                }
                // The browser's own error page talks about DNS and offers a
                // reload button. Somebody waiting for their tablet to come
                // back should see a sentence instead, so the failed page is
                // thrown away rather than displayed.
                offline = true;
                view.loadUrl("about:blank");
                status.setVisibility(View.VISIBLE);
                view.postDelayed(() -> {
                    offline = false;
                    view.loadUrl(profile.homeUrl);
                }, RETRY_MS);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // about:blank finishes too; hiding the overlay on that would
                // leave a blank white screen instead of the message.
                if (!offline && !"about:blank".equals(url)) {
                    status.setVisibility(View.GONE);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                // Granted without asking, but only for our own origin: Lotti's
                // camera and the video calls would otherwise prompt somebody
                // who cannot be expected to answer.
                String origin = request.getOrigin() == null ? "" : request.getOrigin().getHost();
                if (INTERNAL_HOSTS.contains(origin)) {
                    request.grant(request.getResources());
                } else {
                    request.deny();
                }
            }
        });
    }

    private void renderRail() {
        rail.removeAllViews();
        for (TabletProfile.App app : profile.apps) {
            if (app.hidden || getPackageManager().getLaunchIntentForPackage(app.packageName) == null) {
                // A tile for something that is not installed would be a button
                // that does nothing, which is worse than no button.
                continue;
            }
            Button tile = new Button(this);
            tile.setText(app.label);
            tile.setTextSize(20f);
            tile.setOnClickListener(view -> openApp(app.packageName));
            rail.addView(tile);
        }
    }

    private void openApp(String packageName) {
        Intent intent = getPackageManager().getLaunchIntentForPackage(packageName);
        if (intent != null) {
            startActivity(intent);
        }
    }

    /**
     * Back does nothing at the top level.
     *
     * In a browser it would walk out of the app; here the home screen is the
     * floor, and the way out of a guest app is the Home button that lock task
     * leaves available.
     */
    @Override
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        }
    }
}
