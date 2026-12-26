package com.ismd5.core

import java.io.IOException
import java.net.URI
import kotlinx.serialization.json.*

class ProtocolFailure : IOException("Invalid API response")
class HttpFailure(val code: Int, val key: String? = null, val notice: String? = null) : IOException("HTTP $code")

internal fun JsonObject.flag(key: String): Boolean =
    (get(key) as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: throw ProtocolFailure()
internal fun JsonObject.text(key: String): String =
    (get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ProtocolFailure()
internal fun JsonObject.obj(key: String): JsonObject = get(key) as? JsonObject ?: throw ProtocolFailure()

internal fun envelope(code: Int, text: String): JsonObject =
    envelopeAny(code, text) as? JsonObject ?: throw ProtocolFailure()

internal fun envelopeAny(code: Int, text: String): JsonElement {
    val root = try { Json.parseToJsonElement(text) as? JsonObject } catch (_: Exception) { null }
        ?: throw ProtocolFailure()
    val status = root.flag("status")
    val declaredCode = (root["code"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
    if (declaredCode != code || status != (code in 200..299)) throw ProtocolFailure()
    val message = root.text("message").takeIf { it.length <= 1000 }
    if (!status) throw HttpFailure(code,
        (root["messageKey"] as? JsonPrimitive)?.contentOrNull?.takeIf { Regex("[a-zA-Z0-9_.-]{1,120}").matches(it) },
        message)
    return root["data"]?.takeUnless { it == JsonNull } ?: JsonObject(emptyMap())
}

enum class ChallengeKind { TWO_FACTOR, APPROVAL }
class PendingChallenge internal constructor(val kind: ChallengeKind, internal val value: String) {
    override fun toString() = "PendingChallenge($kind, [redacted])"
}
sealed interface LoginStep {
    data class Pending(val challenge: PendingChallenge) : LoginStep
    data object VerifySession : LoginStep
}
object AuthContract {
    fun loginStep(body: String, previous: PendingChallenge? = null): LoginStep = loginData(envelope(200, body), previous)
    internal fun loginData(data: JsonObject, previous: PendingChallenge? = null): LoginStep {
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
        return LoginStep.VerifySession
    }
}

data class LoginMethods(
    val google: Boolean, val facebook: Boolean, val telegram: Boolean,
    val captcha: Boolean, val captchaRequired: Boolean, val registrationEnabled: Boolean = false
)
sealed interface SessionSnapshot {
    data object Guest : SessionSnapshot
    data object EmailVerificationRequired : SessionSnapshot
    data class AdminVerificationRequired(val methods: AdminVerification, val userId: String = "") : SessionSnapshot
    data object PasswordChangeRequired : SessionSnapshot
    data class Verified(val userId: String, val admin: AdminAccess) : SessionSnapshot
}
data class AdminVerification(val passkey: Boolean, val twoFactor: Boolean, val passwordAvailable: Boolean = true)
enum class AdminPurpose { DEVICE, ACTION }
data class AdminAccess(val available: Boolean, val allowed: Set<String>) {
    fun can(grant: String): Boolean = available &&
        ("*" in allowed || grant in allowed || (grant.endsWith(".read") && grant.removeSuffix(".read") + ".write" in allowed))
}
data class Bootstrap(val methods: LoginMethods, val session: SessionSnapshot)

// Implementations must encrypt/authenticate at rest, commit atomically and fail closed.
interface SessionVault {
    fun read(): ByteArray?
    fun write(value: ByteArray)
    fun clear()
}
class CaptchaHandoff internal constructor(
    internal val id: String, internal val proof: String, val browserUrl: String
) { override fun toString() = "CaptchaHandoff([redacted])" }

enum class AccountLinkKind { RESET, VERIFY, APPROVAL }
class AccountLink(val kind: AccountLinkKind, val token: String) {
    override fun toString() = "AccountLink($kind, [redacted])"
    companion object {
        fun parse(raw: String, siteHost: String): AccountLink? = try {
            val uri = URI(raw.trim())
            val approvalId = uri.rawPath?.removePrefix("/login-approvals/")
            if (uri.scheme == "https" && uri.host == siteHost && uri.port in listOf(-1, 443) &&
                uri.rawUserInfo == null && uri.rawFragment == null && uri.rawQuery == null &&
                uri.rawPath.startsWith("/login-approvals/") && approvalId != null && objectId.matches(approvalId)) {
                AccountLink(AccountLinkKind.APPROVAL, approvalId)
            } else parseToken(uri, siteHost)
        } catch (_: Exception) { null }
        private fun parseToken(uri: URI, siteHost: String): AccountLink? {
            val kind = when (uri.rawPath) {
                "/reset-password", "/auth/reset-password" -> AccountLinkKind.RESET
                "/verify-email", "/auth/verify-email" -> AccountLinkKind.VERIFY
                else -> null
            }
            val fields = uri.rawQuery?.split("&").orEmpty()
            val tokens = fields.filter { it.substringBefore("=") == "token" }
            val token = tokens.singleOrNull()?.substringAfter("=", "")
            return if (uri.scheme != "https" || uri.host != siteHost || uri.port !in listOf(-1, 443) ||
                uri.rawUserInfo != null || uri.rawFragment != null || kind == null ||
                token == null || !Regex("[A-Za-z0-9_-]{1,200}").matches(token) ||
                fields.any { it.substringBefore("=") !in setOf("token", "admin") } ||
                fields.count { it.substringBefore("=") == "admin" } > 1 ||
                fields.any { it.substringBefore("=") == "admin" && it != "admin=1" }) null
            else AccountLink(kind, token)
        }
    }
}
