package com.ismd5.agent

import android.content.Context

enum class ControlMode { EMBEDDED, ACCESSIBILITY, EXTERNAL }
class AgentControlPrefs(context: Context) {
    private val prefs=context.getSharedPreferences("control_session",Context.MODE_PRIVATE)
    var mode:ControlMode
        get()=runCatching {ControlMode.valueOf(prefs.getString("mode",ControlMode.EMBEDDED.name)!!)}.getOrDefault(ControlMode.EMBEDDED)
        set(value) {check(prefs.edit().putString("mode",value.name).commit())}
    var frameIntervalMs:Int
        get()=prefs.getInt("frameIntervalMs",1000)
        set(value) {require(value in listOf(500,1000,2000,3000,5000,10000));check(prefs.edit().putInt("frameIntervalMs",value).commit())}
    var adaptive:Boolean
        get()=prefs.getBoolean("adaptive",true)
        set(value) {prefs.edit().putBoolean("adaptive",value).apply()}
    var reconnect:Boolean
        get()=prefs.getBoolean("reconnect",true)
        set(value) {prefs.edit().putBoolean("reconnect",value).apply()}
    var remote:Boolean
        get()=prefs.getBoolean("remote",false)
        set(value) {check(prefs.edit().putBoolean("remote",value).commit())}
    var control:Boolean
        get()=prefs.getBoolean("control",false)
        set(value) {check(prefs.edit().putBoolean("control",value).commit())}
}
