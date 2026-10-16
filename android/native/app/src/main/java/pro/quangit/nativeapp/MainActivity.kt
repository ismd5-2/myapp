package pro.quangit.nativeapp

import android.app.Application
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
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
import pro.quangit.core.*

enum class Screen { CONNECT, LOGIN, REGISTER, FORGOT, RESET, VERIFY, CHALLENGE, CHANGE, SESSION, CAPTCHA }
data class AuthUi(val screen: Screen = Screen.CONNECT, val busy: Boolean = false, val connected: Boolean = false,
    val captchaAvailable: Boolean = false, val challengeKind: ChallengeKind? = null, val session: SessionSnapshot = SessionSnapshot.Guest,
    val notice: String? = null, val noticeId: Int? = null, val browserUrl: String? = null)

class AuthViewModel(app: Application) : AndroidViewModel(app) {
    private val api = QuangitApi(AndroidSessionVault(app))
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
    private var captchaAvailable = false
    private var language = "vi"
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
                        mutable.value = AuthUi(screen = Screen.LOGIN, connected = true, noticeId = R.string.session_revoked)
                        withContext(Dispatchers.IO) { api.clearLocalSession() }
                    }
                    SessionEvent.DISCONNECTED -> if (privateSession) {
                        mutable.value = AuthUi(screen = Screen.CONNECT, connected = false, noticeId = R.string.connection_lost)
                    }
                    SessionEvent.CONNECTED, SessionEvent.PERMISSIONS_CHANGED -> if (privateSession && job?.isActive != true) {
                        mutable.value = AuthUi(screen = Screen.CONNECT)
                        operation { showSession(withContext(Dispatchers.IO) { api.session() }, false) }
                    }
                    SessionEvent.APPROVED -> mutable.value = mutable.value.copy(noticeId = R.string.approval_received)
                    SessionEvent.REJECTED, SessionEvent.EXPIRED -> {
                        stopObserver(); challenge = null
                        mutable.value = AuthUi(screen = Screen.LOGIN, connected = true, noticeId = R.string.challenge_expired)
                    }
                }
            }
        }
    }
    fun background() {
        foreground = false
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

    private fun operation(action: suspend () -> Unit) {
        if (job?.isActive == true) return
        operationEpoch = sessionEpoch
        val expectedEpoch = sessionEpoch
        mutable.value = mutable.value.copy(busy = true, notice = null, noticeId = null)
        job = viewModelScope.launch {
            try { action() }
            catch (error: CancellationException) { throw error }
            catch (error: HttpFailure) {
                mutable.value = mutable.value.copy(notice = error.notice,
                    noticeId = if (error.notice == null) R.string.request_failed else null)
                if (error.code in setOf(401, 403, 423) && privateSession) {
                    stopObserver()
                    privateSession = false
                    withContext(Dispatchers.IO) { api.clearLocalSession() }
                    mutable.value = mutable.value.copy(screen = Screen.LOGIN, session = SessionSnapshot.Guest)
                }
            } catch (_: IllegalArgumentException) {
                mutable.value = mutable.value.copy(noticeId = R.string.invalid_fields)
            } catch (_: Exception) {
                // A transport failure after POST can mean the operation committed. Never replay it here.
                mutable.value = mutable.value.copy(noticeId = R.string.unknown_result, session = SessionSnapshot.Guest)
                if (mutable.value.screen == Screen.SESSION) mutable.value = mutable.value.copy(screen = Screen.CONNECT, connected = false)
            } finally {
                if (expectedEpoch != sessionEpoch) {
                    stopObserver()
                    privateSession = false
                    mutable.value = AuthUi(screen = Screen.LOGIN, connected = true, noticeId = R.string.session_revoked)
                } else {
                    mutable.value = mutable.value.copy(busy = false)
                    if (mutable.value.connected) pendingLink?.let { pendingLink = null; openLink(it) }
                }
            }
        }
    }
    fun noticeShown() { mutable.value = mutable.value.copy(notice = null, noticeId = null) }
    fun connect(lang: String) = operation {
        language = lang
        stopObserver()
        challenge = null
        val result = withContext(Dispatchers.IO) { api.bootstrap(lang) }
        captchaAvailable = result.methods.captcha
        showSession(result.session)
        pendingLink?.let { pendingLink = null; openLink(it) }
    }
    private fun showSession(session: SessionSnapshot, observe: Boolean = true) {
        if (operationEpoch != sessionEpoch) return
        challenge = null
        privateSession = session != SessionSnapshot.Guest
        mutable.value = AuthUi(screen = when (session) {
            SessionSnapshot.Guest -> Screen.LOGIN
            SessionSnapshot.PasswordChangeRequired -> Screen.CHANGE
            is SessionSnapshot.Verified -> Screen.SESSION
        }, busy = true, connected = true, session = session, captchaAvailable = captchaAvailable)
        if (!foreground && privateSession) mutable.value = AuthUi(screen = Screen.CONNECT, busy = true)
        // The server intentionally rejects sockets while a password change is forced.
        if (observe) { if (session is SessionSnapshot.Verified) listen() else stopObserver() }
    }
    fun refresh() {
        if (mutable.value.screen !in setOf(Screen.SESSION, Screen.CHANGE)) return
        // Hide private state before a foreground revalidation, including network failure.
        mutable.value = AuthUi(screen = Screen.CONNECT)
        connect(language)
    }
    fun navigate(screen: Screen) {
        if (mutable.value.busy) return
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
        val parsed = AccountLink.parse(raw)
        if (parsed == null) { mutable.value = mutable.value.copy(noticeId = R.string.invalid_link); return }
        if (!mutable.value.connected || mutable.value.busy) pendingLink = parsed else openLink(parsed)
    }
    private fun openLink(value: AccountLink) {
        // Receiving a link only opens a confirmation form. It never consumes the token automatically.
        stopObserver()
        privateSession = false
        challenge = null
        handoff = null
        link = value
        mutable.value = mutable.value.copy(screen = if (value.kind == AccountLinkKind.RESET) Screen.RESET else Screen.VERIFY,
            browserUrl = null)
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
    fun login(identifier: String, password: String, remember: Boolean) = operation {
        val ticket = handoff?.takeIf { handoffAction == "login" && handoffIdentifier == identifier.trim().lowercase() }
        try { finish(withContext(Dispatchers.IO) { api.login(identifier, password, remember, ticket) }) }
        finally { handoff = null }
    }
    fun submitChallenge(code: String) = operation {
        val current = challenge ?: throw IllegalArgumentException()
        finish(withContext(Dispatchers.IO) { api.challenge(current, code) })
    }
    fun register(name: String, email: String, password: String, confirm: String) = operation {
        val ticket = handoff?.takeIf { handoffAction == "register" && handoffIdentifier == email.trim().lowercase() }
        val verification = try {
            withContext(Dispatchers.IO) { api.register(name, email, password, confirm, ticket) }
        } finally { handoff = null }
        mutable.value = mutable.value.copy(screen = if (verification) Screen.VERIFY else Screen.LOGIN,
            noticeId = if (verification) R.string.verification_required else R.string.registered)
    }
    fun forgot(identifier: String) = operation {
        withContext(Dispatchers.IO) { api.forgot(identifier) }
        mutable.value = mutable.value.copy(noticeId = R.string.forgot_accepted)
    }
    fun reset(raw: String, password: String, confirm: String) = operation {
        val token = link?.takeIf { it.kind == AccountLinkKind.RESET }?.token
            ?: AccountLink.parse(raw)?.takeIf { it.kind == AccountLinkKind.RESET }?.token ?: throw IllegalArgumentException()
        withContext(Dispatchers.IO) { api.reset(token, password, confirm) }
        link = null
        showSession(SessionSnapshot.Guest)
        mutable.value = mutable.value.copy(noticeId = R.string.password_reset)
    }
    fun verify(raw: String) = operation {
        val token = link?.takeIf { it.kind == AccountLinkKind.VERIFY }?.token
            ?: AccountLink.parse(raw)?.takeIf { it.kind == AccountLinkKind.VERIFY }?.token ?: throw IllegalArgumentException()
        withContext(Dispatchers.IO) { api.verifyEmail(token) }
        link = null
        mutable.value = mutable.value.copy(screen = Screen.LOGIN, noticeId = R.string.email_verified)
    }
    fun resend(identifier: String) = operation {
        withContext(Dispatchers.IO) { api.resendVerification(identifier) }
        mutable.value = mutable.value.copy(noticeId = R.string.forgot_accepted)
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
        withContext(Dispatchers.IO) { api.adminEntry() }
        language = lang
        val result = withContext(Dispatchers.IO) { api.bootstrap(lang) }
        captchaAvailable = result.methods.captcha
        showSession(result.session)
    }
    fun captcha(action: String, identifier: String) = operation {
        handoff = null
        val value = withContext(Dispatchers.IO) { api.beginCaptcha(action, identifier) }
        handoff = value
        handoffAction = action
        handoffIdentifier = identifier.trim().lowercase()
        mutable.value = mutable.value.copy(screen = Screen.CAPTCHA, browserUrl = value.browserUrl)
    }
    fun captchaReturned() {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(screen = if (handoffAction == "register") Screen.REGISTER else Screen.LOGIN,
            browserUrl = null, noticeId = R.string.captcha_returned)
    }
}

class MainActivity : ComponentActivity() {
    private var model: AuthViewModel? = null
    override fun onSaveInstanceState(outState: Bundle) {
        intent.data = null
        super.onSaveInstanceState(outState)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        model?.receiveLink(intent.dataString)
        intent.data = null
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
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
            MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
                AuthScreen(ui, vm, language) { url ->
                    try { startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
                    catch (_: Exception) { vm.captchaReturned() }
                }
            }
        }
    }
}

@Composable private fun AuthScreen(ui: AuthUi, vm: AuthViewModel, language: String, browser: (String) -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    val message = ui.notice ?: ui.noticeId?.let { stringResource(it) }
    LaunchedEffect(message) { message?.let { snackbar.showSnackbar(it); vm.noticeShown() } }
    BackHandler(enabled = ui.screen !in setOf(Screen.LOGIN, Screen.SESSION, Screen.CONNECT)) {
        if (!ui.busy) {
            if (ui.screen == Screen.CHANGE) vm.logout() else vm.navigate(Screen.LOGIN)
        }
    }
    Scaffold(snackbarHost = { SnackbarHost(snackbar) }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding().verticalScroll(rememberScrollState())
            .padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("QuangIT", style = MaterialTheme.typography.headlineLarge)
            Text(stringResource(when (ui.screen) {
                Screen.CONNECT -> R.string.connecting
                Screen.LOGIN -> R.string.login
                Screen.REGISTER -> R.string.register
                Screen.FORGOT -> R.string.forgot
                Screen.RESET -> R.string.reset
                Screen.VERIFY -> R.string.verify
                Screen.CHALLENGE -> if (ui.challengeKind == ChallengeKind.TWO_FACTOR) R.string.two_factor else R.string.approval
                Screen.CHANGE -> R.string.change_required
                Screen.SESSION -> R.string.session_verified
                Screen.CAPTCHA -> R.string.captcha
            }), style = MaterialTheme.typography.titleLarge)
            if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            // Form state is RAM only: no rememberSaveable/SavedState for passwords, OTPs or email tokens.
            var identifier by remember { mutableStateOf("") }
            var name by remember { mutableStateOf("") }
            key(ui.screen) {
                var password by remember { mutableStateOf("") }
                var confirm by remember { mutableStateOf("") }
                var code by remember { mutableStateOf("") }
                var link by remember { mutableStateOf("") }
                var rememberSession by remember { mutableStateOf(false) }
                @Composable fun field(label: Int, value: String, secret: Boolean = false, email: Boolean = false, change: (String) -> Unit) {
                    OutlinedTextField(value, { if (it.length <= (if (secret) 128 else 2048)) change(it) },
                        label = { Text(stringResource(label)) }, enabled = !ui.busy, singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else if (email) KeyboardType.Email else KeyboardType.Text))
                }
                @Composable fun action(label: Int, enabled: Boolean = true, click: () -> Unit) {
                    Button(onClick = click, enabled = !ui.busy && enabled, modifier = Modifier.fillMaxWidth()) { Text(stringResource(label)) }
                }
                when (ui.screen) {
                    Screen.CONNECT -> {
                        Text(stringResource(R.string.connection_help))
                        action(R.string.retry) { vm.connect(language) }
                        action(R.string.admin_entry) { vm.adminEntry(language) }
                        action(R.string.forget_device) { vm.forgetDevice() }
                    }
                    Screen.LOGIN -> {
                        field(R.string.identifier, identifier, email = true) { identifier = it }
                        field(R.string.password, password, secret = true) { password = it }
                        Row { Checkbox(rememberSession, { rememberSession = it }, enabled = !ui.busy)
                            Text(stringResource(R.string.remember_session), Modifier.padding(top = 12.dp)) }
                        action(R.string.login, identifier.isNotBlank() && password.isNotEmpty()) {
                            vm.login(identifier, password, rememberSession); password = ""
                        }
                        action(R.string.captcha, ui.captchaAvailable && identifier.isNotBlank()) { vm.captcha("login", identifier); password = "" }
                        TextButton(onClick = { vm.navigate(Screen.REGISTER) }, enabled = !ui.busy) { Text(stringResource(R.string.register)) }
                        TextButton(onClick = { vm.navigate(Screen.FORGOT) }, enabled = !ui.busy) { Text(stringResource(R.string.forgot)) }
                        TextButton(onClick = { vm.navigate(Screen.VERIFY) }, enabled = !ui.busy) { Text(stringResource(R.string.verify)) }
                        action(R.string.recheck) { vm.connect(language) }
                        Text(stringResource(R.string.provider_note), style = MaterialTheme.typography.bodySmall)
                    }
                    Screen.REGISTER -> {
                        field(R.string.name, name) { name = it }
                        field(R.string.email, identifier, email = true) { identifier = it }
                        field(R.string.password, password, true) { password = it }
                        field(R.string.confirm_password, confirm, true) { confirm = it }
                        Text(stringResource(R.string.password_rule))
                        action(R.string.register, name.isNotBlank() && identifier.length >= 3 && password.length in 8..128 && password == confirm) {
                            vm.register(name, identifier, password, confirm); password = ""; confirm = ""
                        }
                        action(R.string.captcha, ui.captchaAvailable && identifier.isNotBlank()) { vm.captcha("register", identifier); password = ""; confirm = "" }
                    }
                    Screen.FORGOT -> {
                        Text(stringResource(R.string.forgot_help))
                        field(R.string.identifier, identifier, email = true) { identifier = it }
                        action(R.string.send, identifier.isNotBlank()) { vm.forgot(identifier) }
                        action(R.string.have_reset_link) { vm.navigate(Screen.RESET) }
                    }
                    Screen.RESET -> {
                        Text(stringResource(R.string.link_help))
                        field(R.string.email_link, link) { link = it }
                        field(R.string.password, password, true) { password = it }
                        field(R.string.confirm_password, confirm, true) { confirm = it }
                        Text(stringResource(R.string.password_rule))
                        action(R.string.reset, password.length in 8..128 && password == confirm) {
                            vm.reset(link, password, confirm); password = ""; confirm = ""; link = ""
                        }
                    }
                    Screen.VERIFY -> {
                        Text(stringResource(R.string.link_help))
                        field(R.string.email_link, link) { link = it }
                        action(R.string.verify) { vm.verify(link); link = "" }
                        field(R.string.identifier, identifier, email = true) { identifier = it }
                        action(R.string.resend, identifier.length >= 3) { vm.resend(identifier) }
                    }
                    Screen.CHALLENGE -> {
                        Text(stringResource(if (ui.challengeKind == ChallengeKind.TWO_FACTOR) R.string.two_factor_help else R.string.approval_help))
                        field(R.string.code, code, true) { code = it }
                        action(R.string.continue_action, code.isNotBlank() || ui.challengeKind == ChallengeKind.APPROVAL) {
                            vm.submitChallenge(code); code = ""
                        }
                    }
                    Screen.CHANGE -> {
                        field(R.string.current_password, code, true) { code = it }
                        field(R.string.password, password, true) { password = it }
                        field(R.string.confirm_password, confirm, true) { confirm = it }
                        Text(stringResource(R.string.password_rule))
                        action(R.string.reset, code.isNotEmpty() && password.length in 8..128 && password == confirm) {
                            vm.change(code, password, confirm); code = ""; password = ""; confirm = ""
                        }
                        action(R.string.logout) { vm.logout() }
                    }
                    Screen.SESSION -> {
                        Text(stringResource(if ((ui.session as? SessionSnapshot.Verified)?.admin?.available == true) R.string.admin_available else R.string.no_admin))
                        Text(stringResource(R.string.dashboard_pending))
                        action(R.string.recheck) { vm.refresh() }
                        action(R.string.logout) { vm.logout() }
                    }
                    Screen.CAPTCHA -> {
                        Text(stringResource(R.string.captcha_help))
                        action(R.string.open_browser) { ui.browserUrl?.let(browser) }
                        action(R.string.captcha_done) { vm.captchaReturned() }
                    }
                }
                if (ui.screen !in setOf(Screen.CONNECT, Screen.LOGIN, Screen.SESSION, Screen.CHANGE, Screen.CAPTCHA))
                    TextButton(onClick = { vm.navigate(Screen.LOGIN) }, enabled = !ui.busy) { Text(stringResource(R.string.back_login)) }
            }
        }
    }
}
