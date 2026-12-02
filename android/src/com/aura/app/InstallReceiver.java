package com.aura.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Reçoit la réponse de l'installateur Android et affiche l'écran de confirmation de mise à jour. */
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        int st = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(confirm);
            }
        } else if (st != PackageInstaller.STATUS_SUCCESS) {
            Log.w("Aura", "installation : " + st + " " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            MainActivity.js("window.toast && toast('Mise à jour annulée ou impossible', 'close')");
        }
    }
}
