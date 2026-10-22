package com.ismd5.agent

/** Fixed package-targeted crash diagnostics, not a generic logcat or shell interface. */
object AppCrashDiagnostics {
    private val pkgPattern=Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+")
    fun validatePackage(packageName:String):String {
        require(packageName.length in 3..180 && pkgPattern.matches(packageName)) {
            "APP_PACKAGE_INVALID"
        }
        return packageName
    }

    fun extract(packageName:String,raw:String):String {
        validatePackage(packageName)
        // Android crash buffer usually stores "FATAL EXCEPTION" then "Process: pkg, PID".
        // Discard every record that cannot be tied to the requested app process.
        val lines=raw.lineSequence().toList()
        val blocks=mutableListOf<String>()
        val processPattern=Regex("Process:\\s*"+Regex.escape(packageName)+"(?::[\\w.]+)?\\s*,\\s*PID:")
        for (index in lines.indices) {
            if (!processPattern.containsMatchIn(lines[index])) continue
            val from=if (index>0 && lines[index-1].contains("FATAL EXCEPTION")) index-1 else index
            val frame=ArrayList<String>()
            for(i in from until minOf(lines.size,index+64)) {
                val line=lines[i]
                if(i>index && (line.contains("FATAL EXCEPTION") ||
                    line.contains("--------- beginning of") ||
                    Regex("Process:\\s*[A-Za-z]").containsMatchIn(line))) break
                frame.add(line)
            }
            val text=frame.joinToString("\n").take(5500)
            if(text.isNotBlank()) blocks.add(text)
        }
        return blocks.takeLast(2).joinToString("\n----\n").takeLast(8000)
    }
}
