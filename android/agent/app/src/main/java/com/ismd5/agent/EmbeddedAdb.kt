package com.ismd5.agent

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import rikka.shizuku.Shizuku

/** Pairing identity is encrypted with a Keystore wrapping key and excluded from config export. */
object EmbeddedAdb {
    @Volatile private var bridge:android.os.IBinder?=null
    @Volatile var attached=false; private set
    @Volatile private var uiControl:IUiShell?=null
    fun received(binder:android.os.IBinder, controlBinder:android.os.IBinder) {
        val control=IUiShell.Stub.asInterface(controlBinder)
        check(binder.isBinderAlive && controlBinder.isBinderAlive && control.shellUid()==2000) {"ADB_SHELL_REQUIRED"}
        val died=android.os.IBinder.DeathRecipient {
            if(bridge===binder) {attached=false;uiControl=null;bridge=null}
        }
        binder.linkToDeath(died,0)
        controlBinder.linkToDeath(died,0)
        bridge=binder;uiControl=control;attached=true
    }
    fun control():IUiShell? {
        val current=uiControl
        return if(attached && bridge?.pingBinder()==true && current?.asBinder()?.pingBinder()==true) current else null
    }
    fun stop() {
        val current=bridge
        bridge=null;uiControl=null;attached=false
        if(current!=null) runCatching {moe.shizuku.server.IShizukuService.Stub.asInterface(current).exit()}
    }
    private val busy=AtomicBoolean(false)
    private val worker=Executors.newSingleThreadExecutor()
    private fun manager(context:Context):AbsAdbConnectionManager {
        val identity=AdbIdentity.load(context)
        val privateKey=identity.privateKey
        val certificate=identity.certificate
        return object:AbsAdbConnectionManager() {
            override fun getPrivateKey():PrivateKey=privateKey
            override fun getCertificate():Certificate=certificate
            override fun getDeviceName()="Android Agent"
            override fun close() {disconnect()}
        }.apply {setApi(Build.VERSION.SDK_INT);setHostAddress("127.0.0.1");setTimeout(10,TimeUnit.SECONDS)}
    }
    fun pair(context:Context,port:Int,code:String,done:(PairFailure?)->Unit) {
        require(port in 1..65535 && Regex("[0-9]{6}").matches(code))
        run(context,{ok->if(ok) done(null)},{error->done(PairFailure.from(error))}) {m->check(m.pair("127.0.0.1",port,code))}
    }
    fun start(context:Context,port:Int?,valid:()->Boolean={true},done:(Boolean)->Unit) {
        run(context,done) {m->
            check(valid()) {"PAIR_CANCELLED"}
            check(context.applicationInfo.uid/100000==0) {"PRIMARY_USER_REQUIRED"}
            val prefs=AgentControlPrefs(context)
            check(prefs.control && prefs.mode==ControlMode.EMBEDDED)
            if(control()!=null && runCatching {Shizuku.pingBinder()}.getOrDefault(false)) return@run
            // mDNS supplies only the local service port; the transport always connects to loopback.
            val discovered=port ?: LocalAdbDiscovery.find(context,8000)
            check(valid() && m.connect("127.0.0.1",discovered))
            check(valid() && prefs.control && prefs.mode==ControlMode.EMBEDDED)
            val apk=context.applicationInfo.sourceDir
            require(!apk.contains("'") && !apk.contains("\n"))
            val command="CLASSPATH='$apk' /system/bin/app_process /system/bin com.ismd5.agent.EmbeddedShellMain >/dev/null 2>&1 </dev/null &"
            m.openStream("shell:$command").use {stream->stream.openInputStream().use {it.readBytes()}}
            val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(6)
            while(valid() && control()==null && System.nanoTime()<deadline) Thread.sleep(60)
            check(valid() && control()!=null && Shizuku.pingBinder())
        }
    }
    private fun run(context:Context,done:(Boolean)->Unit,onFailure:((Throwable)->Unit)?=null,task:(AbsAdbConnectionManager)->Unit) {
        if(!busy.compareAndSet(false,true)) {if(onFailure!=null) onFailure(IllegalStateException("ADB_BUSY")) else done(false);return}
        worker.execute {
            val result=runCatching {manager(context).use {task(it)}}
            busy.set(false)
            Handler(Looper.getMainLooper()).post {
                val error=result.exceptionOrNull()
                if(error!=null && onFailure!=null) onFailure(error) else done(result.isSuccess)
            }
        }
    }
}
