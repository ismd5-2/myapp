package com.ismd5.notifyvn

import android.graphics.*
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable

/** Native visual primitives. No background worker, permissions or data changes. */
object MorpheStyle {
    fun blend(base: Int, tint: Int, amount: Float): Int = Color.rgb(
        (Color.red(base)*(1-amount)+Color.red(tint)*amount).toInt(),
        (Color.green(base)*(1-amount)+Color.green(tint)*amount).toInt(),
        (Color.blue(base)*(1-amount)+Color.blue(tint)*amount).toInt())
    fun card(surface: Int, accent: Int, radius: Float, dark: Boolean): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(
            blend(surface,accent,if(dark) 0.25f else 0.12f),
            blend(surface,Color.rgb(0,162,167),if(dark) 0.13f else 0.06f))).apply {
            cornerRadius=radius
            setStroke(1,blend(surface,accent,0.30f))
        }
    fun backdrop(base: Int, accent: Int): Drawable = object : Drawable() {
        private val paint=Paint(Paint.ANTI_ALIAS_FLAG)
        override fun draw(canvas: Canvas) {
            canvas.drawColor(base)
            paint.color=blend(base,accent,0.045f)
            val w=bounds.width().toFloat(); val h=bounds.height().toFloat()
            canvas.drawCircle(w*0.08f,h*0.13f,w*0.42f,paint)
            canvas.drawCircle(w*0.96f,h*0.43f,w*0.36f,paint)
            canvas.drawCircle(w*0.66f,h*0.91f,w*0.50f,paint)
        }
        override fun setAlpha(alpha: Int) { paint.alpha=alpha;invalidateSelf() }
        override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter=filter;invalidateSelf() }
        @Deprecated("Deprecated in Java") override fun getOpacity()=PixelFormat.OPAQUE
    }
}
