package com.ismd5.agent

import android.os.SystemClock

/**
 * Final on-device arbitration. Both workflow types can be configured, only one
 * can execute UI actions at a time; remote commands in flight also block local runs.
 */
object AutomationGate {
    private var owner: String? = null
    private var recording:String?=null
    @Synchronized fun recordBegin(id:String):Boolean {
        refresh()
        if(id.isBlank() || owner!=null || remoteInFlight>0) return false
        owner="recorder"
        recording=id
        return true
    }
    @Synchronized fun recordEnd(id:String) {
        if(owner=="recorder" && recording==id) {
            owner=null
            recording=null
        }
    }
    private var remoteUntilMs = 0L
    private var remoteInFlight = 0
    private var pendingEnd = false

    @Synchronized private fun refresh() {
        if(owner=="admin" && remoteInFlight==0 &&
            SystemClock.elapsedRealtime()>=remoteUntilMs) {
            owner=null;remoteUntilMs=0;pendingEnd=false
        }
    }
    @Synchronized fun localAcquire():Boolean {
        refresh()
        if(owner!=null || remoteInFlight>0) return false
        owner="local"
        return true
    }
    @Synchronized fun localRelease() {if(owner=="local") owner=null}
    @Synchronized fun adminBegin():Boolean {
        refresh()
        if(owner!=null) return false
        owner="admin"
        pendingEnd=false
        remoteUntilMs=SystemClock.elapsedRealtime()+10*60_000L
        return true
    }
    @Synchronized fun adminRenew():Boolean {
        refresh()
        if(owner!="admin") return false
        remoteUntilMs=SystemClock.elapsedRealtime()+10*60_000L
        return true
    }
    @Synchronized fun adminEnd() {
        if(owner=="admin") {
            if(remoteInFlight>0) pendingEnd=true
            else {owner=null;remoteUntilMs=0;pendingEnd=false}
        }
    }
    @Synchronized fun remoteEnter(recordId:String?=null):Boolean {
        refresh()
        if(owner=="local" || recordId!=recording) return false
        remoteInFlight++
        if(owner=="admin") remoteUntilMs=SystemClock.elapsedRealtime()+10*60_000L
        return true
    }
    @Synchronized fun remoteExit() {
        if(remoteInFlight>0) remoteInFlight--
        if(remoteInFlight==0 && pendingEnd && owner=="admin") {
            owner=null;remoteUntilMs=0;pendingEnd=false
        }
    }
    @Synchronized fun current():String {
        refresh()
        return owner ?: if(remoteInFlight>0) "admin" else "idle"
    }
    @Synchronized fun reset() {
        owner=null;recording=null;remoteUntilMs=0;remoteInFlight=0;pendingEnd=false
    }
}
