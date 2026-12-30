package com.ismd5.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import com.ismd5.core.SessionVault

// No-backup directory and non-exportable Android Keystore key; no credentials in preferences.
class AndroidSessionVault(context: Context) : SessionVault {
    private val app = context.applicationContext
    private val file = AtomicFile(File(context.noBackupFilesDir, "native-session-v1"))
    private val alias = "native.app.session.v1"
    private val aad = "native-app-session-v1".toByteArray(Charsets.US_ASCII)
    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create) { "Session key unavailable" }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build())
        }.generateKey()
    }
    @Synchronized override fun read(): ByteArray? = try { snapshot() } catch (_: Exception) { clear(); null }
    @Synchronized fun snapshot(): ByteArray? {
        if (!file.baseFile.exists()) return null
        return run {
            val data = file.openRead().use { input ->
                val buffer = ByteArray(16385)
                var size = 0
                while (size < buffer.size) {
                    val count = input.read(buffer, size, buffer.size - size)
                    if (count < 0) break
                    size += count
                }
                check(size in 30..16384)
                buffer.copyOf(size).also { buffer.fill(0) }
            }
            check(data[0] == 1.toByte())
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, data.copyOfRange(1, 13)))
            cipher.updateAAD(aad)
            try { cipher.doFinal(data, 13, data.size - 13) } finally { data.fill(0) }
        }
    }
    @Synchronized override fun write(value: ByteArray) {
        require(value.size in 1..8192)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        cipher.updateAAD(aad)
        check(cipher.iv.size == 12)
        val data = byteArrayOf(1) + cipher.iv + cipher.doFinal(value)
        val output = file.startWrite()
        try {
            output.write(data)
            file.finishWrite(output)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        } finally { data.fill(0) }
    }
    @Synchronized override fun clear() {
        DeviceInbox.disable(app)
        file.delete()
        try {
            KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
        } catch (_: Exception) { /* Missing/invalid key cannot restore a deleted session. */ }
    }
}
