package com.ismd5.agent

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class AgentConfig(val origin: String = "", val token: String = "", val targetPackage: String = "") {
    fun json() = JSONObject().put("format", "ismd5-agent-config").put("version", 1)
        .put("origin", origin).put("token", token).put("targetPackage", targetPackage)
    fun validate(): AgentConfig {
        val uri = URI(origin)
        require(uri.scheme == "https" && !uri.host.isNullOrEmpty() && uri.userInfo == null &&
            (uri.path.isNullOrEmpty() || uri.path == "/") && uri.query == null && uri.fragment == null)
        require(Regex("[a-f0-9]{24}\\.[a-f0-9]{64}").matches(token))
        require(targetPackage.isEmpty() || Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+").matches(targetPackage))
        return this
    }
    companion object {
        fun parse(text: String, strict: Boolean = true): AgentConfig {
            require(text.toByteArray().size <= 16384)
            val json = JSONObject(text)
            require(json.optString("format") == "ismd5-agent-config" && json.optInt("version") == 1)
            require(json.keys().asSequence().all { it in setOf("format", "version", "origin", "token", "targetPackage") })
            for (key in listOf("origin", "token", "targetPackage")) require(json.get(key) is String)
            val config = AgentConfig(json.getString("origin"), json.getString("token"), json.getString("targetPackage"))
            require(config.origin.length <= 2048 && config.token.length <= 128 && config.targetPackage.length <= 255)
            return if (strict) config.validate() else config
        }
    }
}

/** Only ciphertext is written to app-private preferences; the key never leaves Android Keystore. */
class AgentConfigStore(context: Context) {
    private val prefs = context.getSharedPreferences("connection_v1", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("agent-config-v1", null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("agent-config-v1", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun save(config: AgentConfig) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val encrypted = cipher.iv + cipher.doFinal(config.json().toString().toByteArray(Charsets.UTF_8))
        check(prefs.edit().putString("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit())
    }
    fun load(): AgentConfig {
        val encoded = prefs.getString("ciphertext", null) ?: return AgentConfig()
        val data = Base64.decode(encoded, Base64.NO_WRAP)
        require(data.size in 29..20000)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12))) }
        return AgentConfig.parse(String(cipher.doFinal(data.copyOfRange(12, data.size)), Charsets.UTF_8), false)
    }
}
