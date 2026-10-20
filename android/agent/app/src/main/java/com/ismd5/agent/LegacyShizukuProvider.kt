package com.ismd5.agent

import android.os.Binder
import android.os.Bundle
import rikka.shizuku.ShizukuProvider

/** Retain the official provider payload until the owner selects the external backend. */
class LegacyShizukuProvider:ShizukuProvider() {
    companion object {
        @Volatile private var cached:Bundle?=null
        fun activate(context:android.content.Context) {
            val prefs=AgentControlPrefs(context)
            val payload=cached ?: return
            if(prefs.mode==ControlMode.EXTERNAL && prefs.control)
                context.contentResolver.call(android.net.Uri.parse("content://"+context.packageName+".shizuku"),
                    METHOD_SEND_BINDER,null,Bundle(payload))
        }
    }
    override fun onCreate():Boolean {
        ShizukuProvider.disableAutomaticSuiInitialization()
        return super.onCreate()
    }
    override fun call(method:String,arg:String?,extras:Bundle?):Bundle? {
        val ctx=context ?: return null
        if(method==METHOD_SEND_BINDER && Binder.getCallingUid()==2000 && extras!=null) cached=Bundle(extras)
        if(AgentControlPrefs(ctx).mode!=ControlMode.EXTERNAL) return Bundle()
        return super.call(method,arg,extras)
    }
}
