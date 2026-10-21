package com.ismd5.agent

/** Android 11+ system utilities detach the fixed bridge from the short-lived ADB shell. */
internal object AdbLaunch {
    fun command(apk:String,token:String):String {
        require(apk.startsWith("/") && !apk.contains("'") && !apk.contains("\n") && !apk.contains("\r"))
        require(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}").matches(token))
        return "CLASSPATH='$apk' /system/bin/nohup /system/bin/setsid /system/bin/app_process /system/bin --nice-name=android_agent_shell com.ismd5.agent.EmbeddedShellMain $token >/dev/null 2>&1 </dev/null &"
    }
}
