package com.ismd5.notifyvn

import android.graphics.Color
import android.graphics.drawable.GradientDrawable

object MorpheStyle {
    fun blend(base: Int, tint: Int, amount: Float): Int = Color.rgb(
        (Color.red(base)*(1-amount)+Color.red(tint)*amount).toInt(),
        (Color.green(base)*(1-amount)+Color.green(tint)*amount).toInt(),
        (Color.blue(base)*(1-amount)+Color.blue(tint)*amount).toInt())

    fun card(surface: Int, accent: Int, radius: Float, dark: Boolean): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(
            surface, blend(surface, accent, if (dark) 0.035f else 0.012f))).apply {
            cornerRadius = radius
            setStroke(1, blend(surface, accent, 0.15f))
        }

    fun backdrop(base: Int, accent: Int) = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(blend(base, accent, 0.055f), base, base))
}
