package com.ismd5.core

import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody

private const val CHUNK = 768 * 1024
private const val MAX_IMAGE = 10 * 1024 * 1024

// Only the authenticated ticket endpoints may receive files. The transport shares
// the session's HTTPS-only client, cookie scope, timeouts and no-redirect policy.
internal class TicketTransport(private val base: HttpUrl, private val client: OkHttpClient, private val cookies: SessionCookies) {
    private fun root(staff: Boolean) = if (staff) "/api/admin/support" else "/api/support"
    private fun builder(path: String) = Request.Builder().url(base.newBuilder().encodedPath(path).build())
        .header("Cache-Control", "no-store").header("User-Agent", NATIVE_AGENT)

    fun read(thread: SupportThread, image: TicketImage): ByteArray {
        require(objectId.matches(thread.id) && objectId.matches(image.id) &&
            thread.messages.any { image in it.images && (thread.staff || it.kind != "note") })
        val req = builder(root(thread.staff) + "/tickets/" + thread.id + "/attachments/" + image.id).build()
        return client.newCall(req).execute().use { res ->
            if (res.code != 200) throw HttpFailure(res.code)
            val body = res.body ?: throw ProtocolFailure()
            val mime = body.contentType()?.let { it.type + "/" + it.subtype }
            if (mime !in setOf("image/jpeg", "image/png", "image/webp") || body.contentLength() > MAX_IMAGE ||
                body.source().request(MAX_IMAGE + 1L)) throw ProtocolFailure()
            body.bytes()
        }
    }

    private fun send(path: String, bytes: ByteArray, offset: Int?, count: Int): JsonObject {
        val builder = builder(path).header("X-CSRF-Token", cookies.csrf() ?: throw ProtocolFailure())
            .header("Accept", "application/json")
        if (offset == null) builder.header("X-Support-Filename", "image.jpg")
            .post(bytes.toRequestBody("image/jpeg".toMediaType()))
        else builder.header("X-Support-Upload-Offset", offset.toString()).patch(
            bytes.toRequestBody("application/octet-stream".toMediaType(), offset, count))
        return client.newCall(builder.build()).execute().use { res ->
            val body = res.body ?: throw ProtocolFailure()
            if (body.contentType()?.subtype != "json" || body.source().request(65537)) throw ProtocolFailure()
            envelope(res.code, body.string())
        }
    }

    fun upload(api: NativeApi, staff: Boolean, bytes: ByteArray): String {
        require(bytes.size in 3..MAX_IMAGE && bytes[0] == (-1).toByte() && bytes[1] == (-40).toByte())
        val path = root(staff) + "/attachments"
        if (bytes.size <= CHUNK) return send(path, bytes, null, bytes.size).id()
        val id = api.request("$path/chunks", buildJsonObject {
            put("size", bytes.size); put("mime", "image/jpeg"); put("name", "image.jpg")
        }).id()
        var offset = 0
        while (offset < bytes.size) {
            val count = minOf(CHUNK, bytes.size - offset)
            val out = send("$path/chunks/$id", bytes, offset, count)
            offset += count
            if (offset == bytes.size) {
                if (!out.flag("complete") || out.id() != id) throw ProtocolFailure()
            } else if (out.flag("complete") || out.number("offset") != offset.toLong()) throw ProtocolFailure()
        }
        return id
    }
}
