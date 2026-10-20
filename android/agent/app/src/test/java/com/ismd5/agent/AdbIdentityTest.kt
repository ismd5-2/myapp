package com.ismd5.agent

import java.net.InetAddress
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.net.ssl.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
class AdbIdentityTest {
    @Test fun identitySurvivesEncryptedReloadAndRejectsTampering() {
        val identity=AdbIdentity.generate()
        val key=KeyGenerator.getInstance("AES").apply {init(256)}.generateKey()
        val encrypted=AdbIdentity.encrypt(identity,key)
        assertFalse(String(encrypted,Charsets.ISO_8859_1).contains("PRIVATE KEY"))
        val restored=AdbIdentity.decrypt(encrypted,key)
        assertArrayEquals(identity.privateKey.encoded,restored.privateKey.encoded)
        assertArrayEquals(identity.certificate.encoded,restored.certificate.encoded)
        val challenge=ByteArray(20) {it.toByte()}
        val signer=Class.forName("io.github.muntashirakon.adb.AndroidPubkey")
            .getDeclaredMethod("adbAuthSign",PrivateKey::class.java,ByteArray::class.java).apply {isAccessible=true}
        val signed=signer.invoke(null,restored.privateKey,challenge) as ByteArray
        assertEquals(256,signed.size)
        val raw=javax.crypto.Cipher.getInstance("RSA/ECB/NoPadding").apply {
            init(javax.crypto.Cipher.DECRYPT_MODE,restored.certificate.publicKey)
        }.doFinal(signed)
        assertArrayEquals(challenge,raw.takeLast(20).toByteArray())
        encrypted[encrypted.lastIndex]=(encrypted.last().toInt() xor 1).toByte()
        try {AdbIdentity.decrypt(encrypted,key);fail("Authenticated ciphertext must reject changes")}
        catch(expected:java.security.GeneralSecurityException) {}
    }

    @Test fun restoredIdentityCompletesLibAdbMutualTlsAndExportsMatchingBinding() {
        val key=KeyGenerator.getInstance("AES").apply {init(256)}.generateKey()
        val identity=AdbIdentity.decrypt(AdbIdentity.encrypt(AdbIdentity.generate(),key),key)
        val serverIdentity=AdbIdentity.generate()
        // Pin the generated peer certificate directly: platform PKIX is not the ADB pairing server.
        val trust=object:X509TrustManager {
            private fun verify(chain:Array<out X509Certificate>) {
                if(chain.size!=1 || !chain[0].encoded.contentEquals(identity.certificate.encoded))
                    throw java.security.cert.CertificateException("Unexpected test client identity")
                chain[0].checkValidity();chain[0].verify(identity.certificate.publicKey)
            }
            override fun checkClientTrusted(chain:Array<out X509Certificate>,auth:String) {verify(chain)}
            override fun checkServerTrusted(chain:Array<out X509Certificate>,auth:String) {verify(chain)}
            override fun getAcceptedIssuers()=arrayOf(identity.certificate)
        }
        val manager=object:X509ExtendedKeyManager() {
            override fun getClientAliases(type:String?,issuers:Array<out Principal>?)=arrayOf("test")
            override fun chooseClientAlias(types:Array<out String>?,issuers:Array<out Principal>?,socket:java.net.Socket?)="test"
            override fun getServerAliases(type:String?,issuers:Array<out Principal>?)=arrayOf("test")
            override fun chooseServerAlias(type:String?,issuers:Array<out Principal>?,socket:java.net.Socket?)=if(type=="RSA") "test" else null
            override fun getCertificateChain(alias:String?)=arrayOf(serverIdentity.certificate)
            override fun getPrivateKey(alias:String?):PrivateKey=serverIdentity.privateKey
        }
        val provider=org.conscrypt.Conscrypt.newProvider()
        val serverContext=SSLContext.getInstance("TLSv1.3",provider).apply {
            init(arrayOf(manager),arrayOf(trust),null)
        }
        val socket=serverContext.serverSocketFactory.createServerSocket(0,1,InetAddress.getByName("127.0.0.1")) as SSLServerSocket
        socket.soTimeout=8000;socket.needClientAuth=true;socket.enabledProtocols=arrayOf("TLSv1.3")
        val worker=Executors.newSingleThreadExecutor()
        try {
            val remote=worker.submit<ByteArray> {
                (socket.accept() as SSLSocket).use {
                    it.soTimeout=8000;it.startHandshake()
                    assertArrayEquals(identity.certificate.encoded,it.session.peerCertificates[0].encoded)
                    val exported=org.conscrypt.Conscrypt.exportKeyingMaterial(it,"adb-label\u0000",null,64)
                    assertEquals(42,it.inputStream.read());it.outputStream.write(43)
                    exported
                }
            }
            // Use the dependency's actual provider/key manager, not a substitute client.
            val cls=Class.forName("io.github.muntashirakon.adb.SslUtils")
            val keyType=Class.forName("io.github.muntashirakon.adb.KeyPair")
            val constructor=keyType.getDeclaredConstructor(PrivateKey::class.java,java.security.cert.Certificate::class.java).apply {isAccessible=true}
            val method=cls.getDeclaredMethod("getSslContext",keyType).apply {isAccessible=true}
            val context=method.invoke(null,constructor.newInstance(identity.privateKey,identity.certificate)) as SSLContext
            try { (context.socketFactory.createSocket("127.0.0.1",socket.localPort) as SSLSocket).use {
                it.soTimeout=8000;it.startHandshake()
                assertEquals("TLSv1.3",it.session.protocol)
                val exported=org.conscrypt.Conscrypt.exportKeyingMaterial(it,"adb-label\u0000",null,64)
                it.outputStream.write(42);assertEquals(43,it.inputStream.read())
                assertArrayEquals(exported,remote.get(10,TimeUnit.SECONDS))
            } } catch(error:Exception) {
                try {remote.get(10,TimeUnit.SECONDS)} catch(peer:Exception) {error.addSuppressed(peer)}
                throw error
            }
        } finally {socket.close();worker.shutdownNow()}
    }

    @Test fun failureClassificationDoesNotBlameEveryFailureOnCode() {
        assertEquals(PairFailure.PORT,PairFailure.from(java.net.ConnectException("private value")))
        assertEquals(PairFailure.TIMEOUT,PairFailure.from(java.net.SocketTimeoutException("private value")))
        val tls=javax.net.ssl.SSLHandshakeException("private value")
        tls.addSuppressed(NullPointerException("library cleanup"))
        assertEquals(PairFailure.TLS,PairFailure.from(tls))
        assertEquals(PairFailure.KEY,PairFailure.from(java.security.InvalidKeyException("private value")))
        assertEquals(PairFailure.PROTOCOL,PairFailure.from(java.io.EOFException()))
        assertEquals(PairFailure.UNKNOWN,PairFailure.from(IllegalStateException("private value")))
        assertEquals(PairFailure.BUSY,PairFailure.from(IllegalStateException("ADB_BUSY")))
    }
}
