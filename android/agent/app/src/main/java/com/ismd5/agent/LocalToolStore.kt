package com.ismd5.agent

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** App-private Android Keystore AES-GCM store: request headers/tokens never leave the device. */
class LocalToolStore(private val context: Context, private val name: String) {
    init { require(name in setOf("api", "scripts", "environment", "history", "websocket", "oauth2")) }
    private val alias = "ismd5-agent-local-$name-v1"
    private val prefs = context.getSharedPreferences(alias, Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun read(): JSONArray {
        val raw = prefs.getString("ciphertext", null) ?: return JSONArray()
        val bytes = Base64.decode(raw, Base64.NO_WRAP)
        require(bytes.size in 29..200000) {"INVALID_STORAGE"}
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0,12)))
        }
        return JSONArray(String(cipher.doFinal(bytes.copyOfRange(12,bytes.size)),Charsets.UTF_8))
    }
    fun save(items: JSONArray) {
        require(items.length()<=50 && items.toString().toByteArray().size<=150000) {"STORAGE_LIMIT"}
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {init(Cipher.ENCRYPT_MODE,key())}
        val bytes = cipher.iv + cipher.doFinal(items.toString().toByteArray(Charsets.UTF_8))
        check(prefs.edit().putString("ciphertext",Base64.encodeToString(bytes,Base64.NO_WRAP)).commit())
    }
    fun names(): List<String> {
        val arr = read()
        return (0 until arr.length()).map {arr.getJSONObject(it).getString("name")}
    }
    fun get(name: String): JSONObject? {
        val arr=read()
        return (0 until arr.length()).map {arr.getJSONObject(it)}
            .firstOrNull {it.optString("name")==name}
    }
    fun put(value: JSONObject) {
        val name = value.getString("name")
        require(name.length in 1..80 && name.none {it=='\u0000'}) {"INVALID_NAME"}
        require(value.toString().toByteArray().size<=60000) {"STORAGE_LIMIT"}
        val arr=read()
        val next=JSONArray()
        for (i in 0 until arr.length()) {
            val current=arr.getJSONObject(i)
            if(current.optString("name")!=name) next.put(current)
        }
        next.put(value)
        save(next)
    }
    fun delete(name: String) {
        val arr=read();val next=JSONArray()
        for (i in 0 until arr.length()) {
            val row=arr.getJSONObject(i)
            if(row.optString("name")!=name) next.put(row)
        }
        save(next)
    }
}
