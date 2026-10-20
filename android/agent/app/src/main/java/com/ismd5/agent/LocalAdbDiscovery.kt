package com.ismd5.agent

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper
import java.io.Closeable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/** Watches advertised ADB services on this device; never scans neighboring devices or arbitrary ports. */
object LocalAdbDiscovery {
    internal fun local(info:NsdServiceInfo):Boolean=runCatching {
        val host=info.host ?: return@runCatching false
        info.port in 1..65535 && (host.isLoopbackAddress ||
            java.net.NetworkInterface.getNetworkInterfaces().toList().any {it.inetAddresses.toList().any {address->address==host}})
    }.getOrDefault(false)

    fun watch(context:Context,pairing:Boolean,onPort:(Int?)->Unit):Closeable {
        val manager=context.getSystemService(NsdManager::class.java)
        val main=Handler(Looper.getMainLooper());val closed=AtomicBoolean(false)
        val queue=java.util.ArrayDeque<Pair<NsdServiceInfo,Long>>()
        val seen=mutableMapOf<String,Long>();val ports=linkedMapOf<String,Int>()
        var generation=0L;var resolving=false;var registered=false;var retries=0;var published:Int?=null
        fun publish() {
            val port=ports.values.firstOrNull()
            if(port!=published) {published=port;onPort(port)}
        }
        fun next() {
            if(closed.get() || resolving || queue.isEmpty()) return
            val (info,version)=queue.removeFirst()
            if(seen[info.serviceName]!=version) {next();return}
            resolving=true
            val listener=object:NsdManager.ResolveListener {
                override fun onResolveFailed(service:NsdServiceInfo,code:Int) {main.post {resolving=false;next()}}
                override fun onServiceResolved(service:NsdServiceInfo) {main.post {
                    resolving=false
                    if(!closed.get() && seen[info.serviceName]==version && local(service)) {
                        ports[info.serviceName]=service.port;publish()
                    }
                    next()
                }}
            }
            runCatching {manager.resolveService(info,listener)}.onFailure {resolving=false;next()}
        }
        lateinit var discovery:NsdManager.DiscoveryListener
        fun start() {
            if(closed.get()) return
            runCatching {
                registered=true
                manager.discoverServices(if(pairing) "_adb-tls-pairing._tcp." else "_adb-tls-connect._tcp.",NsdManager.PROTOCOL_DNS_SD,discovery)
            }.onFailure {
                registered=false
                if(retries++<3) main.postDelayed({start()},1000)
            }
        }
        discovery=object:NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(type:String) {}
            override fun onDiscoveryStopped(type:String) {}
            override fun onStartDiscoveryFailed(type:String,code:Int) {main.post {
                if(registered) runCatching {manager.stopServiceDiscovery(discovery)}
                registered=false
                if(!closed.get() && retries++<3) main.postDelayed({start()},1000)
            }}
            override fun onStopDiscoveryFailed(type:String,code:Int) {}
            override fun onServiceLost(info:NsdServiceInfo) {main.post {
                if(!closed.get()) {seen.remove(info.serviceName);ports.remove(info.serviceName);publish()}
            }}
            override fun onServiceFound(info:NsdServiceInfo) {main.post {
                if(closed.get() || queue.size>=32 || seen.size>=64 && !seen.containsKey(info.serviceName)) return@post
                val version=++generation;seen[info.serviceName]=version
                // A re-advertised service may have a new port. Never offer a cached port while resolving.
                ports.remove(info.serviceName);publish()
                queue.addLast(info to version);next()
            }}
        }
        main.post {start()}
        return Closeable {
            if(closed.compareAndSet(false,true)) main.post {
                main.removeCallbacksAndMessages(null)
                if(registered) runCatching {manager.stopServiceDiscovery(discovery)}
                registered=false;queue.clear();seen.clear();ports.clear()
            }
        }
    }
    fun find(context:Context,timeoutMs:Long,pairing:Boolean=false):Int {
        check(Looper.myLooper()!=Looper.getMainLooper())
        val done=CountDownLatch(1);val port=AtomicInteger(0)
        val watcher=watch(context,pairing) {value->if(value!=null && port.compareAndSet(0,value)) done.countDown()}
        try {done.await(timeoutMs,TimeUnit.MILLISECONDS)} finally {watcher.close()}
        return port.get().also {check(it>0) {"ADB_DISCOVERY_FAILED"}}
    }
}
