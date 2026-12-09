package com.ollie.simulacrum.ui

import android.app.Application
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ollie.simulacrum.data.ChatApi
import com.ollie.simulacrum.data.ChatTransfer
import com.ollie.simulacrum.data.Message
import com.ollie.simulacrum.data.Settings
import com.ollie.simulacrum.data.SettingsStore
import com.ollie.simulacrum.data.Simulation
import com.ollie.simulacrum.data.SimulationStore
import com.ollie.simulacrum.data.SimulationSummary
import com.ollie.simulacrum.data.toSummary
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class UiState(
    val loading: Boolean = true,
    val settings: Settings = Settings(),
    val summaries: List<SimulationSummary> = emptyList(),
    val active: Simulation? = null,
    val activeLoading: Boolean = false,
    val streaming: Boolean = false,
    val streamText: String = "",
)

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val settingsStore = SettingsStore(application)
    private val simulationStore = SimulationStore(application)
    private val api = ChatApi()

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val events: SharedFlow<String> = _events.asSharedFlow()

    private var streamJob: Job? = null

    init {
        viewModelScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                settingsStore.load() to simulationStore.list()
            }
            _state.update {
                it.copy(
                    loading = false,
                    settings = loaded.first,
                    summaries = loaded.second.map { sim -> sim.toSummary() },
                )
            }
        }
    }

    fun saveSettings(settings: Settings) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { settingsStore.save(settings) }
            _state.update { it.copy(settings = settings) }
            _events.tryEmit("Settings saved.")
        }
    }

    fun setTheme(theme: String) {
        val next = _state.value.settings.copy(theme = theme)
        viewModelScope.launch {
            withContext(Dispatchers.IO) { settingsStore.save(next) }
            _state.update { it.copy(settings = next) }
        }
    }

    suspend fun fetchModels(baseUrl: String, apiKey: String): List<String> =
        api.fetchModels(baseUrl, apiKey)

    suspend fun suggest(draft: String): String {
        val current = _state.value
        val simulation = current.active ?: error("No simulation open.")
        return api.suggestReply(current.settings, simulation, draft.trim().take(4000))
    }

    fun importSimulation(text: String) {
        viewModelScope.launch {
            val simulation = try {
                withContext(Dispatchers.IO) {
                    ChatTransfer.parse(text).also { simulationStore.save(it) }
                }
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not import that chat.")
                return@launch
            }
            _state.update { it.copy(summaries = replaceSummary(it.summaries, simulation)) }
            _events.tryEmit("Imported “${simulation.title}”.")
        }
    }

    fun openSimulation(id: String) {
        streamJob?.cancel()
        _state.update {
            it.copy(active = null, activeLoading = true, streaming = false, streamText = "")
        }
        viewModelScope.launch {
            val simulation = withContext(Dispatchers.IO) { simulationStore.load(id) }
            if (simulation == null) {
                _state.update { it.copy(activeLoading = false) }
                _events.tryEmit("Simulation not found.")
            } else {
                _state.update { it.copy(active = simulation, activeLoading = false) }
            }
        }
    }

    fun closeSimulation() {
        streamJob?.cancel()
    }

    suspend fun createSimulation(
        title: String,
        systemPrompt: String,
        model: String,
        temperature: Float?,
    ): Simulation {
        val simulation = Simulation(
            title = title.trim().ifBlank { "Untitled simulation" },
            systemPrompt = systemPrompt,
            model = model.trim(),
            temperature = temperature,
        )
        withContext(Dispatchers.IO) { simulationStore.save(simulation) }
        _state.update {
            it.copy(
                active = simulation,
                activeLoading = false,
                summaries = replaceSummary(it.summaries, simulation),
            )
        }
        return simulation
    }

    fun updateActiveSimulation(
        title: String,
        systemPrompt: String,
        model: String,
        temperature: Float?,
    ) {
        val current = _state.value.active ?: return
        val updated = current.copy(
            title = title.trim().ifBlank { "Untitled simulation" },
            systemPrompt = systemPrompt,
            model = model.trim(),
            temperature = temperature,
            updatedAt = System.currentTimeMillis(),
        )
        viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(updated) }
            _state.update { state ->
                state.copy(
                    active = if (state.active?.id == updated.id) updated else state.active,
                    summaries = replaceSummary(state.summaries, updated),
                )
            }
            _events.tryEmit("Simulation updated.")
        }
    }

    fun deleteSimulation(id: String) {
        viewModelScope.launch {
            if (_state.value.active?.id == id) {
                streamJob?.cancelAndJoin()
            }
            withContext(Dispatchers.IO) { simulationStore.delete(id) }
            _state.update { state ->
                state.copy(
                    active = if (state.active?.id == id) null else state.active,
                    summaries = state.summaries.filterNot { it.id == id },
                )
            }
            _events.tryEmit("Simulation deleted.")
        }
    }

    fun sendMessage(raw: String) {
        val current = _state.value
        val simulation = current.active ?: return
        if (current.streaming) return
        val content = raw.trim()
        if (content.isEmpty()) return

        val updated = simulation.copy(
            messages = simulation.messages + Message(role = "user", content = content),
            updatedAt = System.currentTimeMillis(),
        )
        startStream(updated)
    }

    fun regenerate() {
        val current = _state.value
        val simulation = current.active ?: return
        if (current.streaming) return

        var messages = simulation.messages
        while (messages.isNotEmpty() && messages.last().role == "assistant") {
            messages = messages.dropLast(1)
        }
        if (messages.none { it.role == "user" }) {
            _events.tryEmit("Nothing to regenerate yet.")
            return
        }
        startStream(
            simulation.copy(messages = messages, updatedAt = System.currentTimeMillis()),
        )
    }

    fun editMessage(messageId: String, newContent: String) {
        val current = _state.value
        val simulation = current.active ?: return
        if (current.streaming) return
        val content = newContent.trim()
        if (content.isEmpty()) return

        val index = simulation.messages.indexOfFirst {
            it.id == messageId && it.role == "user"
        }
        if (index < 0) return

        val edited = simulation.messages[index].copy(content = content)
        val truncated = simulation.messages.take(index + 1).toMutableList().also {
            it[index] = edited
        }
        startStream(
            simulation.copy(messages = truncated, updatedAt = System.currentTimeMillis()),
        )
    }

    fun stopStreaming() {
        streamJob?.cancel()
    }

    private fun startStream(simulation: Simulation) {
        streamJob = viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(simulation) }
            if (_state.value.active?.id != simulation.id) return@launch
            _state.update {
                it.copy(
                    active = simulation,
                    summaries = replaceSummary(it.summaries, simulation),
                    streaming = true,
                    streamText = "",
                )
            }
            runStream(simulation)
        }
    }

    private suspend fun runStream(simulation: Simulation) {
        val settings = _state.value.settings
        val buffer = StringBuilder()
        var lastEmit = 0L
        var error: String? = null

        try {
            api.streamCompletion(settings, simulation) { delta ->
                buffer.append(delta)
                val now = SystemClock.elapsedRealtime()
                if (now - lastEmit >= 40L) {
                    lastEmit = now
                    val text = buffer.toString()
                    _state.update { state ->
                        if (state.active?.id == simulation.id) state.copy(streamText = text) else state
                    }
                }
            }
            val text = buffer.toString()
            _state.update { state ->
                if (state.active?.id == simulation.id) state.copy(streamText = text) else state
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The request failed."
        } finally {
            val text = buffer.toString()
            if (text.isNotBlank()) {
                val finalSimulation = simulation.copy(
                    messages = simulation.messages + Message(role = "assistant", content = text),
                    updatedAt = System.currentTimeMillis(),
                )
                withContext(NonCancellable + Dispatchers.IO) {
                    simulationStore.save(finalSimulation)
                }
                _state.update { state ->
                    if (state.active?.id == finalSimulation.id) {
                        state.copy(
                            active = finalSimulation,
                            summaries = replaceSummary(state.summaries, finalSimulation),
                            streaming = false,
                            streamText = "",
                        )
                    } else {
                        state.copy(
                            summaries = replaceSummary(state.summaries, finalSimulation),
                        )
                    }
                }
            } else {
                _state.update { state ->
                    if (state.active?.id == simulation.id) {
                        state.copy(streaming = false, streamText = "")
                    } else {
                        state
                    }
                }
            }
            error?.let { _events.tryEmit(it) }
        }
    }

    private fun replaceSummary(
        summaries: List<SimulationSummary>,
        simulation: Simulation,
    ): List<SimulationSummary> {
        val summary = simulation.toSummary()
        val next = if (summaries.any { it.id == simulation.id }) {
            summaries.map { if (it.id == simulation.id) summary else it }
        } else {
            summaries + summary
        }
        return next.sortedByDescending { it.updatedAt }
    }
}
