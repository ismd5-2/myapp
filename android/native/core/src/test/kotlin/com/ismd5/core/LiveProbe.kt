package com.ismd5.core

fun main() {
    val result = NativeApi("https://" + requireNotNull(System.getProperty("siteHost")) + "/").bootstrap("vi")
    check(result.session == SessionSnapshot.Guest)
    println("LIVE_CONTRACT_PASS csrf-cookie + login-methods + me-401; no credentials submitted")
}
