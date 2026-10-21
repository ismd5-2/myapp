package com.ismd5.agent

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.annotation.SuppressLint
import rikka.shizuku.Shizuku

/** Only Android shell can deliver the app-scoped embedded Shizuku binder. */
class EmbeddedShizukuProvider:ContentProvider() {
    override fun onCreate()=true
    @SuppressLint("RestrictedApi")
    override fun call(method:String,arg:String?,extras:Bundle?):Bundle? {
        check(Binder.getCallingUid()==2000) {"Shell only"}
        val ctx=context ?: return null
        val prefs=AgentControlPrefs(ctx)
        if(method!="attach" || !EmbeddedAdb.acceptsStart(arg) || prefs.mode!=ControlMode.EMBEDDED || !prefs.control) return null
        val binder=extras?.getBinder("service") ?: return null
        val control=extras.getBinder("control") ?: return null
        EmbeddedAdb.received(binder,control,arg)
        Shizuku.onBinderReceived(binder,ctx.packageName)
        return Bundle().apply {putBoolean("ok",true)}
    }
    override fun query(uri:Uri,p:Array<out String>?,s:String?,a:Array<out String>?,o:String?):Cursor?=null
    override fun getType(uri:Uri):String?=null
    override fun insert(uri:Uri,v:ContentValues?):Uri?=null
    override fun delete(uri:Uri,s:String?,a:Array<out String>?)=0
    override fun update(uri:Uri,v:ContentValues?,s:String?,a:Array<out String>?)=0
}
