package com.ismd5.core

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject
import java.net.URI

internal const val NATIVE_AGENT = "NativeAndroid/0.11"

enum class SessionEvent { CONNECTED, DISCONNECTED, REVOKED, PERMISSIONS_CHANGED, APPROVED, REJECTED, EXPIRED, INBOX_REFRESH, IMPORTANT_NOTIFICATION }

// Owned by one screen or opt-in inbox service. Closing removes every listener and transport.
internal fun sessionObserver(origin: String, client: okhttp3.OkHttpClient,
    challenge: PendingChallenge?, reconnect: Boolean = true, callback: (SessionEvent) -> Unit): AutoCloseable {
    val options = IO.Options().apply {
        forceNew = true
        multiplex = false
        transports = arrayOf("websocket")
        reconnection = reconnect
        reconnectionAttempts = 5
        reconnectionDelay = 1000
        reconnectionDelayMax = 10000
        timeout = 15000
        extraHeaders = mapOf("User-Agent" to listOf(NATIVE_AGENT))
        callFactory = client
        webSocketFactory = client
    }
    val socket = IO.socket(URI.create(origin), options)
    fun approval(value: Any?) {
        val state = (value as? JSONObject)?.optString("state")
        when (state) {
            "approved" -> callback(SessionEvent.APPROVED)
            "rejected", "denied" -> callback(SessionEvent.REJECTED)
            // A failed watch is not a denial. The original challenge can still be checked over HTTPS.
            "expired" -> callback(SessionEvent.EXPIRED)
        }
    }
    socket.on(Socket.EVENT_CONNECT) {
        callback(SessionEvent.CONNECTED)
        if (challenge?.kind == ChallengeKind.APPROVAL) {
            socket.emit("auth:approval-watch", JSONObject().put("challenge", challenge.value),
                Ack { args -> approval(args.firstOrNull()) })
        }
    }
    socket.on(Socket.EVENT_DISCONNECT) { callback(SessionEvent.DISCONNECTED) }
    socket.on(Socket.EVENT_CONNECT_ERROR) { callback(SessionEvent.DISCONNECTED) }
    socket.on("permissions:changed") { callback(SessionEvent.PERMISSIONS_CHANGED) }
    socket.on("auth:session-replaced") { callback(SessionEvent.REVOKED) }
    socket.on("auth:approval-state") { args -> approval(args.firstOrNull()) }
    socket.on("notification:new") { args ->
        val category = (args.firstOrNull() as? JSONObject)?.optString("category")
        if (category in NOTICE_CATEGORIES) callback(SessionEvent.IMPORTANT_NOTIFICATION)
        else if (category.isNullOrEmpty()) callback(SessionEvent.INBOX_REFRESH)
    }
    socket.on("notifications:refresh") { callback(SessionEvent.INBOX_REFRESH) }
    socket.connect()
    return AutoCloseable { socket.off(); socket.disconnect(); socket.close() }
}
