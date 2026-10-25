package com.ismd5.agent

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/** Public redirect receiver; no configuration, arbitrary target or token arrives through this entry. */
class LocalOAuthRedirectActivity:Activity() {
    override fun attachBaseContext(base:android.content.Context) {
        super.attachBaseContext(AgentAppearance.wrap(base))
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        val accepted=runCatching {
            intent?.action==Intent.ACTION_VIEW &&
                LocalOAuthBrowser.deliver(intent?.dataString.orEmpty())
        }.getOrDefault(false)
        if(accepted) startActivity(Intent(this,LocalOAuthActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        else Toast.makeText(this,R.string.oauth_callback_rejected,Toast.LENGTH_LONG).show()
        finish()
    }
}
