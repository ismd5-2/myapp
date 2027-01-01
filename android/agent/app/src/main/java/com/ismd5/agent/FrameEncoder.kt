package com.ismd5.agent

import android.graphics.Bitmap
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream

object FrameEncoder {
    // Binder transaction limit is 1 MiB; base64 is transmitted as UTF-16 text.
    const val OCR_LIMIT_BYTES=250000
    fun encodeForOcr(original:Bitmap):String {
        val width=minOf(1080,original.width)
        val height=(original.height.toLong()*width/original.width).toInt()
        val scaled=Bitmap.createScaledBitmap(original,width,height,true)
        try {
            val bytes=ByteArrayOutputStream()
            for(quality in listOf(88,75,60,45,30,20)) {
                bytes.reset();scaled.compress(Bitmap.CompressFormat.JPEG,quality,bytes)
                if(bytes.size()<=OCR_LIMIT_BYTES) break
            }
            check(bytes.size() in 1..OCR_LIMIT_BYTES) {"OCR_IMAGE_TOO_LARGE"}
            return JSONObject().put("jpeg",Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP))
                .put("width",width).put("height",height)
                .put("screenWidth",original.width).put("screenHeight",original.height).toString()
        } finally {if(scaled !== original) scaled.recycle()}
    }

    fun encode(original:Bitmap,maxWidth:Int=480):String {
        val width=minOf(maxWidth.coerceIn(240,640),original.width)
        val height=(original.height.toLong()*width/original.width).toInt()
        val scaled=Bitmap.createScaledBitmap(original,width,height,true)
        try {
            val bytes=ByteArrayOutputStream()
            for(quality in listOf(55,35,20,10)) {
                bytes.reset();scaled.compress(Bitmap.CompressFormat.JPEG,quality,bytes)
                if(bytes.size()<65000) break
            }
            check(bytes.size()<65000) {"FRAME_TOO_LARGE"}
            return JSONObject().put("jpeg",Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP))
                .put("width",width).put("height",height).put("screenWidth",original.width).put("screenHeight",original.height).toString()
        } finally {if(scaled !== original) scaled.recycle()}
    }
}
