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
    val adminContent: AdminContent? = null, val deskFilter: DeskFilter = DeskFilter(), val shopFilter: String = "", val shopKind: String = "",
    val adminError: Boolean = false, val selectedOperation: NativeOperation? = null,
    val userQuery: String = "", val userSelection: AdminUser? = null,
    val userActivity: AdminUserActivity? = null, val userActivityError: Boolean = false,
    val publicHome: PublicHome? = null,
    val draft: TicketDraft = TicketDraft(), val preview: android.graphics.Bitmap? = null,
    val portal: Portal = Portal.HOME, val account: AccountUi = AccountUi(), val thread: SupportThread? = null,
    val cursors: List<String> = emptyList(),
    val inboxFilter: InboxFilter = InboxFilter(),
    val inboxOpen: Boolean = false, val inbox: NativeInbox? = null, val inboxError: Boolean = false)

class AuthViewModel(app: Application) : AndroidViewModel(app) {
    private val api = NativeApi("https://${BuildConfig.SITE_HOST}/", DeviceInbox.vault(app))
    private val mutable = MutableStateFlow(AuthUi())
    val state = mutable.asStateFlow()
    internal val tickets = TicketActions(api, { mutable.value }, { mutable.value = it }, ::active, { foreground }, ::operation)
    internal val member = MemberActions(api, { mutable.value }, { mutable.value = it }, ::active, { foreground }, ::operation)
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
    private var published: PublicHome? = null
    private var publicLoading = false
    fun loadPublished() {
        if (publicLoading) return
        publicLoading = true
        viewModelScope.launch {
            try {
                published = withContext(Dispatchers.IO) { api.publicHome() }
                if (foreground && mutable.value.screen == Screen.SESSION)
                    mutable.value = mutable.value.copy(publicHome = published)
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { /* The public portfolio is optional and never blocks sign-in. */ }
            finally { publicLoading = false }
        }
    }
    private var approvalLink: String? = null
    private var returnPage = Portal.HOME
    private var returnSection: AdminSection? = null
    private var dirtySecurity = false

    private fun rememberPage() {
        val state = mutable.value
        if (state.session !is SessionSnapshot.Verified) return
        returnPage = state.portal
        returnSection = state.adminSection.takeIf { state.screen in setOf(Screen.DASHBOARD, Screen.ADMIN_ACTION) }
    }
    fun backPortal() {
        when (mutable.value.portal) {
            Portal.PASSKEYS, Portal.ACTIVITY, Portal.PREFERENCES, Portal.PASSWORD -> portal(Portal.PROFILE)
            Portal.NEW_TICKET -> portal(Portal.SUPPORT)
            Portal.ACCESS -> portal(Portal.ORDERS)
            Portal.CART -> portal(Portal.PRODUCTS)
            else -> goHome()
        }
    }
    fun goHome() {
        val state = mutable.value
        if (state.busy) return
        returnSection = null
        returnPage = Portal.HOME
        approvalLink = null
        if (state.session == SessionSnapshot.Guest) navigate(Screen.SESSION)
        else if (state.session is SessionSnapshot.Verified) portal(Portal.HOME)
    }
    fun openAdmin() {
        val state = mutable.value
        val verified = state.session as? SessionSnapshot.Verified ?: return
        if (state.busy || !foreground) return
        if (verified.admin.available) mutable.value = state.copy(screen = Screen.DASHBOARD, account = AccountUi())
        else if (state.adminVerification != null) mutable.value = state.copy(screen = Screen.ADMIN_DEVICE, account = AccountUi())
    }
    fun portal(page: Portal, target: String? = null) {
        val state = mutable.value
        if (state.busy || !foreground || state.session !is SessionSnapshot.Verified) return
        mutable.value = AuthUi(screen = Screen.SESSION, publicHome = published, session = state.session, portal = page,
            siteName = state.siteName, adminVerification = state.adminVerification, connected = true,
            passkeyAvailable = passkeyAvailable, account = AccountUi(focusApproval = target, unread = state.account.unread))
    }

    private fun active(owner: String) = foreground && privateSession && operationEpoch == sessionEpoch &&
        (mutable.value.session as? SessionSnapshot.Verified)?.userId == owner

    private suspend fun <T> optionalRead(read: () -> T): T? = try {
        withContext(Dispatchers.IO) { read() }
    } catch (error: CancellationException) { throw error }
    catch (error: HttpFailure) {
        if (error.code in setOf(401, 423)) throw error
        if (error.code == 403 && error.key != "errors.forbidden") throw error
        null
    } catch (_: java.io.IOException) { null }

    fun loadPortal(append: Boolean = false) {
        val state = mutable.value
        val owner = (state.session as? SessionSnapshot.Verified)?.userId ?: return
        if (state.screen != Screen.SESSION || !foreground || state.busy) return
        val cursor = if (append) state.account.page?.cursor ?: return else null
        operation {
            val page = state.portal
            var next = state.account.copy(loaded = true, failed = false)
            when (page) {
                Portal.ADDONS -> {
                    val entries = optionalRead { api.myAddons() }
                    next = next.copy(addons = entries, failed = entries == null)
                }
                Portal.NEW_TICKET -> {
                    val categories = optionalRead { api.categories() }
                    next = next.copy(categories = categories, failed = categories == null)
                }
                Portal.CART -> {
                    val cart = optionalRead { api.cart(owner) }
                    val balance = optionalRead { api.walletBalance(owner) }
                    next = next.copy(cart = cart, balance = balance, failed = cart == null || balance == null)
                }
                Portal.HOME -> {
                    val summary = optionalRead { api.home() }
                    val inbox = optionalRead { api.inbox() }
                    next = next.copy(home = summary, unread = inbox?.unread, failed = summary == null,
                        hasApproval = inbox?.items?.any { it.approvalId != null } == true)
                }
                Portal.PROFILE, Portal.PASSKEYS -> {
                    val profile = optionalRead { api.profile() }
                    if (profile != null && profile.id != owner) throw HttpFailure(401)
                    val credentials = if (page == Portal.PASSKEYS) optionalRead { api.savedPasskeys() } else emptyList()
                    next = next.copy(profile = profile, passkeys = credentials.orEmpty(),
                        failed = profile == null || credentials == null)
                }
                Portal.PASSWORD -> Unit
                Portal.PREFERENCES -> {
                    val prefs = optionalRead { api.preferences() }
                    next = next.copy(preferences = prefs, failed = prefs == null)
                }
                Portal.SECURITY -> {
                    val security = optionalRead { api.security() }
                    next = next.copy(security = security, failed = security == null)
                }
                else -> {
                    val type = page.list ?: return@operation
                    if (!append) {
                        next = when (page) {
                            Portal.PRODUCTS -> next.copy(cart = optionalRead { api.cart(owner) })
                            Portal.WALLET -> next.copy(balance = optionalRead { api.walletBalance(owner) })
                            Portal.DEPOSITS -> next.copy(rules = optionalRead { api.depositRules() })
                            Portal.AFFILIATE -> next.copy(referral = optionalRead { api.referralSummary() })
                            else -> next
                        }
                    }
                    val data = optionalRead { api.accountPage(type, cursor, state.account.search, state.account.kind) }
                    val partial = when (page) {
                        Portal.PRODUCTS -> next.cart == null
                        Portal.WALLET -> next.balance == null
                        Portal.DEPOSITS -> next.rules == null
                        Portal.AFFILIATE -> next.referral == null
                        else -> false
                    }
                    val rows = if (append) (state.account.page?.rows.orEmpty() + data?.rows.orEmpty()).takeLast(120)
                        else data?.rows.orEmpty()
                    next = next.copy(page = if (append && data == null) state.account.page else data?.copy(rows = rows),
                        failed = data == null || partial)
                }
            }
            if (active(owner) && mutable.value.portal == page) mutable.value = mutable.value.copy(account = next)
        }
    }
    private fun accountWrite(page: Portal, mutation: suspend (String) -> Unit) {
        val state = mutable.value
        val session = state.session as? SessionSnapshot.Verified ?: return
        if (state.busy || state.screen != Screen.SESSION || state.portal != page || !foreground) return
        operation {
            mutation(session.userId)
            if (active(session.userId) && mutable.value.portal == page) {
                mutable.value = mutable.value.copy(account = AccountUi(), noticeId = R.string.account_saved)
            }
        }
    }
    fun savePreferences(next: NotificationPrefs) = accountWrite(Portal.PREFERENCES) {
        val current = mutable.value.account.preferences ?: throw IllegalArgumentException()
        withContext(Dispatchers.IO) { api.updatePreferences(current, next) }
    }
    fun renamePasskey(key: SavedPasskey, name: String) = accountWrite(Portal.PASSKEYS) { owner ->
        val account = mutable.value.account
        require(account.profile?.id == owner && key in account.passkeys)
        withContext(Dispatchers.IO) { api.renamePasskey(key.id, name) }
    }
    fun removePasskey(key: SavedPasskey, password: String, code: String) = accountWrite(Portal.PASSKEYS) { owner ->
        val account = mutable.value.account
        val profile = requireNotNull(account.profile)
        require(profile.id == owner && key in account.passkeys && (!profile.twoFactor || validCode(code, true)))
        withContext(Dispatchers.IO) { api.removePasskey(key.id, password, code) }
    }
    fun saveName(name: String) = accountWrite(Portal.PROFILE) { owner ->
        val result = withContext(Dispatchers.IO) { api.updateProfile(name) }
        if (result.id != owner) throw HttpFailure(401)
    }
    fun saveSecurity(alerts: Boolean, approval: Boolean, password: String) = accountWrite(Portal.SECURITY) {
        withContext(Dispatchers.IO) { api.updateSecurity(alerts, approval, password) }
    }
    fun locateDevice(device: LoginDevice) {
        val state = mutable.value
        val owner = (state.session as? SessionSnapshot.Verified)?.userId ?: return
        if (state.busy || !foreground || state.screen != Screen.SESSION || state.portal != Portal.SECURITY ||
            state.account.security?.pending?.contains(device) != true) return
        operation {
            val location = optionalRead { api.approvalLocation(device.id) }.orEmpty()
            if (active(owner) && mutable.value.account.security?.pending?.contains(device) == true) {
                val current = mutable.value.account
                mutable.value = mutable.value.copy(account = current.copy(locations = current.locations + (device.id to location)))
            }
        }
    }
    fun decideDevice(device: LoginDevice, approve: Boolean) = accountWrite(Portal.SECURITY) {
        require(mutable.value.account.security?.pending?.contains(device) == true)
        try { withContext(Dispatchers.IO) { api.decide(device.id, approve) } }
        catch (error: HttpFailure) {
            if (error.code == 409) dirtySecurity = true
            throw error
        }
    }
    fun revokeDevice(device: LoginDevice) = accountWrite(Portal.SECURITY) {
        require(!device.current && mutable.value.account.security?.sessions?.contains(device) == true)
        if (withContext(Dispatchers.IO) { api.revokeDevice(device.id) }) showSession(SessionSnapshot.Guest)
    }
    fun enroll(context: android.content.Context, name: String, password: String, code: String) {
        val state = mutable.value
        val owner = (state.session as? SessionSnapshot.Verified)?.userId ?: return
        if (!passkeyAvailable || state.portal != Portal.PASSKEYS || state.account.profile?.id != owner || !foreground) return
        operation {
            try {
                val options = withContext(Dispatchers.IO) { api.registerPasskey(name, password, code) }
                if (!active(owner)) return@operation
                val credential = NativePasskeys.create(context, options.optionsJson)
                // A system credential sheet may have stopped the Activity. Recheck the owner
                // without disturbing the session-bound challenge or rotating its CSRF cookie.
                if (!privateSession || operationEpoch != sessionEpoch) return@operation
                if (!active(owner) && withContext(Dispatchers.IO) { api.profile().id } != owner) throw HttpFailure(401)
                if (!privateSession || operationEpoch != sessionEpoch) return@operation
                withContext(Dispatchers.IO) { api.completeRegistration(options, credential) }
                if (active(owner)) mutable.value = mutable.value.copy(account = AccountUi(), noticeId = R.string.account_saved)
            } catch (_: androidx.credentials.exceptions.CreateCredentialCancellationException) {
                mutable.value = mutable.value.copy(noticeId = R.string.passkey_cancelled)
            } catch (_: androidx.credentials.exceptions.CreateCredentialException) {
                mutable.value = mutable.value.copy(noticeId = R.string.passkey_unavailable)
            }
        }
    }
    fun openTicket(id: String) {
        val state = mutable.value
        val session = state.session as? SessionSnapshot.Verified ?: return
        val staff = state.screen == Screen.DASHBOARD
        if (!foreground || state.busy) return
        if (staff) {
            if (state.adminSection != AdminSection.SUPPORT || !AdminSection.SUPPORT.permitted(session.admin) ||
                state.adminContent?.rows?.none { it.id == id } != false) return
        } else if (state.screen != Screen.SESSION || state.portal != Portal.SUPPORT ||
            state.account.page?.rows?.none { it.ticketId == id } != false) return
        operation {
            val thread = withContext(Dispatchers.IO) { api.thread(staff, id) }
            if (active(session.userId)) mutable.value = mutable.value.copy(thread = thread)
        }
    }
    fun closeTicket() {
        if (!mutable.value.busy) mutable.value = mutable.value.copy(thread = null, draft = TicketDraft(), preview = null)
    }
    fun readAll() {
        val state = mutable.value
        val owner = (state.session as? SessionSnapshot.Verified)?.userId ?: return
        if (!state.inboxOpen || !foreground || state.busy) return
        operation {
            withContext(Dispatchers.IO) { api.markAllRead() }
            if (active(owner)) inboxDirty = true
        }
    }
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
                        rememberPage()
                        mutable.value = AuthUi(screen = Screen.CONNECT_ERROR, connected = false)
                    }
                    SessionEvent.CONNECTED, SessionEvent.PERMISSIONS_CHANGED -> if (privateSession &&
                        (event == SessionEvent.PERMISSIONS_CHANGED || mutable.value.screen == Screen.CONNECT_ERROR)) {
                        rememberPage()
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
                    SessionEvent.IMPORTANT_NOTIFICATION, SessionEvent.INBOX_REFRESH -> if (privateSession) {
                        val state = mutable.value
                        if (state.portal == Portal.SECURITY && state.screen == Screen.SESSION) {
                            if (state.busy) dirtySecurity = true
                            else mutable.value = state.copy(account = state.account.copy(loaded = false))
                        } else if (state.portal == Portal.HOME && !state.inboxOpen && state.screen == Screen.SESSION) {
                            mutable.value = state.copy(account = state.account.copy(loaded = false))
                        }
                        if (event == SessionEvent.IMPORTANT_NOTIFICATION)
                            mutable.value = mutable.value.copy(noticeId = R.string.inbox_new)
                        if (mutable.value.inboxOpen) { inboxDirty = true; if (job?.isActive != true) loadInbox() }
                    }
                    SessionEvent.REJECTED, SessionEvent.EXPIRED -> if (challenge?.kind == ChallengeKind.APPROVAL) {
                        stopObserver(); challenge = null
                        mutable.value = loginState(if (event == SessionEvent.REJECTED) R.string.approval_denied else R.string.challenge_expired)
                    }
                }
            }
        }
    }
    fun background() {
        rememberPage()
        foreground = false
        DeviceInbox.foreground(getApplication(), false)
        inboxDirty = false
        stopObserver()
        if (privateSession) mutable.value = AuthUi(screen = Screen.CONNECT)
    }
    fun foreground() {
        foreground = true
        DeviceInbox.foreground(getApplication(), true)
        if (privateSession) connect(language)
        else if (challenge?.kind == ChallengeKind.APPROVAL) listen(challenge)
    }
    override fun onCleared() { stopObserver(); super.onCleared() }
    private var pendingLink: AccountLink? = null

    private suspend fun handleFailure(error: HttpFailure) {
        val current = mutable.value
        when {
            error.key == "login_security.invalid" && challenge?.kind == ChallengeKind.APPROVAL -> {
                stopObserver()
                challenge = null
                mutable.value = loginState(R.string.challenge_expired)
            }
            error.key == "auth.registration_disabled" -> {
                registrationEnabled = false
                showSession(SessionSnapshot.Guest)
                mutable.value = mutable.value.copy(noticeId = R.string.registration_closed)
            }
            privateSession && current.screen == Screen.SESSION && current.portal in setOf(Portal.CART, Portal.AFFILIATE) &&
                error.code == 403 && error.key == "auth.reauthentication_required" -> {
                val methods = try { withContext(Dispatchers.IO) { api.reauthMethods() } }
                catch (cancel: CancellationException) { throw cancel }
                catch (_: Exception) { null }
                if (foreground && operationEpoch == sessionEpoch && mutable.value.screen == Screen.SESSION) {
                    if (methods == null) mutable.value = AuthUi(screen = Screen.CONNECT_ERROR)
                    else mutable.value = current.copy(account = current.account.copy(verification = methods))
                }
            }
            privateSession && error.code == 403 && current.screen != Screen.CONNECT -> {
                rememberPage()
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
                        } else if (mutable.value.screen == Screen.SESSION) {
                            mutable.value = mutable.value.copy(account = AccountUi(loaded = true, failed = true), notice = error.notice)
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
                    if (foreground && privateSession && mutable.value.screen == Screen.CONNECT) {
                        viewModelScope.launch { yield(); connect(language) }
                    }
                    if (dirtySecurity) {
                        dirtySecurity = false
                        if (mutable.value.portal == Portal.SECURITY)
                            mutable.value = mutable.value.copy(account = mutable.value.account.copy(loaded = false))
                    }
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
    fun closeInbox() { inboxDirty = false; mutable.value = mutable.value.copy(inboxOpen = false, inbox = null, inboxFilter = InboxFilter(), inboxError = false) }
    fun filterInbox(filter: InboxFilter) {
        val current = mutable.value
        if (!foreground || !current.inboxOpen || current.busy || !privateSession) return
        mutable.value = current.copy(inboxFilter = filter, inbox = null, inboxError = false)
        loadInbox()
    }
    fun deviceNotices(owner: String, enabled: Boolean) {
        val state = mutable.value
        if (!foreground || state.screen != Screen.SESSION || state.portal != Portal.PREFERENCES || state.busy ||
            (state.session as? SessionSnapshot.Verified)?.userId != owner) return
        if (!enabled) {
            DeviceInbox.disable(getApplication())
            mutable.value = state.copy(noticeId = R.string.device_off)
            return
        }
        operation {
            val latest = withContext(Dispatchers.IO) {
                val saved = DeviceInbox.vault(getApplication()).snapshot() ?: return@withContext null
                saved.fill(0)
                api.inbox()
            }
            if (active(owner) && mutable.value.portal == Portal.PREFERENCES) {
                if (latest == null) {
                    mutable.value = mutable.value.copy(noticeId = R.string.device_remember)
                    return@operation
                }
                val ok = runCatching { DeviceInbox.enable(getApplication(), owner, latest) }.getOrDefault(false)
                mutable.value = mutable.value.copy(noticeId = if (ok) R.string.device_on else R.string.device_blocked)
            }
        }
    }
    fun loadInbox(append: Boolean = false) {
        val current = mutable.value
        if (!foreground || !privateSession || !current.inboxOpen || job?.isActive == true) return
        val owner = (current.session as? SessionSnapshot.Verified)?.userId ?: return
        val cursor = if (append) current.inbox?.nextCursor ?: return else null
        val epoch = sessionEpoch
        inboxDirty = false
        operation {
            try {
                val result = withContext(Dispatchers.IO) { api.inbox(cursor, current.inboxFilter) }
                if (!foreground || !privateSession || sessionEpoch != epoch || !mutable.value.inboxOpen) return@operation
                if (!append && current.inboxFilter == InboxFilter()) DeviceInbox.seen(getApplication(), owner, result)
                val items = if (append) ((mutable.value.inbox?.items ?: emptyList()) + result.items).distinctBy { it.id }.takeLast(100) else result.items
                mutable.value = mutable.value.copy(inbox = result.copy(items = items), inboxError = false,
                    account = mutable.value.account.copy(unread = result.unread))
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
        if (!mutable.value.inboxOpen || mutable.value.busy) return
        operation {
            withContext(Dispatchers.IO) { if (item.read) api.markUnread(id) else api.readNotification(id) }
            if (!foreground || !mutable.value.inboxOpen) return@operation
            if (mutable.value.inboxFilter.unread) inboxDirty = true
            val inbox = mutable.value.inbox ?: return@operation
            val count = (inbox.unread + if (item.read) 1 else -1).coerceAtLeast(0)
            mutable.value = mutable.value.copy(inbox = inbox.copy(items = inbox.items.map {
                if (it.id == id) it.copy(read = !item.read) else it }, unread = count),
                account = mutable.value.account.copy(unread = count))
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
        showSession(result.session, publicHome = true)
    }
    private fun showSession(result: SessionSnapshot, observe: Boolean = true, publicHome: Boolean = false) {
        if (operationEpoch != sessionEpoch) return
        challenge = null
        // A device proof protects Admin only. An unverified device receives no admin grants.
        val methods = (result as? SessionSnapshot.AdminVerificationRequired)?.methods
        val session = if (result is SessionSnapshot.AdminVerificationRequired)
            SessionSnapshot.Verified(result.userId, AdminAccess(false, emptySet())) else result
        privateSession = session != SessionSnapshot.Guest
        DeviceInbox.reconcile(getApplication(), (session as? SessionSnapshot.Verified)?.userId)
        if (session is SessionSnapshot.Verified && foreground && LiveInboxService.status.value == 0) {
            val app = getApplication<Application>()
            val sub = DeviceInbox.realtime(app)
            if (sub != null && sub.owner == noticeOwner(session.userId)) DeviceInbox.setLive(app, sub.owner, true)
        }
        if (session !is SessionSnapshot.Verified) tickets.reset()
        if (!privateSession) { permissionsDirty = false; returnSection = null; returnPage = Portal.HOME }
        val focus = if (session is SessionSnapshot.Verified) approvalLink else null
        val section = returnSection?.takeIf {
            focus == null && session is SessionSnapshot.Verified && it.permitted(session.admin)
        }
        val target = when (session) {
            SessionSnapshot.Guest -> if (publicHome && approvalLink == null) Screen.SESSION else Screen.LOGIN
            SessionSnapshot.PasswordChangeRequired -> Screen.CHANGE
            SessionSnapshot.EmailVerificationRequired -> Screen.VERIFY
            is SessionSnapshot.AdminVerificationRequired -> Screen.ADMIN_DEVICE
            is SessionSnapshot.Verified -> if (section != null) Screen.DASHBOARD else Screen.SESSION
        }
        mutable.value = AuthUi(screen = target, publicHome = published, connected = true, busy = true, session = session,
            captchaAvailable = captchaAvailable, passkeyAvailable = passkeyAvailable, siteName = mutable.value.siteName,
            registrationEnabled = registrationEnabled, adminVerification = methods, adminSection = section ?: AdminSection.OVERVIEW,
            portal = if (focus != null) Portal.SECURITY else returnPage, account = AccountUi(focusApproval = focus))
        if (foreground) {
            if (focus != null) approvalLink = null
            returnPage = Portal.HOME
            returnSection = null
        } else if (privateSession) mutable.value = AuthUi(screen = Screen.CONNECT, busy = true)
        if (session !is SessionSnapshot.Verified) stopObserver() else if (observe) listen()
    }
    fun refresh() {
        if (mutable.value.busy || mutable.value.screen !in setOf(Screen.SESSION, Screen.DASHBOARD, Screen.CHANGE,
            Screen.ADMIN_ACTION, Screen.ADMIN_DEVICE, Screen.VERIFY)) return
        rememberPage()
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
        if (value.kind == AccountLinkKind.APPROVAL) {
            when {
                mutable.value.session is SessionSnapshot.Verified -> portal(Portal.SECURITY, value.token)
                challenge != null -> mutable.value = mutable.value.copy(noticeId = R.string.approval_waiting)
                else -> {
                    approvalLink = value.token
                    if (!privateSession) navigate(Screen.LOGIN)
                }
            }
            return
        }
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
        val next = withContext(Dispatchers.IO) { api.challenge(current, code) }
        if (current !== challenge) return@operation
        finish(next)
        if (next is LoginStep.Pending && current.kind == ChallengeKind.APPROVAL)
            mutable.value = mutable.value.copy(noticeId = R.string.approval_waiting)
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
        returnSection = returnSection ?: AdminSection.OVERVIEW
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
        DeviceInbox.disable(getApplication())
        stopObserver()
        privateSession = false
        approvalLink = null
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
        mutable.value = current.copy(userSelection = selected, userActivity = null, userActivityError = false,
            adminContent = current.adminContent?.copy(drill = null))
        loadAdminUserActivity()
    }
    fun clearAdminUser() {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(userSelection = null, userActivity = null, userActivityError = false,
            adminContent = mutable.value.adminContent?.copy(drill = null))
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
        mutable.value = mutable.value.copy(adminSection = section, selectedOperation = null, deskFilter = DeskFilter(), shopFilter = "", shopKind = "", adminPage = 1, cursors = emptyList(),
            adminContent = null, adminError = false, userQuery = "",
            userSelection = null, userActivity = null, userActivityError = false)
    }
    fun changeAdminPage(delta: Int) {
        val state = mutable.value
        if (state.busy || state.screen != Screen.DASHBOARD || !state.adminSection.pageable ||
            delta !in setOf(-1, 1) || delta == 1 && state.adminContent?.hasNext != true) return
        val next = state.adminPage + delta
        if (next !in 1..10000) return
        val cursors = if (state.adminSection !in setOf(AdminSection.CATEGORIES, AdminSection.SMTP, AdminSection.TASKS, AdminSection.OUTBOX, AdminSection.SYSTEM, AdminSection.ORDERS, AdminSection.PRODUCTS, AdminSection.DEPOSITS, AdminSection.AFFILIATE, AdminSection.SUPPORT)) emptyList()
            else if (delta == 1) state.cursors + (state.adminContent?.nextCursor ?: return) else state.cursors.dropLast(1)
        mutable.value = state.copy(adminPage = next, cursors = cursors, adminContent = null, adminError = false,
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
                val query = when (section) {
                    AdminSection.USERS -> current.userQuery
                    AdminSection.PRODUCTS -> current.shopFilter
                    else -> ""
                }
                val status = if (section == AdminSection.ORDERS) current.shopFilter else ""
                val result = withContext(Dispatchers.IO) { api.adminPage(section, page, query, current.cursors.lastOrNull(), status, current.shopKind, current.deskFilter) }
                if (active(verified.userId) && mutable.value.screen == Screen.DASHBOARD && mutable.value.adminSection == section &&
                    mutable.value.adminPage == page && mutable.value.userQuery == current.userQuery && mutable.value.shopFilter == current.shopFilter &&
                    mutable.value.shopKind == current.shopKind && mutable.value.deskFilter == current.deskFilter)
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
    private var openInbox by mutableStateOf<String?>(null)
    private fun readInboxIntent(source: Intent) {
        if (source.action == DeviceInbox.OPEN && source.data == null) {
            openInbox = source.getStringExtra("subscription")
            source.removeExtra("subscription")
        }
    }
    override fun onSaveInstanceState(outState: Bundle) {
        intent.data = null
        super.onSaveInstanceState(outState)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readInboxIntent(intent)
        if(intent.getBooleanExtra("open_update",false)) openUpdates=true
        model?.receiveLink(intent.dataString)
        intent.data = null
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        readInboxIntent(intent)
        openUpdates=intent?.getBooleanExtra("open_update",false)==true
        setContent {
            val vm: AuthViewModel = viewModel()
            model = vm
            val ui by vm.state.collectAsStateWithLifecycle()
            val language = if (resources.configuration.locales[0].language == "vi") "vi" else "en"
            LaunchedEffect(vm) {
                vm.receiveLink(intent.dataString)
                intent.data = null
                // Rotation retains the ViewModel and its pending OTP or approval challenge.
                if (vm.state.value.screen == Screen.CONNECT) vm.connect(language)
            }
            LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.foreground() }
            LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.background() }
            LaunchedEffect(openInbox, ui.session, ui.busy, ui.screen) {
                val token = openInbox ?: return@LaunchedEffect
                if (ui.busy || ui.screen == Screen.CONNECT) return@LaunchedEffect
                openInbox = null
                val owner = (ui.session as? SessionSnapshot.Verified)?.userId ?: return@LaunchedEffect
                if (ui.screen in setOf(Screen.SESSION, Screen.DASHBOARD) &&
                    DeviceInbox.target(applicationContext, token, owner)) vm.openInbox()
            }
            NativeTheme {
                LaunchedEffect(ui.screen, ui.adminSection, ui.adminPage, ui.adminContent == null, ui.adminError, ui.busy) {
                    if (ui.screen == Screen.DASHBOARD && !ui.busy && ui.adminContent == null && !ui.adminError) vm.loadAdmin()
                }
                LaunchedEffect(ui.screen, ui.portal) {
                    if (ui.screen == Screen.SESSION && ui.portal == Portal.HOME) vm.loadPublished()
                }
                LaunchedEffect(ui.screen, ui.session, ui.portal, ui.account.loaded, ui.busy, ui.inboxOpen) {
                    if (ui.screen == Screen.SESSION && ui.session is SessionSnapshot.Verified &&
                        !ui.account.loaded && !ui.busy && !ui.inboxOpen) vm.loadPortal()
                }
                val picker = androidx.activity.compose.rememberLauncherForActivityResult(
                    androidx.activity.result.contract.ActivityResultContracts.GetContent(), vm.tickets::result)
                LaunchedEffect(vm.tickets.returned, ui.busy, ui.connected, ui.session) {
                    vm.tickets.resume(applicationContext)
                }
                CompositionLocalProvider(LocalTicketPicker provides {
                    if (vm.tickets.prepare()) {
                        try { picker.launch("image/*") }
                        catch (_: android.content.ActivityNotFoundException) { vm.tickets.result(null); vm.browserFailed() }
                    }
                }) {
                NativeUpdatesHost(stringResource(R.string.app_name),openUpdates,{openUpdates=false}) {
                    AuthScreen(ui, vm, language) { url ->
                        try {
                            val uri = android.net.Uri.parse(url)
                            val action = if (uri.scheme in setOf("sms", "mailto")) Intent.ACTION_SENDTO else Intent.ACTION_VIEW
                            startActivity(Intent(action, uri))
                        }
                        catch (_: android.content.ActivityNotFoundException) { vm.browserFailed() }
                    }
                }
                }
            }
        }
    }
}

@Composable internal fun AuthScreen(ui: AuthUi, vm: AuthViewModel, language: String, browser: (String) -> Unit) {
    if (ui.inboxOpen && ui.session is SessionSnapshot.Verified && ui.screen in setOf(Screen.SESSION, Screen.DASHBOARD))
        NotificationInbox(ui.inbox, ui.busy, ui.inboxError, vm::closeInbox, { vm.loadInbox() }, { vm.loadInbox(true) }, vm::readNotice,
            vm::readAll, { id -> vm.closeInbox(); vm.portal(Portal.SECURITY, id) }, ui.inboxFilter, vm::filterInbox)
    ui.thread?.let { SupportDialog(it, ui, vm) }
    if (ui.screen == Screen.SESSION && ui.session is SessionSnapshot.Verified) MemberDialogs(ui, vm)
    val snackbar = remember { SnackbarHostState() }
    val message = ui.notice ?: ui.noticeId?.let { stringResource(it) }
    LaunchedEffect(message) { message?.let { snackbar.showSnackbar(it); vm.noticeShown() } }
    BackHandler(enabled = ui.screen !in setOf(Screen.CONNECT, Screen.CONNECT_ERROR) &&
        (ui.screen != Screen.SESSION || ui.portal != Portal.HOME)) {
        if (!ui.busy) {
            when {
                ui.screen == Screen.SESSION -> vm.backPortal()
                ui.screen == Screen.DASHBOARD ||
                    ui.screen == Screen.LOGIN || ui.screen == Screen.ADMIN_DEVICE && ui.session is SessionSnapshot.Verified -> vm.goHome()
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
        } else if (ui.screen == Screen.SESSION) {
            PortalScreen(padding, ui, vm, browser)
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
                    vm::updateAdminUser, ui.selectedOperation, vm::inspectOperation, vm::closeOperation, vm::openInbox,
                    vm::goHome, vm::openTicket, { browser("https://${BuildConfig.SITE_HOST}/admin") }, vm.member::review,
                    ui.shopFilter, ui.shopKind, vm.member::filterShop, vm.member::refund, vm.member::saveItem,
                    ui.deskFilter, vm.member::deskFilter, vm.member::deskAction, vm.member::drill)
            }
        } else AuthFrame(padding, title, subtitle, ui.busy, stringResource(R.string.app_name)) {
            // Form state is RAM only: no rememberSaveable/SavedState for passwords, OTPs or email tokens.
            var identifier by remember { mutableStateOf("") }
            var name by remember { mutableStateOf("") }
            key(ui.screen, ui.challengeKind) {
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
                        val approval = ui.challengeKind == ChallengeKind.APPROVAL
                        VerificationCode(code, !ui.busy, allowRecovery = !approval) { code = it }
                        action(if (approval && code.isEmpty()) R.string.check_approval else R.string.continue_action,
                            validCode(code, !approval) || approval && code.isEmpty()) {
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
                    Screen.SESSION -> Unit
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
