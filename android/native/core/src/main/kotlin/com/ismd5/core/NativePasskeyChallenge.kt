package com.ismd5.core

import kotlinx.serialization.json.*

data class NativePasskeyChallenge(val id: String, val optionsJson: String) {
    companion object {
        fun from(data: JsonObject, host: String): NativePasskeyChallenge {
            val id = data["challengeId"]?.jsonPrimitive?.content ?: throw ProtocolFailure()
            val options = data["options"] as? JsonObject ?: throw ProtocolFailure()
            if (!Regex("^[a-f0-9]{24}$").matches(id) ||
                options["rpId"]?.jsonPrimitive?.content != host ||
                options["challenge"]?.jsonPrimitive?.content?.matches(Regex("^[A-Za-z0-9_-]{16,256}$")) != true ||
                options.toString().length > 65536) throw ProtocolFailure()
            return NativePasskeyChallenge(id, options.toString())
        }
    }
}
