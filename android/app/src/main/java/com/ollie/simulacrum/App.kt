package com.ollie.simulacrum

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ollie.simulacrum.data.ChatTransfer
import com.ollie.simulacrum.data.PresetRepository
import com.ollie.simulacrum.ui.AppViewModel
import com.ollie.simulacrum.ui.SimulacrumTheme
import com.ollie.simulacrum.ui.components.SimulationEditorDialog
import com.ollie.simulacrum.ui.screens.ChatScreen
import com.ollie.simulacrum.ui.screens.HomeScreen
import com.ollie.simulacrum.ui.screens.SettingsScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SimulacrumApp(viewModel: AppViewModel = viewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val presets = remember { PresetRepository(context).loadAll() }
    val scope = rememberCoroutineScope()
    val systemDark = isSystemInDarkTheme()
    val darkTheme = when (state.settings.theme) {
        "light" -> false
        "dark" -> true
        else -> systemDark
    }

    SimulacrumTheme(darkTheme = darkTheme) {
        val view = LocalView.current
        SideEffect {
            (view.context as? Activity)?.window?.let { window ->
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !darkTheme
                    isAppearanceLightNavigationBars = !darkTheme
                }
            }
        }

        val snackbar = remember { SnackbarHostState() }
        LaunchedEffect(Unit) {
            viewModel.events.collect { message -> snackbar.showSnackbar(message) }
        }

        val importChat = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                try {
                    val text = withContext(Dispatchers.IO) { ChatTransfer.read(context, uri) }
                    viewModel.importSimulation(text)
                } catch (e: Exception) {
                    snackbar.showSnackbar(e.message ?: "Could not import that chat.")
                }
            }
        }

        var route by rememberSaveable { mutableStateOf("home") }
        var showNewDialog by rememberSaveable { mutableStateOf(false) }

        BackHandler(enabled = route != "home") {
            if (route.startsWith("chat/")) viewModel.closeSimulation()
            route = "home"
        }

        LaunchedEffect(state.active, state.activeLoading, route) {
            if (route.startsWith("chat/") && !state.activeLoading && state.active == null) {
                route = "home"
            }
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background),
        ) {
            when {
                state.loading -> Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator()
                }

                route == "settings" -> SettingsScreen(
                    settings = state.settings,
                    onBack = { route = "home" },
                    onSave = { viewModel.saveSettings(it) },
                    onThemeChange = { viewModel.setTheme(it) },
                    fetchModels = { baseUrl, key -> viewModel.fetchModels(baseUrl, key) },
                )

                route.startsWith("chat/") -> {
                    val simId = route.removePrefix("chat/")
                    ChatScreen(
                        simId = simId,
                        state = state,
                        presets = presets,
                        onBack = {
                            viewModel.closeSimulation()
                            route = "home"
                        },
                        onSend = { viewModel.sendMessage(it) },
                        onStop = { viewModel.stopStreaming() },
                        onRegenerate = { viewModel.regenerate() },
                        onSuggest = { draft -> viewModel.suggest(draft) },
                        onEditMessage = { id, content -> viewModel.editMessage(id, content) },
                        onUpdateSimulation = { title, prompt, model, temperature ->
                            viewModel.updateActiveSimulation(title, prompt, model, temperature)
                        },
                        onDelete = {
                            viewModel.deleteSimulation(simId)
                            route = "home"
                        },
                    )
                }

                else -> HomeScreen(
                    state = state,
                    darkTheme = darkTheme,
                    onOpen = { id ->
                        viewModel.openSimulation(id)
                        route = "chat/$id"
                    },
                    onNew = { showNewDialog = true },
                    onImport = { importChat.launch(arrayOf("*/*")) },
                    onDelete = { viewModel.deleteSimulation(it) },
                    onSettings = { route = "settings" },
                    onToggleTheme = { viewModel.setTheme(if (darkTheme) "light" else "dark") },
                )
            }

            SnackbarHost(
                hostState = snackbar,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(16.dp),
            )
        }

        if (showNewDialog) {
            SimulationEditorDialog(
                presets = presets,
                initial = null,
                onDismiss = { showNewDialog = false },
                onSave = { title, prompt, model, temperature ->
                    showNewDialog = false
                    scope.launch {
                        val simulation = viewModel.createSimulation(
                            title = title,
                            systemPrompt = prompt,
                            model = model,
                            temperature = temperature,
                        )
                        route = "chat/${simulation.id}"
                    }
                },
            )
        }
    }
}
