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

/** Pairing identity is encrypted with a Keystore wrapping key and excluded from config export. */
object EmbeddedAdb {
    @Volatile private var bridge:android.os.IBinder?=null
    @Volatile var attached=false; private set
    @Volatile private var uiControl:IUiShell?=null
    @Synchronized fun received(binder:android.os.IBinder, controlBinder:android.os.IBinder, token:String?=null) {
        check(token==null || acceptsStart(token)) {"ADB_START_CANCELLED"}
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
    @Volatile private var startup:String?=null
    internal fun acceptsStart(token:String?)=token!=null && token==startup
    @Synchronized fun stop() {
        startup=null
        val current=bridge
        bridge=null;uiControl=null;attached=false
        if(current!=null) runCatching {moe.shizuku.server.IShizukuService.Stub.asInterface(current).exit()}
    }
    private val busy=AtomicBoolean(false)
    fun isBusy()=busy.get()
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
    @Volatile var lastStartFailure=AdbStartFailure.UNKNOWN;private set
    fun start(context:Context,port:Int?,valid:()->Boolean={true},done:(Boolean)->Unit) {
        var stage=AdbStartFailure.Stage.DISCOVERY
        run(context,{ok->if(ok) lastStartFailure=AdbStartFailure.UNKNOWN;done(ok)},
            {error->lastStartFailure=AdbStartFailure.from(error,stage);done(false)}) {m->
            check(valid()) {"PAIR_CANCELLED"}
            check(context.applicationInfo.uid/100000==0) {"PRIMARY_USER_REQUIRED"}
            val prefs=AgentControlPrefs(context)
            check(prefs.control && prefs.mode==ControlMode.EMBEDDED)
            if(control()!=null) return@run
            val token=java.util.UUID.randomUUID().toString()
            startup=token
            val active={valid() && startup==token && prefs.control && prefs.mode==ControlMode.EMBEDDED}
            var launchStream:io.github.muntashirakon.adb.AdbStream?=null
            try {
                // Reuse the saved identity and discover CONNECT; pairing is an explicit separate action.
                AdbStartup.start(
                    discover={port ?: LocalAdbDiscovery.find(context,8000)},
                    connect={discovered->
                        m.disconnect()
                        check(m.connect("127.0.0.1",discovered)) {"ADB_CONNECT_FAILED"}
                    },
                    launch={
                        check(active()) {"ADB_START_CANCELLED"}
                        val apk=context.applicationInfo.sourceDir
                        require(!apk.contains("'") && !apk.contains("\n"))
                        launchStream=AdbLaunch.open({destination->m.openStream(destination)},apk,token,valid=active)
                    },
                    ready={control()!=null},
                    valid=active,stage={stage=it})
            } finally {
                if(startup==token) startup=null
                // Cleanup cannot turn a verified successful handoff into a launch failure.
                runCatching {launchStream?.close()}
            }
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
