package com.ismd5.app

import android.app.Application
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import com.ismd5.core.*

enum class Screen { CONNECT, CONNECT_ERROR, LOGIN, REGISTER, FORGOT, RESET, VERIFY, CHALLENGE, CHANGE, SESSION, DASHBOARD, CAPTCHA, ADMIN_DEVICE, ADMIN_ACTION }
data class AuthUi(val screen: Screen = Screen.CONNECT, val busy: Boolean = false, val connected: Boolean = false,
    val registrationEnabled: Boolean = false, val adminVerification: AdminVerification? = null,
    val captchaAvailable: Boolean = false, val passkeyAvailable: Boolean = false, val challengeKind: ChallengeKind? = null, val session: SessionSnapshot = SessionSnapshot.Guest,
    val notice: String? = null, val noticeId: Int? = null, val browserUrl: String? = null,
    val maintenance: Boolean = false, val siteName: String = "",
    val adminSection: AdminSection = AdminSection.OVERVIEW, val adminPage: Int = 1,
    val adminContent: AdminContent? = null,
    val adminError: Boolean = false, val selectedOperation: NativeOperation? = null,
    val userQuery: String = "", val userSelection: AdminUser? = null,
    val userActivity: AdminUserActivity? = null, val userActivityError: Boolean = false,
    val inboxOpen: Boolean = false, val inbox: NativeInbox? = null, val inboxError: Boolean = false)

class AuthViewModel(app: Application) : AndroidViewModel(app) {
    private val api = NativeApi("https://${BuildConfig.SITE_HOST}/", AndroidSessionVault(app))
    private val mutable = MutableStateFlow(AuthUi())
    val state = mutable.asStateFlow()
    private var job: Job? = null
    private var challenge: PendingChallenge? = null
    private var handoff: CaptchaHandoff? = null
    private var handoffAction: String? = null
    private var handoffIdentifier: String? = null
    private var link: AccountLink? = null
    private var observer: AutoCloseable? = null
    private var generation = 0
    private var sessionEpoch = 0
    private var operationEpoch = 0
    private var privateSession = false
    private var foreground = true
    private var registrationEnabled = false
    private var captchaAvailable = false
    private var passkeyAvailable = false
    private var inboxDirty = false
    private var permissionsDirty = false
    private var language = "vi"
    private fun loginState(reason: Int) = AuthUi(screen = Screen.LOGIN, connected = true, noticeId = reason,
        registrationEnabled = registrationEnabled, captchaAvailable = captchaAvailable, passkeyAvailable = passkeyAvailable)
    private fun stopObserver() { generation++; observer?.close(); observer = null }
    private fun listen(pending: PendingChallenge? = null) {
        stopObserver()
        if (!foreground) return
        val expected = generation
        observer = api.observe(pending) { event ->
            viewModelScope.launch {
                if (expected != generation || !foreground) return@launch
                when (event) {
                    SessionEvent.REVOKED -> {
                        sessionEpoch++
                        stopObserver()
                        privateSession = false
                        mutable.value = loginState(R.string.session_revoked)
                        withContext(Dispatchers.IO) { api.clearLocalSession() }
                    }
                    SessionEvent.DISCONNECTED -> if (privateSession) {
                        mutable.value = AuthUi(screen = Screen.CONNECT_ERROR, connected = false)
                    }
                    SessionEvent.CONNECTED, SessionEvent.PERMISSIONS_CHANGED -> if (privateSession) {
                        if (job?.isActive == true) {
                            if (event == SessionEvent.PERMISSIONS_CHANGED) {
                                permissionsDirty = true
                                mutable.value = AuthUi(screen = Screen.CONNECT, busy = true)
                            }
                        } else {
                            mutable.value = AuthUi(screen = Screen.CONNECT)
                            operation { showSession(withContext(Dispatchers.IO) { api.session() }, false) }
                        }
                    }
                    SessionEvent.APPROVED -> mutable.value = mutable.value.copy(noticeId = R.string.approval_received)
                    SessionEvent.IMPORTANT_NOTIFICATION -> if (privateSession) {
                        mutable.value = mutable.value.copy(noticeId = R.string.inbox_new)
                        if (mutable.value.inboxOpen) { inboxDirty = true; if (job?.isActive != true) loadInbox() }
                    }
                    SessionEvent.REJECTED, SessionEvent.EXPIRED -> {
                        stopObserver(); challenge = null
                        mutable.value = loginState(R.string.challenge_expired)
                    }
                }
            }
        }
    }
    fun background() {
        foreground = false
        inboxDirty = false
        stopObserver()
        if (privateSession) mutable.value = AuthUi(screen = Screen.CONNECT)
    }
    fun foreground() {
        foreground = true
        if (privateSession) connect(language)
        else if (challenge?.kind == ChallengeKind.APPROVAL) listen(challenge)
    }
    override fun onCleared() { stopObserver(); super.onCleared() }
    private var pendingLink: AccountLink? = null

    private suspend fun handleFailure(error: HttpFailure) {
        val current = mutable.value
        when {
            error.key == "auth.registration_disabled" -> {
                registrationEnabled = false
                showSession(SessionSnapshot.Guest)
                mutable.value = mutable.value.copy(noticeId = R.string.registration_closed)
            }
            privateSession && error.code == 403 && current.screen != Screen.CONNECT -> {
                // Remove stale data before checking permissions again. Never replay a failed write.
                stopObserver()
                mutable.value = AuthUi(screen = Screen.CONNECT, busy = true, siteName = current.siteName)
                try {
                    val session = withContext(Dispatchers.IO) { api.session() }
                    if (error.key == "auth.reauthentication_required" && session is SessionSnapshot.Verified &&
                        session.admin.available && current.screen in setOf(Screen.DASHBOARD, Screen.ADMIN_ACTION)) {
                        val methods = withContext(Dispatchers.IO) { api.adminActionMethods() }
                        if (operationEpoch == sessionEpoch && foreground) {
                            mutable.value = AuthUi(screen = Screen.ADMIN_ACTION, busy = true, connected = true,
                                session = session, siteName = current.siteName, passkeyAvailable = passkeyAvailable,
                                adminVerification = methods)
                        }
                    } else {
                        showSession(session)
                        if (mutable.value.screen == Screen.DASHBOARD) {
                            mutable.value = mutable.value.copy(adminError = true, notice = error.notice)
                        }
                    }
                } catch (cancel: CancellationException) { throw cancel }
                catch (_: Exception) { mutable.value = AuthUi(screen = Screen.CONNECT_ERROR) }
            }
            privateSession && error.code in setOf(401, 403, 423) -> {
                stopObserver()
                withContext(Dispatchers.IO) { api.clearLocalSession() }
                showSession(SessionSnapshot.Guest)
                mutable.value = mutable.value.copy(noticeId = R.string.session_revoked)
            }
            current.screen == Screen.CONNECT -> mutable.value = AuthUi(screen = Screen.CONNECT_ERROR)
            else -> mutable.value = current.copy(notice = error.notice,
                noticeId = if (error.notice == null) R.string.request_failed else null)
        }
    }

    private fun operation(action: suspend () -> Unit) {
        if (job?.isActive == true) return
        operationEpoch = sessionEpoch
        val expectedEpoch = sessionEpoch
        mutable.value = mutable.value.copy(busy = true, notice = null, noticeId = null)
        job = viewModelScope.launch {
            try { action() }
            catch (error: CancellationException) { throw error }
            catch (error: HttpFailure) {
                handleFailure(error)
            } catch (_: IllegalArgumentException) {
                mutable.value = mutable.value.copy(noticeId = R.string.invalid_fields)
            } catch (_: Exception) {
                // A transport failure after POST can mean the operation committed. Never replay it here.
                if (privateSession || mutable.value.screen == Screen.CONNECT) {
                    stopObserver()
                    mutable.value = AuthUi(screen = Screen.CONNECT_ERROR, noticeId = R.string.unknown_result)
                } else mutable.value = mutable.value.copy(noticeId = R.string.unknown_result)
            } finally {
                if (expectedEpoch != sessionEpoch) {
                    stopObserver()
                    privateSession = false
                    mutable.value = loginState(R.string.session_revoked)
                } else if (permissionsDirty && privateSession && foreground) {
                    permissionsDirty = false
                    mutable.value = AuthUi(screen = Screen.CONNECT)
                    viewModelScope.launch { yield(); connect(language) }
                } else {
                    mutable.value = mutable.value.copy(busy = false)
                    if (mutable.value.connected) pendingLink?.let { pendingLink = null; openLink(it) }
                    if (foreground && privateSession && inboxDirty && mutable.value.inboxOpen) {
                        inboxDirty = false
                        viewModelScope.launch { yield(); loadInbox() }
                    }
                }
            }
        }
    }
    fun noticeShown() { mutable.value = mutable.value.copy(notice = null, noticeId = null) }
    fun openInbox() {
        if (!foreground || !privateSession || mutable.value.busy || mutable.value.session !is SessionSnapshot.Verified) return
        mutable.value = mutable.value.copy(inboxOpen = true, inboxError = false)
        loadInbox()
    }
    fun closeInbox() { inboxDirty = false; mutable.value = mutable.value.copy(inboxOpen = false, inbox = null, inboxError = false) }
    fun loadInbox(append: Boolean = false) {
        val current = mutable.value
        if (!foreground || !privateSession || !current.inboxOpen || job?.isActive == true) return
        val cursor = if (append) current.inbox?.nextCursor ?: return else null
        val epoch = sessionEpoch
        inboxDirty = false
        operation {
            try {
                val result = withContext(Dispatchers.IO) { api.importantNotifications(cursor) }
                if (!foreground || !privateSession || sessionEpoch != epoch || !mutable.value.inboxOpen) return@operation
                val items = if (append) ((mutable.value.inbox?.items ?: emptyList()) + result.items).distinctBy { it.id }.takeLast(100) else result.items
                mutable.value = mutable.value.copy(inbox = result.copy(items = items), inboxError = false)
            } catch (error: CancellationException) { throw error }
            catch (error: HttpFailure) {
                if (error.code in setOf(401, 403, 423)) throw error
                if (foreground && sessionEpoch == epoch) mutable.value = mutable.value.copy(inboxError = true)
            } catch (_: Exception) {
                if (foreground && sessionEpoch == epoch) mutable.value = mutable.value.copy(inboxError = true)
            }
        }
    }
    fun readNotice(id: String) {
        val item = mutable.value.inbox?.items?.find { it.id == id } ?: return
        if (item.read || !mutable.value.inboxOpen || mutable.value.busy) return
        operation {
            withContext(Dispatchers.IO) { api.readNotification(id) }
            if (!foreground || !mutable.value.inboxOpen) return@operation
            val inbox = mutable.value.inbox ?: return@operation
            mutable.value = mutable.value.copy(inbox = inbox.copy(items = inbox.items.map { if (it.id == id) it.copy(read = true) else it }, unread = (inbox.unread - 1).coerceAtLeast(0)))
        }
    }
    fun connect(lang: String) = operation {
        language = lang
        stopObserver()
        challenge = null
        val status = withContext(Dispatchers.IO) { api.nativeStatus() }
        mutable.value = mutable.value.copy(maintenance = status.maintenance, siteName = status.siteName)
        // A verified admin may revalidate an existing session during maintenance.
        // Guests must enter the explicit administrator lane before authentication.
        if (status.maintenance && !privateSession) {
            mutable.value = mutable.value.copy(screen = Screen.CONNECT_ERROR, connected = false)
            return@operation
        }
        val result = withContext(Dispatchers.IO) { api.bootstrap(lang) }
        registrationEnabled = result.methods.registrationEnabled
        captchaAvailable = result.methods.captcha
        passkeyAvailable = withContext(Dispatchers.IO) {
            runCatching { NativePasskeys.supported(getApplication()) && api.nativePasskeys() }.getOrDefault(false)
        }
        showSession(result.session)
        pendingLink?.let { pendingLink = null; openLink(it) }
    }
    private fun showSession(session: SessionSnapshot, observe: Boolean = true) {
        if (operationEpoch != sessionEpoch) return
        challenge = null
        privateSession = session != SessionSnapshot.Guest
        if (!privateSession) permissionsDirty = false
        mutable.value = AuthUi(screen = when (session) {
            SessionSnapshot.Guest -> Screen.LOGIN
            SessionSnapshot.PasswordChangeRequired -> Screen.CHANGE
            SessionSnapshot.EmailVerificationRequired -> Screen.VERIFY
            is SessionSnapshot.AdminVerificationRequired -> Screen.ADMIN_DEVICE
            is SessionSnapshot.Verified -> if (session.admin.available) Screen.DASHBOARD else Screen.SESSION
        }, busy = true, connected = true, session = session, captchaAvailable = captchaAvailable, passkeyAvailable = passkeyAvailable,
            siteName = mutable.value.siteName, registrationEnabled = registrationEnabled,
            adminVerification = (session as? SessionSnapshot.AdminVerificationRequired)?.methods)
        if (!foreground && privateSession) mutable.value = AuthUi(screen = Screen.CONNECT, busy = true)
        // The server intentionally rejects sockets while a password change is forced.
        if (session !is SessionSnapshot.Verified) stopObserver() else if (observe) listen()
    }
    fun refresh() {
        if (mutable.value.busy || mutable.value.screen !in setOf(Screen.SESSION, Screen.DASHBOARD, Screen.CHANGE,
            Screen.ADMIN_ACTION, Screen.ADMIN_DEVICE, Screen.VERIFY)) return
        // Hide private state before a foreground revalidation, including network failure.
        mutable.value = AuthUi(screen = Screen.CONNECT)
        connect(language)
    }
    fun navigate(screen: Screen) {
        if (mutable.value.busy || privateSession || (screen == Screen.REGISTER && !registrationEnabled)) return
        stopObserver()
        challenge = null
        handoff = null
        handoffAction = null
        handoffIdentifier = null
        link = null
        mutable.value = mutable.value.copy(screen = screen, challengeKind = null, browserUrl = null)
    }
    fun receiveLink(raw: String?) {
        if (raw == null) return
        val parsed = AccountLink.parse(raw, BuildConfig.SITE_HOST)
        if (parsed == null) { mutable.value = mutable.value.copy(noticeId = R.string.invalid_link); return }
        if (!mutable.value.connected || mutable.value.busy) pendingLink = parsed else openLink(parsed)
    }
    private fun openLink(value: AccountLink) {
        // Receiving a link only opens a confirmation form. It never consumes the token automatically.
        stopObserver()
        challenge = null
        handoff = null
        link = value
        val state = mutable.value
        mutable.value = AuthUi(screen = if (value.kind == AccountLinkKind.RESET) Screen.RESET else Screen.VERIFY,
            connected = true, session = state.session, siteName = state.siteName, registrationEnabled = registrationEnabled,
            passkeyAvailable = passkeyAvailable, captchaAvailable = captchaAvailable)
    }
    private suspend fun finish(step: LoginStep) {
        when (step) {
            is LoginStep.Pending -> {
                challenge = step.challenge
                mutable.value = mutable.value.copy(screen = Screen.CHALLENGE, challengeKind = step.challenge.kind)
                if (step.challenge.kind == ChallengeKind.APPROVAL) listen(step.challenge)
            }
            LoginStep.VerifySession -> showSession(withContext(Dispatchers.IO) { api.session() })
        }
    }
    fun passkey(context: android.content.Context) = operation {
        if (mutable.value.screen != Screen.LOGIN || !passkeyAvailable) return@operation
        try {
            val challenge = withContext(Dispatchers.IO) { api.passkeyOptions() }
            val assertion = NativePasskeys.authenticate(context, challenge.optionsJson)
            finish(withContext(Dispatchers.IO) { api.passkeyLogin(challenge, assertion) })
        } catch (_: androidx.credentials.exceptions.GetCredentialCancellationException) {
            mutable.value = mutable.value.copy(noticeId = R.string.passkey_cancelled)
        } catch (_: androidx.credentials.exceptions.NoCredentialException) {
            mutable.value = mutable.value.copy(noticeId = R.string.passkey_unavailable)
        }
    }
    fun login(identifier: String, password: String, remember: Boolean) = operation {
        val ticket = handoff?.takeIf { handoffAction == "login" && handoffIdentifier == identifier.trim().lowercase() }
        try { finish(withContext(Dispatchers.IO) { api.login(identifier, password, remember, ticket) }) }
        finally { handoff = null }
    }
    fun submitChallenge(code: String) = operation {
        val current = challenge ?: throw IllegalArgumentException()
        finish(withContext(Dispatchers.IO) { api.challenge(current, code) })
    }
    fun register(name: String, email: String, password: String, confirm: String, consent: Boolean) = operation {
        require(registrationEnabled && consent && mutable.value.screen == Screen.REGISTER)
        val ticket = handoff?.takeIf { handoffAction == "register" && handoffIdentifier == email.trim().lowercase() }
        val verification = try {
            withContext(Dispatchers.IO) { api.register(name, email, password, confirm, consent, ticket) }
        } finally { handoff = null }
        mutable.value = mutable.value.copy(screen = if (verification) Screen.VERIFY else Screen.LOGIN,
            noticeId = if (verification) R.string.verification_required else R.string.registered)
    }
    fun forgot(identifier: String) = operation {
        val ticket = handoff?.takeIf { handoffAction == "forgot_password" && handoffIdentifier == identifier.trim().lowercase() }
        try {
            withContext(Dispatchers.IO) { api.forgot(identifier, ticket) }
        } finally { handoff = null }
        mutable.value = mutable.value.copy(noticeId = R.string.forgot_accepted)
    }
    fun reset(raw: String, password: String, confirm: String) = operation {
        val token = link?.takeIf { it.kind == AccountLinkKind.RESET }?.token
            ?: AccountLink.parse(raw, BuildConfig.SITE_HOST)?.takeIf { it.kind == AccountLinkKind.RESET }?.token ?: throw IllegalArgumentException()
        withContext(Dispatchers.IO) { api.reset(token, password, confirm) }
        link = null
        showSession(SessionSnapshot.Guest)
        mutable.value = mutable.value.copy(noticeId = R.string.password_reset)
    }
    fun verify(raw: String) = operation {
        val token = link?.takeIf { it.kind == AccountLinkKind.VERIFY }?.token
            ?: AccountLink.parse(raw, BuildConfig.SITE_HOST)?.takeIf { it.kind == AccountLinkKind.VERIFY }?.token ?: throw IllegalArgumentException()
        withContext(Dispatchers.IO) { api.verifyEmail(token) }
        link = null
        showSession(if (privateSession) withContext(Dispatchers.IO) { api.session() } else SessionSnapshot.Guest)
        mutable.value = mutable.value.copy(noticeId = R.string.email_verified)
    }
    fun resend() = operation {
        if (mutable.value.session != SessionSnapshot.EmailVerificationRequired) return@operation
        withContext(Dispatchers.IO) { api.resendVerification() }
        mutable.value = mutable.value.copy(noticeId = R.string.verification_sent)
    }
    fun verifyAdmin(password: String, code: String, context: android.content.Context? = null) = operation {
        val ui = mutable.value
        val methods = ui.adminVerification ?: return@operation
        val purpose = when (ui.screen) {
            Screen.ADMIN_DEVICE -> AdminPurpose.DEVICE
            Screen.ADMIN_ACTION -> AdminPurpose.ACTION
            else -> return@operation
        }
        if (context == null) {
            require(methods.passwordAvailable && (methods.twoFactor || purpose == AdminPurpose.DEVICE))
            require(!methods.twoFactor || code.isNotBlank())
            withContext(Dispatchers.IO) { api.verifyAdminPassword(purpose, password, code) }
        } else {
            if (!methods.passkey || !passkeyAvailable) return@operation
            try {
                val challenge = withContext(Dispatchers.IO) { api.adminPasskeyOptions(purpose) }
                val response = NativePasskeys.authenticate(context, challenge.optionsJson)
                withContext(Dispatchers.IO) { api.verifyAdminPasskey(purpose, challenge, response) }
            } catch (_: androidx.credentials.exceptions.GetCredentialException) {
                if (foreground && mutable.value.screen == Screen.CONNECT) {
                    showSession(withContext(Dispatchers.IO) { api.session() })
                }
                mutable.value = mutable.value.copy(noticeId = R.string.passkey_unavailable)
                return@operation
            }
        }
        showSession(withContext(Dispatchers.IO) { api.session() })
        if (purpose == AdminPurpose.ACTION && mutable.value.screen == Screen.DASHBOARD) {
            mutable.value = mutable.value.copy(noticeId = R.string.action_verified)
        }
    }
    fun change(current: String, password: String, confirm: String) = operation {
        withContext(Dispatchers.IO) { api.changePassword(current, password, confirm) }
        showSession(withContext(Dispatchers.IO) { api.session() })
        mutable.value = mutable.value.copy(noticeId = R.string.password_reset)
    }
    fun logout() = operation {
        stopObserver()
        privateSession = false
        // Keep state locked on an uncertain remote logout; offer explicit server recheck.
        mutable.value = mutable.value.copy(screen = Screen.CONNECT, session = SessionSnapshot.Guest, connected = false)
        withContext(Dispatchers.IO) { api.logout() }
        showSession(SessionSnapshot.Guest)
    }
    fun forgetDevice() = operation {
        stopObserver()
        privateSession = false
        challenge = null
        handoff = null
        link = null
        pendingLink = null
        withContext(Dispatchers.IO) { api.clearLocalSession() }
        showSession(SessionSnapshot.Guest)
        mutable.value = mutable.value.copy(noticeId = R.string.forgot_device_notice)
    }
    fun adminEntry(lang: String) = operation {
        val status = withContext(Dispatchers.IO) { api.nativeStatus() }
        if (!status.maintenance) throw IllegalArgumentException()
        mutable.value = mutable.value.copy(siteName = status.siteName, maintenance = true)
        withContext(Dispatchers.IO) { api.adminEntry() }
        language = lang
        val result = withContext(Dispatchers.IO) { api.bootstrap(lang) }
        registrationEnabled = result.methods.registrationEnabled
        captchaAvailable = result.methods.captcha
        passkeyAvailable = withContext(Dispatchers.IO) {
            runCatching { NativePasskeys.supported(getApplication()) && api.nativePasskeys() }.getOrDefault(false)
        }
        showSession(result.session)
    }

    fun changeSiteName(value: String) {
        val current = mutable.value
        val session = current.session as? SessionSnapshot.Verified ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.SITE ||
            !session.admin.can("settings.write") || current.busy) return
        operation {
            val updated = withContext(Dispatchers.IO) { api.changeSiteName(value) }
            mutable.value = mutable.value.copy(siteName = updated, adminContent = null,
                adminError = false, noticeId = R.string.admin_brand_saved)
        }
    }
    fun updateSitePreferences(preferences: SitePreferences) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val before = current.adminContent?.sitePreferences ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.SITE ||
            !verified.admin.can("settings.write") || current.busy) return
        operation {
            try {
                val saved = withContext(Dispatchers.IO) { api.updateSitePreferences(before, preferences) }
                mutable.value = mutable.value.copy(siteName = saved.appName,
                    adminContent = null, adminError = false, noticeId = R.string.admin_site_saved)
            } catch (_: SiteSettingsConflict) {
                // A second administrator changed the config. Refresh without replaying PUT.
                mutable.value = mutable.value.copy(adminContent = null,
                    adminError = false, noticeId = R.string.admin_site_changed)
            }
        }
    }
    fun saveSeoDraft(title: String, description: String) {
        val state = mutable.value
        val verified = state.session as? SessionSnapshot.Verified ?: return
        val expected = state.adminContent?.seoDraft ?: return
        if (state.screen != Screen.DASHBOARD || state.adminSection != AdminSection.SEO ||
            !verified.admin.can("seo.write") || state.busy) return
        operation {
            try {
                val saved = withContext(Dispatchers.IO) { api.saveSeoDraft(expected, title, description) }
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    noticeId = R.string.admin_seo_saved)
            } catch (_: SiteSettingsConflict) {
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    noticeId = R.string.admin_seo_conflict)
            } catch (error: HttpFailure) {
                if (error.code == 409) {
                    mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                        noticeId = R.string.admin_seo_conflict)
                } else throw error
            }
        }
    }
    fun updateAnnouncement(proposed: SiteAnnouncement) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val before = current.adminContent?.announcement ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.SITE ||
            !verified.admin.can("settings.write") || current.busy || before.format != "text") return
        operation {
            try {
                withContext(Dispatchers.IO) { api.updateAnnouncement(before, proposed) }
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    noticeId = R.string.admin_announcement_saved)
            } catch (_: SiteSettingsConflict) {
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    noticeId = R.string.admin_announcement_conflict)
            }
        }
    }
    fun inspectOperation(id: String) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val type = when (current.adminSection) {
            AdminSection.INCIDENTS -> "incident"; AdminSection.JOBS -> "job"; AdminSection.BACKUPS -> "backup"; else -> return
        }
        if (current.screen != Screen.DASHBOARD || !current.adminSection.permitted(verified.admin) ||
            current.adminContent?.rows?.none { it.id == id } != false || current.busy) return
        operation { val detail = withContext(Dispatchers.IO) { api.operation(type, id) }
            mutable.value = mutable.value.copy(selectedOperation = detail) }
    }
    fun closeOperation() { mutable.value = mutable.value.copy(selectedOperation = null) }
    fun updateAdminUser(name: String, status: String) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val before = current.userSelection ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.USERS ||
            !verified.admin.can("users.write") || !verified.admin.can("users.read") ||
            current.busy || before.id == verified.userId || before.role != "user" ||
            !before.active || before.status !in setOf("active", "disabled") ||
            current.adminContent?.users?.none { it == before } != false) return
        operation {
            try {
                withContext(Dispatchers.IO) {
                    api.updateAdminUser(before, name, status, current.adminPage, current.userQuery)
                }
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    userSelection = null, userActivity = null, userActivityError = false,
                    noticeId = R.string.admin_user_updated)
            } catch (_: AdminUserConflict) {
                mutable.value = mutable.value.copy(adminContent = null, adminError = false,
                    userSelection = null, userActivity = null, userActivityError = false,
                    noticeId = R.string.admin_user_conflict)
            }
        }
    }

    fun searchAdminUsers(raw: String) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val query = raw.trim()
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.USERS ||
            !verified.admin.can("users.read") || current.busy ||
            query.length > 100 || query.any(Char::isISOControl)) return
        mutable.value = current.copy(userQuery = query, adminPage = 1, adminContent = null,
            adminError = false, userSelection = null, userActivity = null, userActivityError = false)
        loadAdmin()
    }
    fun selectAdminUser(id: String) {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.USERS ||
            !verified.admin.can("users.read") || current.busy) return
        val selected = current.adminContent?.users?.firstOrNull { it.id == id } ?: return
        mutable.value = current.copy(userSelection = selected, userActivity = null, userActivityError = false)
        loadAdminUserActivity()
    }
    fun clearAdminUser() {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(userSelection = null, userActivity = null, userActivityError = false)
    }
    fun loadAdminUserActivity() {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        val selected = current.userSelection ?: return
        if (current.screen != Screen.DASHBOARD || current.adminSection != AdminSection.USERS ||
            !verified.admin.can("users.read") || current.busy) return
        operation {
            try {
                val activity = withContext(Dispatchers.IO) { api.adminUserActivity(selected.id) }
                if (mutable.value.userSelection?.id == selected.id && mutable.value.adminSection == AdminSection.USERS)
                    mutable.value = mutable.value.copy(userActivity = activity, userActivityError = false)
            } catch (error: HttpFailure) {
                if (error.code in setOf(401, 403, 423)) throw error
                mutable.value = mutable.value.copy(userActivityError = true)
            } catch (_: Exception) {
                mutable.value = mutable.value.copy(userActivityError = true)
            }
        }
    }
    fun selectAdmin(section: AdminSection) {
        val verified = mutable.value.session as? SessionSnapshot.Verified ?: return
        if (mutable.value.screen != Screen.DASHBOARD || !section.permitted(verified.admin)) return
        if (mutable.value.adminSection == section) return
        mutable.value = mutable.value.copy(adminSection = section, selectedOperation = null, adminPage = 1,
            adminContent = null, adminError = false, userQuery = "",
            userSelection = null, userActivity = null, userActivityError = false)
    }
    fun changeAdminPage(delta: Int) {
        val state = mutable.value
        if (state.busy || state.screen != Screen.DASHBOARD || !state.adminSection.pageable ||
            delta !in setOf(-1, 1) || delta == 1 && state.adminContent?.hasNext != true) return
        val next = state.adminPage + delta
        if (next !in 1..10000) return
        mutable.value = state.copy(adminPage = next, adminContent = null, adminError = false,
            userSelection = null, userActivity = null, userActivityError = false)
    }
    fun refreshAdmin() {
        if (mutable.value.screen != Screen.DASHBOARD || mutable.value.busy) return
        mutable.value = mutable.value.copy(adminContent = null, adminError = false,
            userSelection = null, userActivity = null, userActivityError = false)
        loadAdmin()
    }
    fun loadAdmin() {
        val current = mutable.value
        val verified = current.session as? SessionSnapshot.Verified ?: return
        if (current.screen != Screen.DASHBOARD || current.busy ||
            current.adminContent != null || !current.adminSection.permitted(verified.admin)) return
        operation {
            try {
                val section = mutable.value.adminSection
                val page = mutable.value.adminPage
                val query = if (section == AdminSection.USERS) mutable.value.userQuery else ""
                val result = withContext(Dispatchers.IO) { api.adminContent(section, page, query) }
                if (mutable.value.screen == Screen.DASHBOARD && mutable.value.adminSection == section &&
                    mutable.value.adminPage == page && mutable.value.userQuery == query)
                    mutable.value = mutable.value.copy(adminContent = result, adminError = false)
            } catch (error: HttpFailure) {
                if (error.code in setOf(401, 403, 423)) throw error
                mutable.value = mutable.value.copy(adminContent = null, adminError = true)
            } catch (_: Exception) {
                mutable.value = mutable.value.copy(adminContent = null, adminError = true)
            }
        }
    }
    fun captcha(action: String, identifier: String) = operation {
        handoff = null
        val value = withContext(Dispatchers.IO) { api.beginCaptcha(action, identifier) }
        handoff = value
        handoffAction = action
        handoffIdentifier = identifier.trim().lowercase()
        mutable.value = mutable.value.copy(screen = Screen.CAPTCHA, browserUrl = value.browserUrl)
    }
    fun browserFailed() {
        if (mutable.value.screen == Screen.CAPTCHA) captchaReturned()
        mutable.value = mutable.value.copy(noticeId = R.string.browser_unavailable)
    }
    fun captchaReturned() {
        if (mutable.value.busy) return
        val screen = when (handoffAction) {
            "register" -> Screen.REGISTER
            "forgot_password" -> Screen.FORGOT
            else -> Screen.LOGIN
        }
        mutable.value = mutable.value.copy(screen = screen, browserUrl = null, noticeId = R.string.captcha_returned)
    }
}

class MainActivity : ComponentActivity() {
    private var model: AuthViewModel? = null
    private var openUpdates by mutableStateOf(false)
    override fun onSaveInstanceState(outState: Bundle) {
        intent.data = null
        super.onSaveInstanceState(outState)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if(intent.getBooleanExtra("open_update",false)) openUpdates=true
        model?.receiveLink(intent.dataString)
        intent.data = null
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        openUpdates=intent?.getBooleanExtra("open_update",false)==true
        setContent {
            val vm: AuthViewModel = viewModel()
            model = vm
            val ui by vm.state.collectAsStateWithLifecycle()
            val language = if (resources.configuration.locales[0].language == "vi") "vi" else "en"
            LaunchedEffect(vm) {
                vm.receiveLink(intent.dataString)
                intent.data = null
                vm.connect(language)
            }
            LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.foreground() }
            LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.background() }
            NativeTheme {
                LaunchedEffect(ui.screen, ui.adminSection, ui.adminPage, ui.adminError, ui.busy) {
                    if (ui.screen == Screen.DASHBOARD && !ui.busy && ui.adminContent == null && !ui.adminError) vm.loadAdmin()
                }
                NativeUpdatesHost(stringResource(R.string.app_name),openUpdates,{openUpdates=false}) {
                    AuthScreen(ui, vm, language) { url ->
                        try { startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
                        catch (_: android.content.ActivityNotFoundException) { vm.browserFailed() }
                    }
                }
            }
        }
    }
}

@Composable internal fun AuthScreen(ui: AuthUi, vm: AuthViewModel, language: String, browser: (String) -> Unit) {
    if (ui.inboxOpen && ui.session is SessionSnapshot.Verified && ui.screen in setOf(Screen.SESSION, Screen.DASHBOARD))
        NotificationInbox(ui.inbox, ui.busy, ui.inboxError, vm::closeInbox, { vm.loadInbox() }, { vm.loadInbox(true) }, vm::readNotice)
    val snackbar = remember { SnackbarHostState() }
    val message = ui.notice ?: ui.noticeId?.let { stringResource(it) }
    LaunchedEffect(message) { message?.let { snackbar.showSnackbar(it); vm.noticeShown() } }
    BackHandler(enabled = ui.screen !in setOf(Screen.LOGIN, Screen.SESSION, Screen.DASHBOARD, Screen.CONNECT, Screen.CONNECT_ERROR)) {
        if (!ui.busy) {
            when {
                ui.screen == Screen.ADMIN_ACTION -> vm.refresh()
                ui.session != SessionSnapshot.Guest -> vm.logout()
                else -> vm.navigate(Screen.LOGIN)
            }
        }
    }
    Scaffold(snackbarHost = { SnackbarHost(snackbar) }) { padding ->
        val title = stringResource(when (ui.screen) {
            Screen.CONNECT -> R.string.loading
            Screen.CONNECT_ERROR -> if (ui.maintenance) R.string.maintenance_title else R.string.connection_failed
            Screen.DASHBOARD -> R.string.admin_dashboard
            Screen.LOGIN -> R.string.welcome_back
            Screen.REGISTER -> R.string.register
            Screen.FORGOT -> R.string.forgot
            Screen.RESET -> R.string.reset
            Screen.VERIFY -> R.string.verify
            Screen.CHALLENGE -> if (ui.challengeKind == ChallengeKind.TWO_FACTOR) R.string.two_factor else R.string.approval
            Screen.ADMIN_DEVICE -> R.string.admin_device_title
            Screen.ADMIN_ACTION -> R.string.admin_action_title
            Screen.CHANGE -> R.string.change_required
            Screen.SESSION -> R.string.signed_in
            Screen.CAPTCHA -> R.string.captcha
        })
        val subtitle = stringResource(when (ui.screen) {
            Screen.LOGIN -> R.string.login_intro
            Screen.REGISTER -> R.string.register_intro
            Screen.FORGOT -> R.string.forgot_help
            Screen.RESET, Screen.VERIFY -> R.string.link_help
            Screen.CONNECT -> R.string.loading
            Screen.CONNECT_ERROR -> R.string.empty_subtitle
            Screen.DASHBOARD -> R.string.admin_dashboard
            Screen.CHALLENGE -> R.string.challenge_intro
            Screen.ADMIN_DEVICE -> R.string.admin_device_help
            Screen.ADMIN_ACTION -> R.string.admin_action_help
            Screen.CHANGE -> R.string.change_intro
            Screen.SESSION -> R.string.session_intro
            Screen.CAPTCHA -> R.string.captcha_intro
        })
        if (ui.screen == Screen.CONNECT) {
            AppLoading(padding, stringResource(R.string.app_name))
        } else if (ui.screen == Screen.DASHBOARD) {
            val access = (ui.session as? SessionSnapshot.Verified)?.admin
            if (access != null && access.available) {
                AdminDashboard(padding, ui.siteName, access, ui.adminSection, ui.adminPage, ui.adminContent,
                    ui.busy, ui.adminError, vm::selectAdmin, vm::changeAdminPage,
                    vm::refreshAdmin, vm::refresh, vm::logout, vm::changeSiteName, vm::updateSitePreferences,
                    vm::saveSeoDraft, vm::updateAnnouncement, ui.userQuery,
                    ui.userSelection, ui.userActivity, ui.userActivityError,
                    vm::searchAdminUsers, vm::selectAdminUser, vm::clearAdminUser, vm::loadAdminUserActivity,
                    access.can("users.write"), (ui.session as SessionSnapshot.Verified).userId,
                    vm::updateAdminUser, ui.selectedOperation, vm::inspectOperation, vm::closeOperation, vm::openInbox)
            }
        } else AuthFrame(padding, title, subtitle, ui.busy, stringResource(R.string.app_name)) {
            // Form state is RAM only: no rememberSaveable/SavedState for passwords, OTPs or email tokens.
            var identifier by remember { mutableStateOf("") }
            var name by remember { mutableStateOf("") }
            key(ui.screen) {
                var password by remember { mutableStateOf("") }
                var confirm by remember { mutableStateOf("") }
                var code by remember { mutableStateOf("") }
                var link by remember { mutableStateOf("") }
                @Composable fun field(label: Int, value: String, secret: Boolean = false, email: Boolean = false, change: (String) -> Unit) {
                    AuthField(label, value, !ui.busy, secret, email, change)
                }
                @Composable fun ConfirmPassword() {
                    field(R.string.confirm_password, confirm, true) { confirm = it }
                    if (confirm.isNotEmpty() && confirm != password) {
                        Text(stringResource(R.string.password_mismatch), color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall)
                    }
                }
                @Composable fun action(label: Int, enabled: Boolean = true, click: () -> Unit) {
                    AuthAction(label, enabled, ui.busy, click)
                }
                when (ui.screen) {
                    Screen.CONNECT, Screen.CONNECT_ERROR -> {
                        Text(stringResource(if (ui.maintenance) R.string.maintenance_help else R.string.connection_help))
                        action(R.string.retry) { vm.connect(language) }
                        if (ui.maintenance) action(R.string.admin_entry) { vm.adminEntry(language) }
                    }
                    Screen.LOGIN -> {
                        val context = androidx.compose.ui.platform.LocalContext.current
                        if (ui.passkeyAvailable) action(R.string.passkey_signin) { vm.passkey(context) }
                        field(R.string.identifier, identifier, email = true) { identifier = it }
                        field(R.string.password, password, secret = true) { password = it }
                        TextButton(onClick = { vm.navigate(Screen.FORGOT) }, enabled = !ui.busy,
                            modifier = Modifier.align(Alignment.End)) {
                            Text(stringResource(R.string.forgot), style = MaterialTheme.typography.labelMedium)
                        }
                        action(R.string.login, identifier.isNotBlank() && password.isNotEmpty()) {
                            vm.login(identifier, password, true); password = ""
                        }
                        if (ui.captchaAvailable) action(R.string.captcha, identifier.isNotBlank()) {
                            vm.captcha("login", identifier); password = ""
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        if (!ui.registrationEnabled) Text(stringResource(R.string.registration_closed),
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.Center) {
                            Text(stringResource(R.string.new_here), style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.weight(1f, fill = false))
                            TextButton(onClick = { vm.navigate(Screen.REGISTER) }, enabled = !ui.busy) {
                                Text(stringResource(R.string.register))
                            }
                        }
                    }
                    Screen.REGISTER -> {
                        field(R.string.name, name) { name = it }
                        field(R.string.email, identifier, email = true) { identifier = it }
                        field(R.string.password, password, true) { password = it }
                        PasswordValidation(password)
                        ConfirmPassword()
                        var consent by remember { mutableStateOf(false) }
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(consent, enabled = !ui.busy,
                            role = Role.Checkbox) { consent = it }, verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(consent, onCheckedChange = null, enabled = !ui.busy)
                            Spacer(Modifier.width(10.dp))
                            Text(stringResource(R.string.privacy_consent), style = MaterialTheme.typography.bodyMedium)
                        }
                        TextButton(onClick = { browser("https://${BuildConfig.SITE_HOST}/privacy") }, enabled = !ui.busy) {
                            Text(stringResource(R.string.privacy_open))
                        }
                        action(R.string.register, ui.registrationEnabled && consent && name.isNotBlank() && identifier.length >= 3 && password == confirm && PasswordCriteria(password).valid) {
                            vm.register(name, identifier, password, confirm, consent); password = ""; confirm = ""
                        }
                        if (ui.captchaAvailable) action(R.string.captcha, identifier.isNotBlank()) { vm.captcha("register", identifier); password = ""; confirm = "" }
                    }
                    Screen.FORGOT -> {
                        field(R.string.identifier, identifier, email = true) { identifier = it }
                        action(R.string.send, identifier.isNotBlank()) { vm.forgot(identifier) }
                        if (ui.captchaAvailable) action(R.string.captcha, identifier.isNotBlank()) {
                            vm.captcha("forgot_password", identifier)
                        }
                        action(R.string.have_reset_link) { vm.navigate(Screen.RESET) }
                    }
                    Screen.RESET -> {
                        field(R.string.email_link, link) { link = it }
                        field(R.string.password, password, true) { password = it }
                        PasswordValidation(password)
                        ConfirmPassword()
                        action(R.string.reset, password == confirm && PasswordCriteria(password).valid) {
                            vm.reset(link, password, confirm); password = ""; confirm = ""; link = ""
                        }
                    }
                    Screen.VERIFY -> {
                        field(R.string.email_link, link) { link = it }
                        action(R.string.verify) { vm.verify(link); link = "" }
                        if (ui.session == SessionSnapshot.EmailVerificationRequired) {
                            action(R.string.resend) { vm.resend() }
                            action(R.string.recheck) { vm.refresh() }
                        } else if (ui.session == SessionSnapshot.Guest) {
                            Text(stringResource(R.string.verify_sign_in), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    Screen.CHALLENGE -> {
                        Text(stringResource(if (ui.challengeKind == ChallengeKind.TWO_FACTOR) R.string.two_factor_help else R.string.approval_help))
                        field(R.string.code, code, true) { code = it }
                        action(R.string.continue_action, code.isNotBlank() || ui.challengeKind == ChallengeKind.APPROVAL) {
                            vm.submitChallenge(code); code = ""
                        }
                    }
                    Screen.ADMIN_DEVICE, Screen.ADMIN_ACTION -> AdminVerificationForm(ui, vm)
                    Screen.CHANGE -> {
                        field(R.string.current_password, code, true) { code = it }
                        field(R.string.password, password, true) { password = it }
                        PasswordValidation(password)
                        ConfirmPassword()
                        action(R.string.reset, code.isNotEmpty() && password == confirm && PasswordCriteria(password).valid) {
                            vm.change(code, password, confirm); code = ""; password = ""; confirm = ""
                        }
                        action(R.string.logout) { vm.logout() }
                    }
                    Screen.SESSION -> {
                        Text(stringResource(if ((ui.session as? SessionSnapshot.Verified)?.admin?.available == true) R.string.admin_available else R.string.no_admin))
                        action(R.string.inbox_title) { vm.openInbox() }
                        action(R.string.recheck) { vm.refresh() }
                        action(R.string.logout) { vm.logout() }
                    }
                    Screen.DASHBOARD -> Unit
                    Screen.CAPTCHA -> {
                        Text(stringResource(R.string.captcha_help))
                        action(R.string.open_browser) { ui.browserUrl?.let(browser) }
                        action(R.string.captcha_done) { vm.captchaReturned() }
                    }
                }
                if (ui.screen in setOf(Screen.VERIFY, Screen.RESET) && ui.session != SessionSnapshot.Guest)
                    action(R.string.logout) { vm.logout() }
                else if (ui.screen !in setOf(Screen.CONNECT, Screen.CONNECT_ERROR, Screen.LOGIN, Screen.SESSION, Screen.DASHBOARD,
                    Screen.CHANGE, Screen.CAPTCHA, Screen.ADMIN_DEVICE, Screen.ADMIN_ACTION))
                    TextButton(onClick = { vm.navigate(Screen.LOGIN) }, enabled = !ui.busy,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.back_login)) }
            }
        }
    }
}
