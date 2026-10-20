package com.ismd5.agent

/** Fixed, local-only diagnoses. Never expose exception messages, pairing codes or key material. */
enum class PairFailure(val message:Int) {
    BUSY(R.string.pair_error_busy), KEY(R.string.pair_error_key), TLS(R.string.pair_error_tls),
    PORT(R.string.pair_error_port), TIMEOUT(R.string.pair_error_timeout),
    PROTOCOL(R.string.pair_error_protocol), UNKNOWN(R.string.control_pair_failed);
    companion object {
        fun from(error:Throwable):PairFailure {
            val pending=java.util.ArrayDeque<Throwable>();pending.add(error)
            val seen=java.util.Collections.newSetFromMap(java.util.IdentityHashMap<Throwable,Boolean>())
            val causes=mutableListOf<Throwable>()
            while(pending.isNotEmpty() && causes.size<24) {
                val current=pending.removeFirst()
                if(!seen.add(current)) continue
                causes.add(current);current.cause?.let {pending.add(it)}
                current.suppressed.take(8).forEach {pending.add(it)}
            }
            return when {
                error is IllegalStateException && error.message=="ADB_BUSY" -> BUSY
                causes.any {it is java.security.GeneralSecurityException} -> KEY
                causes.any {it is javax.net.ssl.SSLException || it is LinkageError} -> TLS
                causes.any {it is java.net.SocketTimeoutException} -> TIMEOUT
                causes.any {it is java.net.ConnectException || it is java.net.NoRouteToHostException} -> PORT
                causes.any {it is java.io.IOException} -> PROTOCOL
                else -> UNKNOWN
            }
        }
    }
}
