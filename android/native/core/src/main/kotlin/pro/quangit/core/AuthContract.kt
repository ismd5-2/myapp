package pro.quangit.core

import java.io.IOException
import kotlinx.serialization.json.*

class ProtocolFailure : IOException("Invalid API response")
class HttpFailure(val code: Int) : IOException("HTTP $code")

internal fun JsonObject.flag(key: String): Boolean =
    (get(key) as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: throw ProtocolFailure()

internal fun JsonObject.text(key: String): String =
    (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ProtocolFailure()

internal fun JsonObject.obj(key: String): JsonObject = get(key) as? JsonObject ?: throw ProtocolFailure()

internal fun envelope(code: Int, text: String): JsonObject {
    val root = try { Json.parseToJsonElement(text) as? JsonObject } catch (_: Exception) { null }
        ?: throw ProtocolFailure()
    val status = root.flag("status")
    val declaredCode = (root["code"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
    if (declaredCode != code || status != (code in 200..299)) throw ProtocolFailure()
    root.text("message")
    if (!status) throw HttpFailure(code)
    return root.obj("data")
}

enum class ChallengeKind { TWO_FACTOR, APPROVAL }

// Challenges stay in memory and never appear in default debug output.
class PendingChallenge internal constructor(val kind: ChallengeKind, internal val value: String) {
    override fun toString() = "PendingChallenge($kind, [redacted])"
}
sealed interface LoginStep {
    data class Pending(val challenge: PendingChallenge) : LoginStep
    data object VerifySession : LoginStep
}

object AuthContract {
    fun loginStep(body: String, previous: PendingChallenge? = null): LoginStep {
        val data = envelope(200, body)
        val twoFactor = if (data.containsKey("requiresTwoFactor")) data.flag("requiresTwoFactor") else false
        val approval = if (data.containsKey("requiresLoginApproval")) data.flag("requiresLoginApproval") else false
        if (twoFactor && approval) throw ProtocolFailure()
        if (twoFactor || approval) {
            val kind = if (twoFactor) ChallengeKind.TWO_FACTOR else ChallengeKind.APPROVAL
            val raw = if (data.containsKey("challenge")) data.text("challenge") else
                previous?.takeIf { it.kind == kind }?.value ?: throw ProtocolFailure()
            if (raw.isBlank() || raw.length > 512) throw ProtocolFailure()
            return LoginStep.Pending(PendingChallenge(kind, raw))
        }
        if (data.obj("user").text("_id").isBlank()) throw ProtocolFailure()
        // Even a successful login payload is NOT an authenticated UI state.
        return LoginStep.VerifySession
    }
}

data class LoginMethods(
    val google: Boolean, val facebook: Boolean, val telegram: Boolean,
    val captcha: Boolean, val captchaRequired: Boolean
)
sealed interface SessionSnapshot {
    data object Guest : SessionSnapshot
    data object PasswordChangeRequired : SessionSnapshot
    data class Verified(val userId: String, val admin: AdminAccess) : SessionSnapshot
}
data class AdminAccess(val available: Boolean, val allowed: Set<String>) {
    fun can(grant: String): Boolean = available &&
        ("*" in allowed || grant in allowed || (grant.endsWith(".read") && grant.removeSuffix(".read") + ".write" in allowed))
}
data class Bootstrap(val methods: LoginMethods, val session: SessionSnapshot)
