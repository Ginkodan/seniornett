package ch.seniornett.kiosk;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.IntentFilter;
import android.os.UserManager;
import android.util.Log;

import java.util.List;

/**
 * Everything this app tells Android to enforce, in one idempotent call.
 *
 * It runs on every start rather than once at provisioning: a policy that is
 * only applied when somebody remembers is a policy that drifts, and re-applying
 * an identical policy costs nothing.
 *
 * Each call is wrapped individually. A device that is not the owner, or an
 * Android build that refuses one particular restriction, must still get all the
 * others -- an all-or-nothing apply would mean one unsupported call left the
 * tablet wide open.
 */
final class DevicePolicy {

    private static final String TAG = "SeniorNettKiosk";

    /**
     * The VPN the device is pinned to.
     *
     * This is the answer to "it must not be possible to escape WireGuard".
     * Lockdown is a policy rather than a switch somebody has to remember to
     * flip, the kernel drops traffic while the tunnel is down rather than
     * sending it in the clear, and it survives reboots and crashes. The
     * allowlist is left empty on purpose: no package, including this one, gets
     * an exemption.
     */
    private static final String VPN_PACKAGE = "com.wireguard.android";

    private static final String[] RESTRICTIONS = {
        UserManager.DISALLOW_CONFIG_VPN,
        UserManager.DISALLOW_INSTALL_APPS,
        UserManager.DISALLOW_UNINSTALL_APPS,
        UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES,
        UserManager.DISALLOW_FACTORY_RESET,
        UserManager.DISALLOW_SAFE_BOOT,
        UserManager.DISALLOW_ADD_USER,
        UserManager.DISALLOW_APPS_CONTROL,
        UserManager.DISALLOW_CONFIG_TETHERING,
        UserManager.DISALLOW_NETWORK_RESET,
        UserManager.DISALLOW_CONFIG_PRIVATE_DNS,
        UserManager.DISALLOW_USB_FILE_TRANSFER,
    };

    private DevicePolicy() {
    }

    static boolean isDeviceOwner(Context context) {
        DevicePolicyManager manager = context.getSystemService(DevicePolicyManager.class);
        return manager != null && manager.isDeviceOwnerApp(context.getPackageName());
    }

    /**
     * Applies the policy. Safe to call when this app is not the device owner:
     * every call simply fails and is logged, which is what happens on a
     * developer's machine.
     *
     * Takes no profile: the package allowlist is deliberately fixed, so there
     * is nothing per-device to apply. It used to accept one and ignore it,
     * which made two call sites look like they were doing something.
     */
    static void apply(Context context) {
        DevicePolicyManager manager = context.getSystemService(DevicePolicyManager.class);
        if (manager == null || !isDeviceOwner(context)) {
            Log.i(TAG, "Not device owner; running without policy.");
            return;
        }

        ComponentName admin = new ComponentName(context, KioskDeviceAdminReceiver.class);

        // Exactly two packages may ever run: this launcher and the VPN it is
        // pinned to. Everything the senior uses -- SeniorNett and any extra
        // pages such as eBanking -- is a website inside this app, so there is
        // no third-party program to allow, nothing that can refuse to run on a
        // managed device, and no way out through another app's links.
        attempt("lock task packages", () ->
            manager.setLockTaskPackages(admin, new String[] {context.getPackageName(), VPN_PACKAGE}));

        attempt("lock task features", () -> manager.setLockTaskFeatures(admin,
            // HOME is mandatory: it is the senior's only way back out of a
            // guest app such as eBanking, which will not offer its own.
            DevicePolicyManager.LOCK_TASK_FEATURE_HOME
                | DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS
                | DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO
                // Nothing may start another activity from inside the task.
                | DevicePolicyManager.LOCK_TASK_FEATURE_BLOCK_ACTIVITY_START_IN_TASK));

        attempt("always-on VPN", () ->
            manager.setAlwaysOnVpnPackage(admin, VPN_PACKAGE, true, null));

        IntentFilter home = new IntentFilter(android.content.Intent.ACTION_MAIN);
        home.addCategory(android.content.Intent.CATEGORY_HOME);
        home.addCategory(android.content.Intent.CATEGORY_DEFAULT);
        attempt("persistent launcher", () -> manager.addPersistentPreferredActivity(
            admin, home, new ComponentName(context, KioskActivity.class)));

        attempt("user control disabled", () -> manager.setUserControlDisabledPackages(
            admin, List.of(context.getPackageName())));

        for (String restriction : RESTRICTIONS) {
            attempt(restriction, () -> manager.addUserRestriction(admin, restriction));
        }

        // An input method or accessibility service installed from outside is a
        // well-known way out of a kiosk. An empty list means system ones only.
        attempt("permitted input methods", () -> manager.setPermittedInputMethods(admin, List.of()));
        attempt("permitted accessibility services",
            () -> manager.setPermittedAccessibilityServices(admin, List.of()));

        // Nobody should be asked for the camera while trying to show Lotti a
        // photo, so the answers are given in advance.
        attempt("permission policy", () ->
            manager.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT));

        attempt("status bar", () -> manager.setStatusBarDisabled(admin, true));
        attempt("keyguard", () -> manager.setKeyguardDisabled(admin, true));
    }

    private interface Call {
        // Deliberately broad: setAlwaysOnVpnPackage throws a checked
        // NameNotFoundException, and the whole point of this wrapper is that
        // no single policy call can take the rest down with it.
        void run() throws Exception;
    }

    private static void attempt(String what, Call call) {
        try {
            call.run();
        } catch (Exception error) {
            // Deliberately not fatal, and deliberately not silent: one
            // unsupported call on one Android build must not cost us the rest
            // of the policy, but it must be visible in the log.
            Log.w(TAG, "Policy not applied: " + what + " (" + error.getMessage() + ")");
        }
    }
}
