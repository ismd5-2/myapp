package com.ismd5.agent

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color

/** Appearance only. Pairing/config/update stores remain untouched. */
object AgentAppearance {
    private fun prefs(c: Context)=c.getSharedPreferences("agent_appearance",Context.MODE_PRIVATE)
    fun mode(c: Context)=prefs(c).getString("mode","system") ?: "system"
    fun setMode(c: Context,value: String) {
        require(value in listOf("system","light","dark"))
        prefs(c).edit().putString("mode",value).apply()
    }
    fun hex(c: Context)=prefs(c).getString("accent","#5877D4") ?: "#5877D4"
    fun accent(c: Context): Int {
        val selected=runCatching { Color.parseColor(hex(c)) }.getOrDefault(Color.rgb(88,119,212))
        return if(isDark(c) && Color.luminance(selected)<0.40)
            MorpheStyle.blend(selected,Color.WHITE,0.45f) else selected
    }
    fun setAccent(c: Context,value: String): Boolean {
        if(!Regex("^#[0-9a-fA-F]{6}$").matches(value)) return false
        prefs(c).edit().putString("accent",value.uppercase()).apply()
        return true
    }
    fun isDark(c: Context)=c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    fun wrap(base: Context): Context {
        val mode=mode(base)
        if(mode=="system") return base
        val config=Configuration(base.resources.configuration)
        config.uiMode=(config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
            (if(mode=="dark") Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
        return base.createConfigurationContext(config)
    }
}
