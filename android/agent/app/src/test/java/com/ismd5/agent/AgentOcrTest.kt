package com.ismd5.agent

import android.graphics.Bitmap
import android.util.Base64
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class AgentOcrTest {
    @Test fun localCapturePreservesRealScreenCoordinatesAndBoundsPayload() {
        val image=Bitmap.createBitmap(360,780,Bitmap.Config.ARGB_8888)
        try {
            val encoded=JSONObject(FrameEncoder.encodeForOcr(image))
            assertEquals(360,encoded.getInt("width"))
            assertEquals(780,encoded.getInt("height"))
            assertEquals(360,encoded.getInt("screenWidth"))
            assertEquals(780,encoded.getInt("screenHeight"))
            val bytes=Base64.decode(encoded.getString("jpeg"),Base64.NO_WRAP)
            assertTrue(bytes.isNotEmpty())
            assertTrue(bytes.size<=FrameEncoder.OCR_LIMIT_BYTES)
        } finally {image.recycle()}
    }

    @Test fun invalidScreenshotCannotReachTheRecognizer() {
        val bad=JSONObject().put("width",0).put("height",1)
            .put("screenWidth",1080).put("screenHeight",2400).put("jpeg","WA==")
        try {
            AgentOcr.read(bad.toString())
            fail("invalid frame must be rejected")
        } catch(e:IllegalArgumentException) {
            assertEquals("OCR_INVALID_IMAGE",e.message)
        }
    }
}
