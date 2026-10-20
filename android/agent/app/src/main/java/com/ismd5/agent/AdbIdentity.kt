package com.ismd5.agent

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Date
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** ADB/Conscrypt require software RSA operations. Only the wrapping AES key lives in Keystore. */
internal object AdbIdentity {
    data class Identity(val privateKey:PrivateKey,val certificate:X509Certificate)
    private val aad="agent-adb-identity-v2".toByteArray(Charsets.UTF_8)
    internal fun generate():Identity {
        val keys=KeyPairGenerator.getInstance("RSA").apply {initialize(2048)}.generateKeyPair()
        val name=X500Name("CN=Android Agent")
        val certificate=JcaX509v3CertificateBuilder(name,BigInteger.ONE,Date(0),Date(2461449600000L),name,keys.public)
            .build(JcaContentSignerBuilder("SHA256withRSA").build(keys.private))
        return Identity(keys.private,CertificateFactory.getInstance("X.509")
            .generateCertificate(ByteArrayInputStream(certificate.encoded)) as X509Certificate)
    }
    internal fun encrypt(identity:Identity,key:SecretKey):ByteArray {
        val plain=JSONObject().put("key",Base64.encodeToString(identity.privateKey.encoded,Base64.NO_WRAP))
            .put("cert",Base64.encodeToString(identity.certificate.encoded,Base64.NO_WRAP)).toString().toByteArray(Charsets.UTF_8)
        return try {
            val cipher=Cipher.getInstance("AES/GCM/NoPadding").apply {init(Cipher.ENCRYPT_MODE,key);updateAAD(aad)}
            cipher.iv+cipher.doFinal(plain)
        } finally {plain.fill(0)}
    }
    internal fun decrypt(data:ByteArray,key:SecretKey):Identity {
        require(data.size in 29..16384)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,data.copyOfRange(0,12)));updateAAD(aad)
        }
        val plain=cipher.doFinal(data,12,data.size-12)
        return try {
            val json=JSONObject(String(plain,Charsets.UTF_8))
            val encoded=Base64.decode(json.getString("key"),Base64.NO_WRAP)
            val privateKey=try {KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(encoded))}
                finally {encoded.fill(0)}
            val cert=CertificateFactory.getInstance("X.509").generateCertificate(
                ByteArrayInputStream(Base64.decode(json.getString("cert"),Base64.NO_WRAP))) as X509Certificate
            Identity(privateKey,cert)
        } finally {plain.fill(0)}
    }
    @Synchronized fun load(context:Context):Identity {
        val store=KeyStore.getInstance("AndroidKeyStore").apply {load(null)}
        val alias="agent-adb-wrap-v2"
        val key=(store.getKey(alias,null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
        val file=AtomicFile(File(context.noBackupFilesDir,"adb_identity_v2"))
        if(file.baseFile.exists()) return decrypt(file.readFully(),key)
        val identity=generate();val data=encrypt(identity,key)
        val output=file.startWrite()
        try {output.write(data);file.finishWrite(output)}
        catch(error:Exception) {file.failWrite(output);throw error}
        return identity
    }
}
