package com.ismd5.agent.mika

import android.content.Context

/** Same-package only. Never accept a package or command from the network. */
internal object MikaVersionProbe {
    data class Result(val installed: String, val matches: Boolean)

    @Suppress("DEPRECATION")
    fun read(context: Context, expected: String): Result {
        val installed = requireNotNull(
            context.packageManager.getPackageInfo(context.packageName, 0).versionName
        )
        return verify(installed, expected)
    }

    private val version = Regex("""[vV]?[0-9]{1,8}(\.[0-9]{1,8}){1,3}(-[a-zA-Z0-9.-]+)?(\+[a-zA-Z0-9.-]+)?""")

    fun verify(installed: String, expected: String): Result {
        require(version.matches(installed) && version.matches(expected))
        return Result(AppVersion.normalize(installed), AppVersion.compare(installed, expected) == 0)
    }
}
