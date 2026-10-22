package com.ismd5.agent

import android.content.Context
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34])
class HotUpdateTest {
    private val first="""{"schemaVersion":1,"payload":"eyJzY2hlbWFWZXJzaW9uIjoxLCJwYWNrYWdlTmFtZSI6ImNvbS5pc21kNS5hZ2VudCIsInJldmlzaW9uIjoxLCJtaW5WZXJzaW9uQ29kZSI6MTUsIm1heFZlcnNpb25Db2RlIjoxMDAsInZhbHVlcyI6eyJyZWNvbm5lY3RNYXhEZWxheU1zIjoxNTAwMCwibm90aWNlIjoic2lnbmVkIGZpeHR1cmUifX0=","signature":"MEQCIBW6HldEDNH2Edh20kwBmcmz2szC+cuVCJXl5oMXIGTJAiAJwiNGC9DrlvDPCrbbEOtwOxS0Doi+c6og2tV8Zu++SA=="}"""
    private val second="""{"schemaVersion":1,"payload":"eyJzY2hlbWFWZXJzaW9uIjoxLCJwYWNrYWdlTmFtZSI6ImNvbS5pc21kNS5hZ2VudCIsInJldmlzaW9uIjoyLCJtaW5WZXJzaW9uQ29kZSI6MTUsIm1heFZlcnNpb25Db2RlIjoxMDAsInZhbHVlcyI6eyJyZWNvbm5lY3RNYXhEZWxheU1zIjoxMjAwMCwibm90aWNlIjoic2lnbmVkIGZpeHR1cmUifX0=","signature":"MEUCIGYJI+At2wl18vVcc26FfXXR4Yu5tA7xI5PZEglxlPGOAiEAo1ir0N2LJdKErUdki1ZyhUL8qyi5qPh5wOcfNWhGeDA="}"""
    private fun context():Context=RuntimeEnvironment.getApplication()

    @Test fun verifiedConfigApplyAndRollback() {
        val context=context()
        context.getSharedPreferences("hot_update_v1",Context.MODE_PRIVATE).edit().clear().commit()
        assertTrue(HotUpdate.apply(context,first))
        assertEquals(1L,HotUpdate.revision(context))
        assertTrue(HotUpdate.apply(context,second))
        assertEquals(2L,HotUpdate.revision(context))
        assertTrue(HotUpdate.canRollback(context))
        assertTrue(HotUpdate.rollback(context))
        assertEquals(1L,HotUpdate.revision(context))
        assertFalse(HotUpdate.canRollback(context))
        assertFalse(HotUpdate.apply(context,first))
    }
    @Test fun tamperedSignatureFailsClosed() {
        val context=context()
        val tampered=first.replace("schemaVersion", "schemaVersi0n")
        assertThrows(Exception::class.java) {HotUpdate.verify(context,tampered)}
        val obj=org.json.JSONObject(first)
        val payload=android.util.Base64.decode(obj.getString("payload"),android.util.Base64.DEFAULT)
        payload[payload.lastIndex]=(payload.last().toInt() xor 1).toByte()
        obj.put("payload",android.util.Base64.encodeToString(payload,android.util.Base64.NO_WRAP))
        assertThrows(Exception::class.java) {HotUpdate.verify(context,obj.toString())}
    }
    @Test fun signedPackageScopeAndBounds() {
        val release=HotUpdate.verify(context(),first)
        assertEquals(1L,release.revision)
        assertTrue(release.parameter>0)
        assertEquals("signed fixture",release.notice)
    }
}
