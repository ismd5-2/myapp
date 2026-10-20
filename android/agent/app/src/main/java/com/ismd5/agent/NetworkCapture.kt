package com.ismd5.agent

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Only bounded connection metadata crosses the Dashboard socket. PCAP remains on the device. */
object NetworkCapture {
    private val flows = LinkedHashMap<String, JSONObject>()
    private val dirty = LinkedHashSet<String>()
    private var session = ""
    private var target = ""
    private var packages = emptyList<String>()
    private var seq = 0L
    private var action = ""
    private var actionAt = 0L
    @Volatile var running = false; private set
    @Volatile var state = "stopped"; private set
    @Volatile var pcapFull = false
    fun start(pkg: String) = start(listOf(pkg))
    @Synchronized fun start(selected: List<String>) {
        flows.clear(); dirty.clear(); packages = selected.distinct(); target = packages.singleOrNull().orEmpty(); session = UUID.randomUUID().toString()
        seq = 0; action = ""; actionAt = 0; running = true; state = "running"; pcapFull = false
    }
    @Synchronized fun stop(failed: Boolean = false) { running = false; state = if (failed) "failed" else "stopped" }
    @Synchronized fun markAction(id: String) { action = id; actionAt = System.currentTimeMillis() }
    @Synchronized fun open(ip: String, port: Int, transport: String): String {
        if (flows.size >= 500) return ""
        val id = UUID.randomUUID().toString(); val now = System.currentTimeMillis()
        flows[id] = JSONObject().put("flowId", id).put("packageName", target).put("packageNames", JSONArray(packages)).put("ip", ip).put("port", port)
            .put("transport", transport).put("startedAt", now).put("updatedAt", now).put("sentBytes", 0L)
            .put("receivedBytes", 0L).put("state", "connecting").put("hostname", "").put("hostnameSource", "")
            .put("tlsOffered", "").put("tlsSelected", "").put("handshake", "not_observed")
            .put("requestId", if (now - actionAt in 0..15000) action else "")
        dirty.add(id); return id
    }
    @Synchronized fun update(id: String, sent: Int = 0, received: Int = 0, status: String? = null,
        hello: TlsHello.Hello? = null, serverHello: Boolean = false, dns: String = "") {
        val flow = flows[id] ?: return
        flow.put("sentBytes", flow.getLong("sentBytes") + sent).put("receivedBytes", flow.getLong("receivedBytes") + received)
            .put("updatedAt", System.currentTimeMillis())
        status?.let { flow.put("state", it) }
        if (dns.isNotEmpty()) flow.put("hostname", dns).put("hostnameSource", "dns")
        hello?.let {
            if (it.hostname.isNotEmpty()) flow.put("hostname", it.hostname).put("hostnameSource", "sni")
            flow.put(if (serverHello) "tlsSelected" else "tlsOffered", it.version)
            flow.put("handshake", if (serverHello) "server_hello" else "client_hello")
        }
        dirty.add(id)
    }
    @Synchronized fun resend() { dirty.addAll(flows.keys) }
    @Synchronized fun batch(): JSONObject? {
        if (session.isEmpty()) return null
        val rows = JSONArray()
        for (id in dirty.take(40)) { rows.put(JSONObject(flows.getValue(id).toString())); dirty.remove(id) }
        return JSONObject().put("sessionId", session).put("seq", ++seq).put("state", state).put("packageName", target).put("packageNames", JSONArray(packages))
            .put("pcapFull", pcapFull).put("flowLimit", flows.size >= 500).put("flows", rows)
    }
}
