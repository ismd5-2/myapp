package com.ismd5.agent

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Receives only the app's own successful package replacement, not installer intent. */
class UpdateCleanupReceiver: BroadcastReceiver() {
    override fun onReceive(context:Context,intent:Intent?) {
        if(intent?.action!=Intent.ACTION_MY_PACKAGE_REPLACED)return
        runCatching { AgentUpdateManager.cleanupAfterUpgrade(context.applicationContext) }
            .onFailure { android.util.Log.w("UpdateCleanup","Post-install cache cleanup failed",it) }
    }
}
