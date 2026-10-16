package pro.quangit.nativeapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import pro.quangit.core.QuangitApi

enum class Connection { LOADING, READY, FAILED }

class BootstrapViewModel : ViewModel() {
    private val api = QuangitApi()
    private val mutable = MutableStateFlow(Connection.LOADING)
    val state = mutable.asStateFlow()
    private var job: Job? = null
    fun connect(language: String) {
        if (job?.isActive == true) return
        mutable.value = Connection.LOADING
        job = viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { api.bootstrap(language) }
                mutable.value = Connection.READY
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { mutable.value = Connection.FAILED }
        }
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val model: BootstrapViewModel = viewModel()
            val state by model.state.collectAsStateWithLifecycle()
            val language = if (resources.configuration.locales[0].language == "vi") "vi" else "en"
            LaunchedEffect(model) { model.connect(language) }
            MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
                Surface(Modifier.fillMaxSize()) {
                    Column(
                        Modifier.safeDrawingPadding().padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("QuangIT", style = MaterialTheme.typography.headlineLarge)
                        Text(stringResource(R.string.intro))
                        Text(stringResource(when (state) {
                            Connection.LOADING -> R.string.connecting
                            Connection.READY -> R.string.ready
                            Connection.FAILED -> R.string.unavailable
                        }))
                        if (state == Connection.LOADING) CircularProgressIndicator()
                        if (state == Connection.FAILED)
                            Button(onClick = { model.connect(language) }) { Text(stringResource(R.string.retry)) }
                    }
                }
            }
        }
    }
}
