package com.ismd5.agent

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

object LocalAdbDiscovery {
    fun find(context:Context,timeoutMs:Long,pairing:Boolean=false):Int {
        val manager=context.getSystemService(NsdManager::class.java)
        val done=CountDownLatch(1);val port=AtomicInteger(0);val resolving=AtomicBoolean(false);val closed=AtomicBoolean(false)
        val discovery=object:NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(type:String) {}
            override fun onDiscoveryStopped(type:String) {}
            override fun onStartDiscoveryFailed(type:String,code:Int) {done.countDown()}
            override fun onStopDiscoveryFailed(type:String,code:Int) {}
            override fun onServiceLost(info:NsdServiceInfo) {}
            override fun onServiceFound(info:NsdServiceInfo) {
                if(closed.get() || !resolving.compareAndSet(false,true)) return
                manager.resolveService(info,object:NsdManager.ResolveListener {
                    override fun onResolveFailed(info:NsdServiceInfo,code:Int) {resolving.set(false)}
                    override fun onServiceResolved(info:NsdServiceInfo) {
                        // Accept only addresses assigned to this device, never a neighboring ADB daemon.
                        val local=runCatching {java.net.NetworkInterface.getNetworkInterfaces().toList().flatMap {it.inetAddresses.toList()}.any {it==info.host}}.getOrDefault(false)
                        if(!closed.get() && local && info.port in 1..65535) {port.compareAndSet(0,info.port);done.countDown()}
                        resolving.set(false)
                    }
                })
            }
        }
        try {manager.discoverServices(if(pairing) "_adb-tls-pairing._tcp." else "_adb-tls-connect._tcp.",NsdManager.PROTOCOL_DNS_SD,discovery);done.await(timeoutMs,TimeUnit.MILLISECONDS)}
        finally {closed.set(true);runCatching {manager.stopServiceDiscovery(discovery)}}
        return port.get().also {check(it>0) {"ADB_DISCOVERY_FAILED"}}
    }
}
