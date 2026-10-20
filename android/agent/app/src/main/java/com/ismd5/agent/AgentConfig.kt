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

data class AgentConfig(val origin: String = "", val token: String = "", val targetPackage: String = "",
    val networkPackages: List<String> = emptyList(), val notificationPackages: List<String> = emptyList(), val notificationsEnabled: Boolean = false, val frameIntervalMs:Int = 1000, val controlMode:ControlMode = ControlMode.EMBEDDED) {
    fun effectiveNetworkPackages() = networkPackages.ifEmpty { listOfNotNull(targetPackage.takeIf { it.isNotBlank() }) }
    fun json() = JSONObject().put("format", "ismd5-agent-config").put("version", 3)
        .put("origin", origin).put("token", token).put("targetPackage", targetPackage)
        .put("networkPackages", org.json.JSONArray(networkPackages)).put("notificationPackages", org.json.JSONArray(notificationPackages))
        .put("notificationsEnabled", notificationsEnabled).put("frameIntervalMs",frameIntervalMs).put("controlMode",controlMode.name)
    fun validate(): AgentConfig {
        require(frameIntervalMs in listOf(500,1000,2000,3000,5000,10000))
        val uri = URI(origin)
        require(uri.scheme == "https" && !uri.host.isNullOrEmpty() && uri.userInfo == null &&
            (uri.path.isNullOrEmpty() || uri.path == "/") && uri.query == null && uri.fragment == null)
        require(Regex("[a-f0-9]{24}\\.[a-f0-9]{64}").matches(token))
        require(targetPackage.isEmpty() || validPackage(targetPackage))
        require(networkPackages.size <= 50 && notificationPackages.size <= 50)
        require((networkPackages + notificationPackages).all { validPackage(it) })
        return this
    }
    companion object {
        fun validPackage(pkg: String) = pkg.length <= 255 && Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+").matches(pkg)
        fun parse(text: String, strict: Boolean = true): AgentConfig {
            require(text.toByteArray().size <= 65536)
            val json = JSONObject(text); val version = json.optInt("version")
            require(json.optString("format") == "ismd5-agent-config" && version in 1..3)
            val fields = setOf("format", "version", "origin", "token", "targetPackage") + if (version >= 2) setOf("networkPackages", "notificationPackages", "notificationsEnabled") else emptySet()
            val allowed=fields + if(version==3) setOf("frameIntervalMs","controlMode") else emptySet()
            require(json.keys().asSequence().all { it in allowed })
            for (key in listOf("origin", "token", "targetPackage")) require(json.get(key) is String)
            fun packages(key: String): List<String> {
                if (version == 1) return emptyList()
                val values = json.getJSONArray(key); require(values.length() <= 50)
                return (0 until values.length()).map { require(values.get(it) is String); values.getString(it).also { pkg -> require(validPackage(pkg)) } }.distinct()
            }
            if (version >= 2) require(json.get("notificationsEnabled") is Boolean)
            val config = AgentConfig(json.getString("origin"), json.getString("token"), json.getString("targetPackage"),
                packages("networkPackages"), packages("notificationPackages"), version >= 2 && json.getBoolean("notificationsEnabled"),if(version==3) json.getInt("frameIntervalMs") else 1000,if(version==3) ControlMode.valueOf(json.getString("controlMode")) else ControlMode.EMBEDDED)
            if(version==3) require(json.get("frameIntervalMs") is Int)
            require(config.frameIntervalMs in listOf(500,1000,2000,3000,5000,10000))
            require(config.origin.length <= 2048 && config.token.length <= 128 && config.targetPackage.length <= 255)
            return if (strict) config.validate() else config
        }
    }
}

/** Only ciphertext is written to app-private preferences; the key never leaves Android Keystore. */
class AgentConfigStore(private val context: Context) {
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
        AgentControlPrefs(context).frameIntervalMs=config.frameIntervalMs
        AgentControlPrefs(context).mode=config.controlMode
        NotificationRelay.configure(config)
    }
    fun load(): AgentConfig {
        val encoded = prefs.getString("ciphertext", null) ?: return AgentConfig()
        val data = Base64.decode(encoded, Base64.NO_WRAP)
        require(data.size in 29..70000)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12))) }
        return AgentConfig.parse(String(cipher.doFinal(data.copyOfRange(12, data.size)), Charsets.UTF_8), false)
    }
}
