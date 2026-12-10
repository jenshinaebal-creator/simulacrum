package com.ollie.simulacrum.ui

import android.app.Application
import android.net.Uri
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ollie.simulacrum.data.Attachment
import com.ollie.simulacrum.data.CharacterCard
import com.ollie.simulacrum.data.ChatApi
import com.ollie.simulacrum.data.ChatTransfer
import com.ollie.simulacrum.data.MediaAttachments
import com.ollie.simulacrum.data.Message
import com.ollie.simulacrum.data.PromptBuilder
import com.ollie.simulacrum.data.ServerSync
import com.ollie.simulacrum.data.Settings
import com.ollie.simulacrum.data.SettingsStore
import com.ollie.simulacrum.data.Simulation
import com.ollie.simulacrum.data.SimulationStore
import com.ollie.simulacrum.data.SimulationSummary
import com.ollie.simulacrum.data.ToolEvent
import com.ollie.simulacrum.data.toSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.util.UUID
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
    val streamStatus: String = "",
)

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val settingsStore = SettingsStore(application)
    private val simulationStore = SimulationStore(application)
    private val api = ChatApi()
    private val sync = ServerSync()
    private val bundleJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }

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

    fun setActiveModel(model: String) {
        val current = _state.value.active ?: return
        val updated = current.copy(model = model.trim(), updatedAt = System.currentTimeMillis())
        viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(updated) }
            _state.update { state ->
                state.copy(
                    active = if (state.active?.id == updated.id) updated else state.active,
                    summaries = replaceSummary(state.summaries, updated),
                )
            }
        }
    }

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

    suspend fun createSimulation(simulation: Simulation): Simulation {
        val created = simulation.copy(
            id = if (simulation.id.isBlank()) UUID.randomUUID().toString() else simulation.id,
            title = simulation.title.trim().ifBlank { "Untitled simulation" },
            model = simulation.model.trim(),
            createdAt = System.currentTimeMillis(),
            updatedAt = System.currentTimeMillis(),
        )
        withContext(Dispatchers.IO) { simulationStore.save(created) }
        _state.update {
            it.copy(
                active = created,
                activeLoading = false,
                summaries = replaceSummary(it.summaries, created),
            )
        }
        return created
    }

    fun updateActiveSimulation(simulation: Simulation) {
        val current = _state.value.active ?: return
        val updated = simulation.copy(
            id = current.id,
            title = simulation.title.trim().ifBlank { "Untitled simulation" },
            model = simulation.model.trim(),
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
            val stored = _state.value.active?.takeIf { it.id == id }
                ?: withContext(Dispatchers.IO) { simulationStore.load(id) }
            val attachments = stored?.messages?.flatMap { it.attachments }.orEmpty()
            withContext(Dispatchers.IO) {
                simulationStore.delete(id)
                MediaAttachments.delete(attachments)
            }
            _state.update { state ->
                state.copy(
                    active = if (state.active?.id == id) null else state.active,
                    summaries = state.summaries.filterNot { it.id == id },
                )
            }
            _events.tryEmit("Simulation deleted.")
        }
    }

    suspend fun prepareAttachments(uris: List<Uri>): List<Attachment> = withContext(Dispatchers.IO) {
        val context = getApplication<Application>()
        val prepared = mutableListOf<Attachment>()
        for (uri in uris) {
            try {
                prepared += MediaAttachments.prepare(context, uri)
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not attach that file.")
            }
        }
        prepared
    }

    fun discardAttachments(attachments: List<Attachment>) {
        if (attachments.isEmpty()) return
        viewModelScope.launch(Dispatchers.IO) {
            MediaAttachments.delete(attachments)
        }
    }

    fun sendMessage(raw: String, attachments: List<Attachment> = emptyList()) {
        val current = _state.value
        val simulation = current.active ?: return
        if (current.streaming) return
        val content = raw.trim()
        if (content.isEmpty() && attachments.isEmpty()) return

        val updated = simulation.copy(
            messages = simulation.messages + Message(
                role = "user",
                content = content,
                attachments = attachments,
                speakerId = simulation.speakerId,
            ),
            updatedAt = System.currentTimeMillis(),
        )
        startStream(updated)
    }

    fun setSpeaker(speakerId: String) {
        val current = _state.value.active ?: return
        val updated = current.copy(speakerId = speakerId, updatedAt = System.currentTimeMillis())
        viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(updated) }
            _state.update { state ->
                state.copy(active = if (state.active?.id == updated.id) updated else state.active)
            }
        }
    }

    fun regenerate() {
        val current = _state.value
        val simulation = current.active ?: return
        if (current.streaming) return

        if (simulation.messages.none { it.role == "user" }) {
            _events.tryEmit("Nothing to regenerate yet.")
            return
        }
        val target = simulation.messages.lastOrNull()?.takeIf { it.role == "assistant" }
        startStream(simulation, retryTargetId = target?.id)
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

    private fun startStream(simulation: Simulation, retryTargetId: String? = null) {
        streamJob = viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(simulation) }
            if (_state.value.active?.id != simulation.id) return@launch
            _state.update {
                it.copy(
                    active = simulation,
                    summaries = replaceSummary(it.summaries, simulation),
                    streaming = true,
                    streamText = "",
                    streamStatus = "",
                )
            }
            runStream(simulation, retryTargetId)
        }
    }

    private suspend fun runStream(simulation: Simulation, retryTargetId: String? = null) {
        val settings = _state.value.settings
        val buffer = StringBuilder()
        var lastEmit = 0L
        var error: String? = null
        val outbound = if (retryTargetId != null) {
            simulation.copy(messages = simulation.messages.dropLast(1))
        } else {
            simulation
        }

        try {
            api.streamCompletion(
                settings = settings,
                simulation = outbound,
                onDelta = { delta ->
                    buffer.append(delta)
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastEmit >= 40L) {
                        lastEmit = now
                        val text = buffer.toString()
                        _state.update { state ->
                            if (state.active?.id == simulation.id) state.copy(streamText = text) else state
                        }
                    }
                },
                onTool = { event -> updateStreamStatus(simulation.id, event) },
            )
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
                val messages = simulation.messages.toMutableList()
                if (retryTargetId != null) {
                    val index = messages.indexOfFirst { it.id == retryTargetId }
                    if (index >= 0) {
                        val target = messages[index]
                        val variants = (if (target.variants.isNotEmpty()) target.variants else listOf(target.content)) + text
                        messages[index] = target.copy(
                            content = text,
                            variants = variants.takeLast(20),
                            variantIndex = variants.takeLast(20).lastIndex,
                        )
                    } else {
                        messages += Message(role = "assistant", content = text, speakerId = simulation.speakerId)
                    }
                } else {
                    messages += Message(role = "assistant", content = text, speakerId = simulation.speakerId)
                }
                val finalSimulation = simulation.copy(
                    messages = messages,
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
                            streamStatus = "",
                        )
                    } else {
                        state.copy(
                            summaries = replaceSummary(state.summaries, finalSimulation),
                        )
                    }
                }
                if (finalSimulation.title == "Untitled simulation") {
                    maybeAutoTitle(finalSimulation)
                }
            } else {
                _state.update { state ->
                    if (state.active?.id == simulation.id) {
                        state.copy(streaming = false, streamText = "", streamStatus = "")
                    } else {
                        state
                    }
                }
            }
            error?.let { _events.tryEmit(it) }
        }
    }

    private fun maybeAutoTitle(simulation: Simulation) {
        viewModelScope.launch {
            val settings = _state.value.settings
            val title = runCatching { api.generateTitle(settings, simulation) }.getOrNull() ?: return@launch
            val fresh = withContext(Dispatchers.IO) { simulationStore.load(simulation.id) } ?: return@launch
            if (fresh.title != "Untitled simulation") return@launch
            val updated = fresh.copy(title = title, updatedAt = System.currentTimeMillis())
            withContext(Dispatchers.IO) { simulationStore.save(updated) }
            _state.update { state ->
                state.copy(
                    active = if (state.active?.id == updated.id) updated else state.active,
                    summaries = replaceSummary(state.summaries, updated),
                )
            }
        }
    }

    suspend fun importCharacterCard(uri: Uri, fileName: String): Simulation? = withContext(Dispatchers.IO) {
        val context = getApplication<Application>()
        val parsed = CharacterCard.parse(context, uri, fileName)
        var simulation = parsed.simulation
        if (parsed.avatarPng != null) {
            val avatar = CharacterCard.avatarAttachment(context, parsed.avatarPng)
            simulation = simulation.copy(avatar = avatar.path)
        }
        simulationStore.save(simulation)
        _state.update {
            it.copy(
                active = simulation,
                summaries = replaceSummary(it.summaries, simulation),
            )
        }
        _events.tryEmit("Imported “${simulation.title}”.")
        simulation
    }

    fun summarize(upTo: Int) {
        val simulation = _state.value.active ?: return
        viewModelScope.launch {
            try {
                val settings = _state.value.settings
                val (summary, used) = withContext(Dispatchers.IO) {
                    api.summarize(settings, simulation, upTo)
                }
                val updated = simulation.copy(
                    contextSummary = summary,
                    summaryUpTo = used,
                    updatedAt = System.currentTimeMillis(),
                )
                withContext(Dispatchers.IO) { simulationStore.save(updated) }
                _state.update { state ->
                    state.copy(
                        active = if (state.active?.id == updated.id) updated else state.active,
                        summaries = replaceSummary(state.summaries, updated),
                    )
                }
                _events.tryEmit("Summary written.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not summarize.")
            }
        }
    }

    fun branchFrom(messageId: String) {
        val simulation = _state.value.active ?: return
        val index = simulation.messages.indexOfFirst { it.id == messageId }
        if (index < 0) return
        viewModelScope.launch {
            val now = System.currentTimeMillis()
            val context = getApplication<Application>()
            val clonedMessages = withContext(Dispatchers.IO) {
                val remapped = mutableMapOf<String, com.ollie.simulacrum.data.Attachment>()
                simulation.messages.take(index + 1).map { message ->
                    message.copy(
                        attachments = message.attachments.map { attachment ->
                            remapped.getOrPut(attachment.id) {
                                MediaAttachments.clone(context, attachment) ?: attachment
                            }
                        },
                    )
                }
            }
            val branch = simulation.copy(
                id = UUID.randomUUID().toString(),
                title = "${simulation.title} (branch)",
                messages = clonedMessages,
                contextSummary = "",
                summaryUpTo = 0,
                createdAt = now,
                updatedAt = now,
            )
            withContext(Dispatchers.IO) { simulationStore.save(branch) }
            _state.update {
                it.copy(
                    active = branch,
                    summaries = replaceSummary(it.summaries, branch),
                )
            }
            _events.tryEmit("Branch created.")
        }
    }

    fun switchVariant(messageId: String, index: Int) {
        val simulation = _state.value.active ?: return
        val messages = simulation.messages.toMutableList()
        val position = messages.indexOfFirst { it.id == messageId }
        if (position < 0) return
        val message = messages[position]
        if (message.variants.isEmpty()) return
        val safe = index.coerceIn(0, message.variants.lastIndex)
        messages[position] = message.copy(
            content = message.variants[safe],
            variantIndex = safe,
        )
        val updated = simulation.copy(
            messages = messages,
            updatedAt = System.currentTimeMillis(),
        )
        viewModelScope.launch {
            withContext(Dispatchers.IO) { simulationStore.save(updated) }
            _state.update { state ->
                state.copy(active = if (state.active?.id == updated.id) updated else state.active)
            }
        }
    }

    fun illustrate(messageId: String) {
        val simulation = _state.value.active ?: return
        val message = simulation.messages.firstOrNull { it.id == messageId }
            ?: simulation.messages.lastOrNull { it.role == "assistant" }
            ?: return
        val settings = _state.value.settings
        viewModelScope.launch {
            try {
                val prompt = PromptBuilder.illustrationPrompt(message, simulation)
                val bytes = withContext(Dispatchers.IO) { api.generateImage(settings, prompt) }
                if (bytes.isEmpty()) throw IllegalStateException("The image server returned an empty image.")
                val attachment = withContext(Dispatchers.IO) {
                    MediaAttachments.saveBytes(getApplication(), bytes, "png")
                }
                val updated = simulation.copy(
                    messages = simulation.messages + Message(
                        role = "assistant",
                        content = "",
                        attachments = listOf(attachment),
                    ),
                    updatedAt = System.currentTimeMillis(),
                )
                withContext(Dispatchers.IO) { simulationStore.save(updated) }
                _state.update { state ->
                    state.copy(
                        active = if (state.active?.id == updated.id) updated else state.active,
                        summaries = replaceSummary(state.summaries, updated),
                    )
                }
                _events.tryEmit("Illustration added.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not generate an image.")
            }
        }
    }

    fun exportBundle(): String? {
        val simulation = _state.value.active ?: return null
        val attachments = buildJsonObject {
            for (message in simulation.messages) {
                for (attachment in message.attachments) {
                    val encoded = MediaAttachments.readBase64(attachment) ?: continue
                    put("${attachment.id}.${extensionOf(attachment)}", encoded)
                }
            }
        }
        return buildJsonObject {
            put("format", "simulacrum.bundle")
            put("version", 1)
            put("simulation", bundleJson.encodeToJsonElement(Simulation.serializer(), simulation))
            put("attachments", attachments)
        }.toString()
    }

    fun importBundle(text: String) {
        viewModelScope.launch {
            try {
                val simulation = withContext(Dispatchers.IO) { parseBundle(text) }
                _state.update {
                    it.copy(summaries = replaceSummary(it.summaries, simulation))
                }
                _events.tryEmit("Imported “${simulation.title}”.")
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not import that bundle.")
            }
        }
    }

    private suspend fun parseBundle(text: String): Simulation = withContext(Dispatchers.IO) {
        val context = getApplication<Application>()
        val root = bundleJson.parseToJsonElement(text).jsonObject
        val element = root["simulation"]
            ?: throw IllegalArgumentException("That bundle has no simulation.")
        val simulation = bundleJson.decodeFromJsonElement(Simulation.serializer(), element)
        val directory = MediaAttachments.directory(context)
        val collision = simulationStore.load(simulation.id) != null
        val remap = mutableMapOf<String, String>()

        root["attachments"]?.jsonObject?.forEach { (name, value) ->
            val match = Regex("^([0-9a-fA-F-]{36})\\.([a-z0-9]{1,8})$").find(name) ?: return@forEach
            val encoded = value.jsonPrimitive.contentOrNull ?: return@forEach
            val bytes = runCatching { java.util.Base64.getDecoder().decode(encoded) }.getOrNull()
                ?: return@forEach
            val targetId = if (collision) UUID.randomUUID().toString() else match.groupValues[1]
            if (collision) remap[match.groupValues[1]] = targetId
            File(directory, "$targetId.${match.groupValues[2]}").writeBytes(bytes)
        }

        val mapped = simulation.copy(
            id = if (collision) UUID.randomUUID().toString() else simulation.id,
            messages = simulation.messages.map { message ->
                message.copy(
                    attachments = message.attachments.map { attachment ->
                        val targetId = remap[attachment.id] ?: attachment.id
                        val file = File(directory, "$targetId.${extensionOf(attachment)}")
                        if (file.isFile) {
                            attachment.copy(id = targetId, path = file.absolutePath)
                        } else {
                            attachment
                        }
                    },
                )
            },
            updatedAt = System.currentTimeMillis(),
        )
        simulationStore.save(mapped)
        mapped
    }

    private fun extensionOf(attachment: Attachment): String {
        val fromPath = attachment.path.substringAfterLast('.', "")
        if (fromPath.isNotEmpty() && fromPath.length <= 8) return fromPath
        return when (attachment.mime) {
            "image/png" -> "png"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            "video/webm" -> "webm"
            "video/quicktime" -> "mov"
            "video/x-m4v" -> "m4v"
            "video/ogg" -> "ogv"
            "video/mp4" -> "mp4"
            else -> "jpg"
        }
    }

    fun pushToServer() {
        val base = _state.value.settings.syncBaseUrl.trim()
        if (base.isEmpty()) {
            _events.tryEmit("Set a sync server URL in Settings first.")
            return
        }
        viewModelScope.launch {
            try {
                val simulations = withContext(Dispatchers.IO) { simulationStore.list() }
                var count = 0
                for (simulation in simulations) {
                    val bundle = bundleFor(simulation)
                    withContext(Dispatchers.IO) { sync.pushBundle(base, bundle, true) }
                    count += 1
                }
                _events.tryEmit("Pushed $count simulations.")
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not push to the server.")
            }
        }
    }

    fun pullFromServer() {
        val base = _state.value.settings.syncBaseUrl.trim()
        if (base.isEmpty()) {
            _events.tryEmit("Set a sync server URL in Settings first.")
            return
        }
        viewModelScope.launch {
            try {
                val remote = withContext(Dispatchers.IO) { sync.list(base) }
                var count = 0
                for (item in remote) {
                    val local = withContext(Dispatchers.IO) { simulationStore.load(item.id) }
                    if (local != null) continue
                    val bundle = withContext(Dispatchers.IO) { sync.fetchBundle(base, item.id) }
                    val simulation = withContext(Dispatchers.IO) { parseBundle(bundle) }
                    _state.update { it.copy(summaries = replaceSummary(it.summaries, simulation)) }
                    count += 1
                }
                _events.tryEmit("Pulled $count simulations.")
            } catch (e: Exception) {
                _events.tryEmit(e.message ?: "Could not pull from the server.")
            }
        }
    }

    private fun bundleFor(simulation: Simulation): String {
        val attachments = buildJsonObject {
            for (message in simulation.messages) {
                for (attachment in message.attachments) {
                    val encoded = MediaAttachments.readBase64(attachment) ?: continue
                    put("${attachment.id}.${extensionOf(attachment)}", encoded)
                }
            }
        }
        return buildJsonObject {
            put("format", "simulacrum.bundle")
            put("version", 1)
            put("simulation", bundleJson.encodeToJsonElement(Simulation.serializer(), simulation))
            put("attachments", attachments)
        }.toString()
    }

    private fun updateStreamStatus(simulationId: String, event: ToolEvent) {        val label = when {
            event.status != "running" -> ""
            event.name == "web_search" && event.target.isNotBlank() ->
                "Searching the web — ${event.target}…"
            event.name == "web_search" -> "Searching the web…"
            event.name == "fetch_page" && event.target.isNotBlank() -> "Reading ${event.target}…"
            event.name == "fetch_page" -> "Reading a page…"
            else -> "Running ${event.name}…"
        }
        _state.update { state ->
            if (state.active?.id == simulationId) state.copy(streamStatus = label) else state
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
