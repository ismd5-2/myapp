package com.ismd5.agent

import android.annotation.SuppressLint
import android.os.Binder
import android.os.Bundle
import android.os.IBinder
import moe.shizuku.api.BinderContainer
import rikka.shizuku.Shizuku
import rikka.shizuku.ShizukuProvider

class LegacyShizukuProvider:ShizukuProvider() {
    companion object {
        @Volatile private var cached:IBinder?=null
        @SuppressLint("RestrictedApi")
        fun activate(context:android.content.Context) {
            val prefs=AgentControlPrefs(context)
            if(prefs.mode==ControlMode.EXTERNAL && prefs.control)
                cached?.takeIf {it.pingBinder()}?.let {Shizuku.onBinderReceived(it,context.packageName)}
        }
    }
    override fun onCreate():Boolean {
        disableAutomaticSuiInitialization()
        return super.onCreate()
    }
    override fun call(method:String,arg:String?,extras:Bundle?):Bundle? {
        val ctx=context ?: return null
        if(method==METHOD_SEND_BINDER && Binder.getCallingUid()==2000 && extras!=null) {
            extras.classLoader=BinderContainer::class.java.classLoader
            cached=extras.getParcelable<BinderContainer>("moe.shizuku.privileged.api.intent.extra.BINDER")?.binder
        }
        if(AgentControlPrefs(ctx).mode!=ControlMode.EXTERNAL) return Bundle()
        return super.call(method,arg,extras)
    }
}
