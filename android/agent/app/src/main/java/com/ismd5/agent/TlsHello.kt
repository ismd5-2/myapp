package com.ismd5.agent

import java.io.ByteArrayOutputStream

/** Bounded parsing of public TLS handshake headers. Never decrypts TLS/application data. */
class TlsHello(private val server: Boolean = false) {
    data class Hello(val hostname: String = "", val version: String = "")
    private val records = ByteArrayOutputStream()
    private val handshake = ByteArrayOutputStream()
    private var done = false
    fun feed(bytes: ByteArray, length: Int): Hello? {
        if (done) return null
        if (records.size() + length > 32768) { done = true; return null }
        records.write(bytes, 0, length)
        return runCatching {
            var pending = records.toByteArray()
            while (pending.size >= 5) {
                if (pending[0].toInt() != 22) { done = true; return@runCatching null }
                val size = u16(pending, 3)
                require(size in 1..18432)
                if (pending.size < 5 + size) break
                require(handshake.size() + size <= 32768)
                handshake.write(pending, 5, size)
                pending = pending.copyOfRange(5 + size, pending.size)
            }
            records.reset(); records.write(pending)
            val data = handshake.toByteArray()
            if (data.size < 4) return@runCatching null
            val size = ((data[1].toInt() and 255) shl 16) or u16(data, 2)
            require(size <= 32764)
            if (data.size < size + 4) return@runCatching null
            done = true
            require(data[0].toInt() == if (server) 2 else 1)
            parse(data.copyOfRange(4, 4 + size))
        }.getOrElse { done = true; null }
    }
    private fun parse(data: ByteArray): Hello {
        val r = Reader(data)
        var version = r.u16()
        r.skip(32); r.skip(r.u8())
        if (server) r.skip(3) else { r.skip(r.u16()); r.skip(r.u8()) }
        var hostname = ""
        if (r.remaining() > 0) {
            val extensions = Reader(r.take(r.u16()))
            while (extensions.remaining() >= 4) {
                val type = extensions.u16()
                val value = Reader(extensions.take(extensions.u16()))
                if (type == 0 && !server) {
                    val names = Reader(value.take(value.u16()))
                    while (names.remaining() >= 3) {
                        val kind = names.u8(); val name = String(names.take(names.u16()), Charsets.US_ASCII)
                        if (kind == 0 && Regex("[a-zA-Z0-9.-]{1,253}").matches(name)) hostname = name.lowercase()
                    }
                }
                if (type == 43) {
                    if (server) version = value.u16()
                    else {
                        val versions = Reader(value.take(value.u8()))
                        while (versions.remaining() >= 2) {
                            val v = versions.u16(); if (v in 0x0301..0x0304) version = maxOf(version, v)
                        }
                    }
                }
            }
        }
        return Hello(hostname, when (version) { 0x0301 -> "TLS1.0"; 0x0302 -> "TLS1.1"; 0x0303 -> "TLS1.2"; 0x0304 -> "TLS1.3"; else -> "" })
    }
    private class Reader(private val bytes: ByteArray) {
        private var pos = 0
        fun remaining() = bytes.size - pos
        fun u8(): Int { require(remaining() >= 1); return bytes[pos++].toInt() and 255 }
        fun u16() = (u8() shl 8) or u8()
        fun skip(n: Int) { require(n >= 0 && remaining() >= n); pos += n }
        fun take(n: Int): ByteArray { val start = pos; skip(n); return bytes.copyOfRange(start, pos) }
    }
    companion object {
        private fun u16(b: ByteArray, p: Int) = ((b[p].toInt() and 255) shl 8) or (b[p + 1].toInt() and 255)
        fun dnsQuestion(packet: ByteArray, size: Int): String = runCatching {
            if (size < 13 || u16(packet, 4) == 0) return ""
            var pos = 12
            val parts = mutableListOf<String>()
            while (pos < size) {
                val n = packet[pos++].toInt() and 255
                if (n == 0) break
                require(n <= 63 && pos + n <= size && parts.size < 128)
                parts.add(String(packet, pos, n, Charsets.US_ASCII)); pos += n
            }
            parts.joinToString(".").lowercase().takeIf { Regex("[a-z0-9_.-]{1,253}").matches(it) } ?: ""
        }.getOrDefault("")
    }
}
