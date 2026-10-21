package com.ismd5.agent

/** Retry discovery/authentication only. A dispatched shell launch is never blindly repeated. */
internal object AdbStartup {
    fun start(discover:()->Int, connect:(Int)->Unit, launch:()->Unit,
              ready:()->Boolean, valid:()->Boolean, pause:(Long)->Unit={Thread.sleep(it)}, stage:(AdbStartFailure.Stage)->Unit={}) {
        var connected=false
        var failure:Exception?=null
        for(attempt in 0..2) {
            check(valid()) {"ADB_START_CANCELLED"}
            if(ready()) return
            try {
                stage(AdbStartFailure.Stage.DISCOVERY)
                val port=discover()
                stage(AdbStartFailure.Stage.CONNECT)
                connect(port)
                connected=true
                break
            } catch(error:Exception) {
                failure=error
                check(valid()) {"ADB_START_CANCELLED"}
                // Lost/removed authorization needs explicit pairing, never repeated code entry here.
                if(error.javaClass.simpleName in setOf("AdbPairingRequiredException","AdbAuthenticationFailedException"))
                    throw error
                if(attempt<2) pause(500)
            }
        }
        if(!connected) throw failure ?: IllegalStateException("ADB_CONNECT_FAILED")
        check(valid()) {"ADB_START_CANCELLED"}
        if(ready()) return
        stage(AdbStartFailure.Stage.LAUNCH)
        launch()
        stage(AdbStartFailure.Stage.ATTACH)
        repeat(250) {
            check(valid()) {"ADB_START_CANCELLED"}
            if(ready()) return
            pause(60)
        }
        check(valid() && ready()) {"ADB_ATTACH_TIMEOUT"}
    }
}
