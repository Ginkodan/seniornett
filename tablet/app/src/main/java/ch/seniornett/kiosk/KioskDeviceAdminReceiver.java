package ch.seniornett.kiosk;

import android.app.admin.DeviceAdminReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * The identity every device-policy call is made as.
 *
 * Android binds device ownership to this component, which is why the app's
 * package and signing certificate can never change once a tablet is
 * provisioned: it would no longer be the same owner.
 */
public final class KioskDeviceAdminReceiver extends DeviceAdminReceiver {

    @Override
    public void onEnabled(Context context, Intent intent) {
        Log.i("SeniorNettKiosk", "Device admin enabled.");
    }

    @Override
    public void onProfileProvisioningComplete(Context context, Intent intent) {
        // Provisioning has finished and we are the owner. Apply whatever
        // policy we already know, then let the activity refresh it.
        DevicePolicy.apply(context, TabletProfile.cached(context));

        Intent launch = new Intent(context, KioskActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(launch);
    }
}
