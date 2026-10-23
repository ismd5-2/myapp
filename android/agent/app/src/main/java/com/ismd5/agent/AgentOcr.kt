package com.ismd5.agent

import android.graphics.BitmapFactory
import android.graphics.Rect
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Offline OCR of a screen capture. The model is bundled in the APK.
 * Called on AgentService's worker thread; image and result never enter persistent storage.
 */
object AgentOcr {
    private fun screenBox(rect: Rect, imageWidth: Int, imageHeight: Int, screenWidth: Int, screenHeight: Int): JSONArray {
        val xScale = screenWidth.toDouble() / imageWidth
        val yScale = screenHeight.toDouble() / imageHeight
        return JSONArray().put((rect.left*xScale).toInt().coerceIn(0,screenWidth))
            .put((rect.top*yScale).toInt().coerceIn(0,screenHeight))
            .put((rect.right*xScale).toInt().coerceIn(0,screenWidth))
            .put((rect.bottom*yScale).toInt().coerceIn(0,screenHeight))
    }

    fun read(frame: String): JSONObject {
        val capture = JSONObject(frame)
        val width = capture.getInt("width")
        val height = capture.getInt("height")
        val screenWidth = capture.getInt("screenWidth")
        val screenHeight = capture.getInt("screenHeight")
        require(width in 1..4096 && height in 1..4096 && screenWidth in 1..12000 && screenHeight in 1..12000) { "OCR_INVALID_IMAGE" }
        val base64 = capture.getString("jpeg")
        require(base64.length <= 340000) { "OCR_INVALID_IMAGE" }
        val bytes = Base64.decode(base64, Base64.NO_WRAP)
        require(bytes.size in 1..FrameEncoder.OCR_LIMIT_BYTES) { "OCR_INVALID_IMAGE" }
        val bitmap = BitmapFactory.decodeByteArray(bytes,0,bytes.size) ?: error("OCR_INVALID_IMAGE")
        try {
            check(bitmap.width==width && bitmap.height==height) { "OCR_INVALID_IMAGE" }
            val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            try {
                val recognized = try {
                    Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap,0)),15,TimeUnit.SECONDS)
                } catch (error:java.util.concurrent.TimeoutException) {
                    throw IllegalStateException("OCR_TIMEOUT",error)
                } catch (error:Exception) {
                    throw IllegalStateException("OCR_UNAVAILABLE",error)
                }
                val lines = JSONArray()
                val summary = StringBuilder()
                var count = 0
                for (block in recognized.textBlocks) for (line in block.lines) {
                    if (count>=160 || summary.length>=12000) break
                    val text=line.text.take(500).trim()
                    val box=line.boundingBox
                    if (text.isEmpty() || box==null) continue
                    if (summary.isNotEmpty()) summary.append('\n')
                    summary.append(text.take(12000-summary.length))
                    lines.put(JSONObject().put("text",text)
                        .put("bounds",screenBox(box,width,height,screenWidth,screenHeight)))
                    count++
                }
                return JSONObject().put("text",summary.toString()).put("lines",lines)
                    .put("screenWidth",screenWidth).put("screenHeight",screenHeight)
                    .put("truncated",count>=160 || summary.length>=12000)
            } finally { recognizer.close() }
        } finally { bitmap.recycle() }
    }
}
