package com.ismd5.agent

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONArray

class NotificationRelayTest {
    private fun config() = AgentConfig("https://example.com", "a".repeat(24)+"."+"b".repeat(64),
        notificationPackages=listOf("com.example.app"), notificationsEnabled=true)
    @Test fun optInAllowlistRetryAckAndCredentialIsolation() {
        val c=config(); NotificationRelay.pause(); NotificationRelay.configure(c.copy(notificationsEnabled=false))
        NotificationRelay.listenerConnected=true
        NotificationRelay.offer("com.example.app","App","key",1,"title","body"); assertEquals(0,NotificationRelay.queued())
        NotificationRelay.configure(c)
        NotificationRelay.offer("com.other.app","Other","key",1,"title","body"); assertEquals(0,NotificationRelay.queued())
        repeat(2) { NotificationRelay.offer("com.example.app","App","key",1,"title","body") }
        assertEquals(1,NotificationRelay.queued()); assertNull(NotificationRelay.batch(c.origin,"other-token"))
        val event=NotificationRelay.batch(c.origin,c.token)!!.getJSONArray("events").getJSONObject(0)
        assertEquals("title",event.getString("title")); assertFalse(event.has("key"))
        assertEquals(1,NotificationRelay.batch(c.origin,c.token)!!.getJSONArray("events").length())
        NotificationRelay.acknowledge(listOf(event.getString("eventId"))); assertEquals(0,NotificationRelay.queued())
        NotificationRelay.offer("com.example.app","App","new",2,"title","body")
        NotificationRelay.configure(c.copy(token="new")); assertEquals(0,NotificationRelay.queued())
        NotificationRelay.pause()
    }
    @Test fun boundedQueueDeselectionAndRevocation() {
        val c=config(); NotificationRelay.configure(c); NotificationRelay.listenerConnected=true
        repeat(230) { NotificationRelay.offer("com.example.app","App","$it",it.toLong(),"title","x".repeat(5000)) }
        assertEquals(200,NotificationRelay.queued())
        val events=NotificationRelay.batch(c.origin,c.token)!!.getJSONArray("events")
        assertEquals(20,events.length()); assertEquals(4000,events.getJSONObject(0).getString("text").length)
        NotificationRelay.configure(c.copy(notificationPackages=emptyList())); assertEquals(0,NotificationRelay.queued())
        NotificationRelay.pause(); assertFalse(NotificationRelay.accepts("com.example.app"))
    }
    @Test fun configurationV1V2AndAccentInsensitiveSearch() {
        val c=config().copy(networkPackages=listOf("com.one.app","com.two.app"))
        assertEquals(c,AgentConfig.parse(c.json().toString()))
        val v1=c.json().put("version",1); listOf("networkPackages","notificationPackages","notificationsEnabled","frameIntervalMs","controlMode").forEach {v1.remove(it)}
        v1.put("targetPackage","com.old.app")
        assertEquals(listOf("com.old.app"),AgentConfig.parse(v1.toString()).effectiveNetworkPackages())
        assertFalse(AgentConfig.parse(v1.toString()).notificationsEnabled)
        assertThrows(Exception::class.java) { AgentConfig.parse(c.json().put("notificationPackages",JSONArray().put("bad/package")).toString()) }
        assertTrue(AppSearch.matches("Điện thoại","com.example.phone","dien thoai"))
        assertTrue(AppSearch.matches("Điện thoại","com.example.phone","EXAMPLE.PHONE"))
        assertFalse(AppSearch.matches("Điện thoại","com.example.phone","other"))
    }
}
