package com.ismd5.agent

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import rikka.shizuku.Shizuku

/** Pairing identity stays in Android Keystore and is never included in config export. */
object EmbeddedAdb {
    @Volatile private var bridge:android.os.IBinder?=null
    @Volatile var attached=false
    fun received(binder:android.os.IBinder) {bridge=binder;attached=true}
    fun stop() {
        val current=bridge
        bridge=null;attached=false
        if(current!=null) runCatching {moe.shizuku.server.IShizukuService.Stub.asInterface(current).exit()}
    }
    private val busy=AtomicBoolean(false)
    private val worker=Executors.newSingleThreadExecutor()
    private fun manager():AbsAdbConnectionManager {
        val alias="agent-local-adb-v1"
        val store=KeyStore.getInstance("AndroidKeyStore").apply {load(null)}
        if(!store.containsAlias(alias)) {
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA,"AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512,KeyProperties.DIGEST_SHA1)
                    .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1,KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_PKCS1).build())
            }.generateKeyPair()
        }
        val privateKey=store.getKey(alias,null) as PrivateKey
        val certificate=store.getCertificate(alias)
        return object:AbsAdbConnectionManager() {
            override fun getPrivateKey():PrivateKey=privateKey
            override fun getCertificate():Certificate=certificate
            override fun getDeviceName()="Android Agent"
            override fun close() {disconnect()}
        }.apply {setApi(Build.VERSION.SDK_INT);setHostAddress("127.0.0.1");setTimeout(10,TimeUnit.SECONDS)}
    }
    fun pair(context:Context,port:Int,code:String,done:(Boolean)->Unit) {
        require(port in 1..65535 && Regex("[0-9]{6}").matches(code))
        run(context,done) {m->check(m.pair("127.0.0.1",port,code))}
    }
    fun start(context:Context,port:Int?,valid:()->Boolean={true},done:(Boolean)->Unit) {
        run(context,done) {m->
            check(valid()) {"PAIR_CANCELLED"}
            check(context.applicationInfo.uid/100000==0) {"PRIMARY_USER_REQUIRED"}
            val prefs=AgentControlPrefs(context)
            check(prefs.control && prefs.mode==ControlMode.EMBEDDED)
            if(attached && runCatching {Shizuku.pingBinder()}.getOrDefault(false)) return@run
            // mDNS supplies only the local service port; the transport always connects to loopback.
            val discovered=port ?: LocalAdbDiscovery.find(context,8000)
            check(valid() && m.connect("127.0.0.1",discovered))
            check(valid() && prefs.control && prefs.mode==ControlMode.EMBEDDED)
            val apk=context.applicationInfo.sourceDir
            require(!apk.contains("'") && !apk.contains("\n"))
            val command="CLASSPATH='$apk' /system/bin/app_process /system/bin com.ismd5.agent.EmbeddedShellMain >/dev/null 2>&1 </dev/null &"
            m.openStream("shell:$command").use {stream->stream.openInputStream().use {it.readBytes()}}
            val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(6)
            while(valid() && !attached && System.nanoTime()<deadline) Thread.sleep(60)
            check(valid() && attached && Shizuku.pingBinder())
        }
    }
    private fun run(context:Context,done:(Boolean)->Unit,task:(AbsAdbConnectionManager)->Unit) {
        if(!busy.compareAndSet(false,true)) {done(false);return}
        worker.execute {
            val success=runCatching {manager().use {task(it)}}.isSuccess
            busy.set(false)
            Handler(Looper.getMainLooper()).post {done(success)}
        }
    }
}
