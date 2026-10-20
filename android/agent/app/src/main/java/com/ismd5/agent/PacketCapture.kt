package com.ismd5.agent

import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Classic PCAP, link type RAW (101), original IP packets in both directions. */
class PacketCapture(file: File, private val limit: Long = 10L * 1024 * 1024) : Closeable {
    private val output = FileOutputStream(file).buffered(65536)
    private var size = 24L
    var full = false; private set
    init {
        output.write(ByteBuffer.allocate(24).order(ByteOrder.LITTLE_ENDIAN).putInt(0xa1b2c3d4.toInt())
            .putShort(2).putShort(4).putInt(0).putInt(0).putInt(65535).putInt(101).array())
    }
    @Synchronized fun packet(bytes: ByteArray, length: Int) {
        if (full) return
        if (size + length + 16 > limit) { full = true; output.flush(); return }
        val now = System.currentTimeMillis()
        output.write(ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN).putInt((now / 1000).toInt())
            .putInt(((now % 1000) * 1000).toInt()).putInt(length).putInt(length).array())
        output.write(bytes, 0, length); size += 16 + length
    }
    @Synchronized override fun close() { output.close() }
}
