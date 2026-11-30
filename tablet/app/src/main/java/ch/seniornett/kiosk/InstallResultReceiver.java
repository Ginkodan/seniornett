package ch.seniornett.kiosk;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/**
 * Says what happened to an update.
 *
 * Without it the install result went to an Activity that never read it, so a
 * refused install -- a signature that does not match, a full disk -- looked
 * exactly like no update being available. On a tablet nobody visits, the only
 * way to know is the log.
 */
public final class InstallResultReceiver extends BroadcastReceiver {

    private static final String TAG = "SeniorNettKiosk";

    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);

        if (status == PackageInstaller.STATUS_SUCCESS) {
            Log.i(TAG, "Update installed.");
        } else {
            Log.w(TAG, "Update failed with status " + status + ": " + message);
        }
    }
}
