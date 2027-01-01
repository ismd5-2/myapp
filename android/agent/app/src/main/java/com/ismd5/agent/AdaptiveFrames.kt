package com.ismd5.agent

/** At most one unsolicited frame awaiting display. A late acknowledgement cannot unlock a later frame. */
internal class AdaptiveFrames {
    private val widths=intArrayOf(240,320,420,480,640)
    private val intervals=intArrayOf(850,500,280,160,100)
    private var level=2
    private var stable=0
    private var seq=0L
    private var pending=false
    private var sent=0L
    private var frameBytes=0
    private var bytesPerMs=0.0
    private var previous=0
    private var unchanged=0
    @Synchronized fun width()=widths[level]
    @Synchronized fun delay(now:Long):Int {
        if(pending && now-sent>2400) {
            pending=false
            decrease()
        }
        if(pending) return Int.MAX_VALUE
        // Keep a margin for input packets on the same connection. The estimate
        // includes the viewer decode time as well as the transport round trip.
        val budget=if(bytesPerMs>0) (frameBytes*1.2/bytesPerMs).toInt().coerceAtMost(850) else 0
        return maxOf(if(unchanged>=4) 650 else 0,intervals[level],budget)
    }
    @Synchronized fun sent(now:Long,hash:Int,bytes:Int=0):Long {
        frameBytes=bytes
        unchanged=if(hash==previous) unchanged+1 else 0
        previous=hash
        pending=true
        sent=now
        return ++seq
    }
    @Synchronized fun displayed(id:Long,now:Long,ok:Boolean) {
        if(!pending || id!=seq) return
        pending=false
        val latency=now-sent
        if(ok && latency>0 && frameBytes>0) {
            val sample=frameBytes.toDouble()/latency
            bytesPerMs=if(bytesPerMs==0.0) sample else .75*bytesPerMs+.25*sample
        }
        if(!ok || latency>400) decrease()
        else if(latency in 0..170) {
            if(++stable>=6) {level=minOf(widths.lastIndex,level+1); stable=0}
        } else stable=0
    }
    @Synchronized fun wake() {unchanged=0}
    @Synchronized fun reset() {pending=false; stable=0; level=2; unchanged=0; bytesPerMs=0.0;frameBytes=0}
    private fun decrease() {level=maxOf(0,level-1); stable=0}
}
