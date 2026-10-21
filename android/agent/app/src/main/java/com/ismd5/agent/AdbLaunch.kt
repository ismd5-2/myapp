package com.ismd5.agent

import io.github.muntashirakon.adb.AdbStream

/** Keep an interactive shell open until the verified Binder handoff, then detach the bridge. */
internal object AdbLaunch {
    fun open(openStream:(String)->AdbStream,apk:String,token:String,valid:()->Boolean={true}):AdbStream {
        val command=command(apk,token)
        // libadb can throw "Stream closed" in open()/available()/read() when a short-lived
        // shell closes normally. Open the persistent shell first and send one fixed command.
        // Do not readBytes(), wait for EOF, or close the shell before Binder acknowledgement.
        check(valid()) {"ADB_START_CANCELLED"}
        val stream=openStream("shell:")
        try {
            check(valid()) {"ADB_START_CANCELLED"}
            val output=stream.openOutputStream()
            output.write((command+"\n").toByteArray(Charsets.UTF_8))
            output.flush()
            return stream
        } catch(error:Exception) {
            runCatching {stream.close()}
            throw error
        }
    }

    fun command(apk:String,token:String):String {
        require(apk.startsWith("/") && !apk.contains("'") && !apk.contains("\n") && !apk.contains("\r"))
        require(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}").matches(token))
        return "CLASSPATH='$apk' /system/bin/nohup /system/bin/setsid /system/bin/app_process /system/bin --nice-name=android_agent_shell com.ismd5.agent.EmbeddedShellMain $token >/dev/null 2>&1 </dev/null &"
    }
}
