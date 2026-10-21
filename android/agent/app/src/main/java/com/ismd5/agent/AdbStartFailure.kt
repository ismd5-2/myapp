package com.ismd5.agent

/** Local fixed diagnoses only. Never display exception text, a code, nonce or key. */
enum class AdbStartFailure(val message:Int) {
    DISCOVERY(R.string.start_error_discovery), CONNECT(R.string.start_error_connect),
    PAIR_REQUIRED(R.string.start_error_pair_required), KEY(R.string.pair_error_key),
    TLS(R.string.pair_error_tls), LAUNCH(R.string.start_error_launch),
    ATTACH(R.string.start_error_attach), CANCELLED(R.string.start_error_cancelled),
    BUSY(R.string.pair_error_busy), UNKNOWN(R.string.control_start_failed);
    internal enum class Stage { DISCOVERY, CONNECT, LAUNCH, ATTACH }
    companion object {
        internal fun from(error:Throwable,stage:Stage):AdbStartFailure {
            val causes=mutableListOf<Throwable>()
            var current:Throwable?=error
            while(current!=null && causes.size<16 && causes.none {it===current}) {
                causes.add(current);current=current.cause
            }
            return when {
                causes.any {it.message=="ADB_BUSY"} -> BUSY
                causes.any {it.message in setOf("ADB_START_CANCELLED","PAIR_CANCELLED")} -> CANCELLED
                causes.any {it.javaClass.simpleName in setOf("AdbPairingRequiredException","AdbAuthenticationFailedException")} -> PAIR_REQUIRED
                causes.any {it is java.security.GeneralSecurityException} -> KEY
                causes.any {it is javax.net.ssl.SSLException} -> TLS
                else -> when(stage) {
                    Stage.DISCOVERY -> DISCOVERY
                    Stage.CONNECT -> CONNECT
                    Stage.LAUNCH -> LAUNCH
                    Stage.ATTACH -> ATTACH
                }
            }
        }
    }
}
