package com.ismd5.core

import kotlinx.serialization.json.*

data class NativePasskeyChallenge(val id: String, val optionsJson: String) {
    companion object {
        fun from(data: JsonObject, host: String, registration: Boolean = false): NativePasskeyChallenge {
            val id = data["challengeId"]?.jsonPrimitive?.content ?: throw ProtocolFailure()
            val options = data["options"] as? JsonObject ?: throw ProtocolFailure()
            val rp = if (registration) {
                val auth = options.obj("authenticatorSelection")
                if (auth.text("userVerification") != "required" || auth.text("residentKey") != "required")
                    throw ProtocolFailure()
                options.obj("rp").text("id")
            } else options.text("rpId")
            if (!Regex("^[a-f0-9]{24}$").matches(id) ||
                rp != host ||
                options["challenge"]?.jsonPrimitive?.content?.matches(Regex("^[A-Za-z0-9_-]{16,256}$")) != true ||
                options.toString().length > 65536) throw ProtocolFailure()
            return NativePasskeyChallenge(id, options.toString())
        }
    }
}
