package com.ismd5.notifyvn

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color

/** Visual settings never touch listener/TTS/notification configuration. */
object UiAppearance {
    private const val PREFS = "notifyvn_ui"
    const val SYSTEM = "system"
    const val LIGHT = "light"
    const val DARK = "dark"
    val presets = listOf("#573CA2", "#2563EB", "#047857", "#0F766E", "#B45309", "#BE185D")

    fun mode(context: Context): String =
        context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
            .getString("mode",SYSTEM).let { if(it in listOf(SYSTEM,LIGHT,DARK)) it!! else SYSTEM }
    fun setMode(context: Context, mode: String) {
        require(mode in listOf(SYSTEM,LIGHT,DARK))
        context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit().putString("mode",mode).apply()
    }
    fun isDark(context: Context): Boolean = when(mode(context)) {
        DARK -> true
        LIGHT -> false
        else -> context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES
    }
    fun isValidHex(value: String): Boolean =
        Regex("^#[0-9a-fA-F]{6}$").matches(value)
    fun accentHex(context: Context): String =
        context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
            .getString("accent",presets.first()).orEmpty().let {
                if(isValidHex(it)) it.uppercase() else presets.first()
            }
    fun setAccent(context: Context, hex: String): Boolean {
        if(!isValidHex(hex)) return false
        context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
            .edit().putString("accent",hex.uppercase()).apply()
        return true
    }
    fun accent(context: Context): Int {
        val selected=Color.parseColor(accentHex(context))
        return if(isDark(context) && Color.luminance(selected)<0.40)
            MorpheStyle.blend(selected,Color.WHITE,0.45f) else selected
    }
    fun background(context: Context): Int =
        if(isDark(context)) Color.rgb(17,18,23) else Color.rgb(248,247,252)
    fun surface(context: Context): Int =
        if(isDark(context)) Color.rgb(31,32,40) else Color.WHITE
    fun border(context: Context): Int =
        if(isDark(context)) Color.rgb(49,57,78) else Color.rgb(227,231,239)
    fun foreground(context: Context): Int =
        if(isDark(context)) Color.rgb(235,239,249) else Color.rgb(37,42,57)
    fun secondary(context: Context): Int =
        if(isDark(context)) Color.rgb(168,177,197) else Color.rgb(106,111,128)
    fun headerText(context: Context): Int =
        if(Color.luminance(accent(context))>0.45) Color.BLACK else Color.WHITE
}
