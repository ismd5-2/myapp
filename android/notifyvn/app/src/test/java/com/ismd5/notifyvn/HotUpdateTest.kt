package com.ismd5.notifyvn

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
    private val first="""{"schemaVersion":1,"payload":"eyJzY2hlbWFWZXJzaW9uIjoxLCJwYWNrYWdlTmFtZSI6ImNvbS5pc21kNS5ub3RpZnl2biIsInJldmlzaW9uIjoxLCJtaW5WZXJzaW9uQ29kZSI6MTEsIm1heFZlcnNpb25Db2RlIjoxMDAsInZhbHVlcyI6eyJkZWR1cGVTZWNvbmRzIjozMCwibm90aWNlIjoic2lnbmVkIGZpeHR1cmUifX0=","signature":"MEUCIQDj8ABERaalGOwU6EzdyqX5atjPagmJNYVf610Tlzc4FAIgUBDQCbYKuI7VPdNyB3CchBxjyEsNUoAMfFUdjYjKY1g="}"""
    private val second="""{"schemaVersion":1,"payload":"eyJzY2hlbWFWZXJzaW9uIjoxLCJwYWNrYWdlTmFtZSI6ImNvbS5pc21kNS5ub3RpZnl2biIsInJldmlzaW9uIjoyLCJtaW5WZXJzaW9uQ29kZSI6MTEsIm1heFZlcnNpb25Db2RlIjoxMDAsInZhbHVlcyI6eyJkZWR1cGVTZWNvbmRzIjoyNSwibm90aWNlIjoic2lnbmVkIGZpeHR1cmUifX0=","signature":"MEYCIQC0Cdr4fXztkJpq9xeFqc/QYq/M4EXt/THR90JfK60mxAIhAPKK0MrxNodh/vgi6Qx9hI5aGt7o5GcUR5dQo7vJoFmH"}"""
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
