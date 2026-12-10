package com.ollie.simulacrum.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Base64
import java.util.concurrent.TimeUnit

class ApiException(message: String) : Exception(message)

data class ToolEvent(
    val name: String,
    val target: String,
    val status: String,
    val message: String? = null,
)

class ChatApi {
    private val json = Json { ignoreUnknownKeys = true }

    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.MINUTES)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    suspend fun fetchModels(baseUrl: String, apiKey: String): List<String> = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(modelsUrl(baseUrl))
            .get()
            .apply {
                if (apiKey.isNotBlank()) header("Authorization", "Bearer ${apiKey.trim()}")
            }
            .build()

        try {
            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) throw ApiException(errorMessage(body, response.code))

                val root = runCatching { json.parseToJsonElement(body) }.getOrNull()
                val array = when (root) {
                    is JsonArray -> root
                    is JsonObject -> root["data"] as? JsonArray
                    else -> null
                } ?: return@withContext emptyList()

                array.mapNotNull { element ->
                    (element as? JsonObject)?.get("id").asStringOrNull()
                }
            }
        } catch (e: IOException) {
            throw ApiException(e.message ?: "Could not reach the server.")
        }
    }

    /**
     * Streams one turn. When search is enabled the request carries the web
     * tools; if the model calls them, results are appended and the request is
     * repeated until it answers without tools.
     */
    suspend fun streamCompletion(
        settings: Settings,
        simulation: Simulation,
        onDelta: (String) -> Unit,
        onTool: (ToolEvent) -> Unit = {},
    ): String = withContext(Dispatchers.IO) {
        val model = simulation.model.ifBlank { settings.model }.trim()
        if (model.isEmpty()) throw ApiException("Set a model in Settings first.")

        val messages = buildList {
            add(
                buildJsonObject {
                    put("role", "system")
                    put("content", buildSystem(simulation, settings))
                },
            )
            addAll(historyObjects(simulation, PromptBuilder.summaryUpTo(simulation)))
            val note = PromptBuilder.authorNote(simulation, settings)
            if (note.isNotBlank()) {
                val depth = simulation.promptConfig.authorNoteDepth.coerceIn(0, size)
                add(
                    size - depth,
                    buildJsonObject {
                        put("role", "system")
                        put("content", "Author's note: $note")
                    },
                )
            }
            val post = PromptBuilder.postHistory(simulation, settings)
            if (post.isNotBlank()) {
                add(
                    buildJsonObject {
                        put("role", "system")
                        put("content", post)
                    },
                )
            }
        }.toMutableList()

        var tools: JsonArray? = if (settings.searchEnabled) WebTools.toolSpecs else null
        val full = StringBuilder()

        while (true) {
            val activeTools = tools
            val payload = buildJsonObject {
                put("model", model)
                put("stream", true)
                put("temperature", simulation.temperature ?: settings.temperature)
                if (settings.maxTokens > 0) put("max_tokens", settings.maxTokens)
                put("messages", JsonArray(messages))
                if (activeTools != null) {
                    put("tools", activeTools)
                    put("tool_choice", "auto")
                }
            }

            val result = try {
                executeStream(settings, payload, onDelta)
            } catch (e: ApiException) {
                // A server that rejects tools should still answer without them.
                if (activeTools != null && e.message?.contains("tool", ignoreCase = true) == true) {
                    tools = null
                    continue
                }
                throw e
            }

            full.append(result.text)
            if (result.toolCalls.isEmpty()) return@withContext full.toString()

            messages += buildJsonObject {
                put("role", "assistant")
                put("content", result.text)
                putJsonArray("tool_calls") {
                    result.toolCalls.forEach { call ->
                        addJsonObject {
                            put("id", call.id)
                            put("type", "function")
                            putJsonObject("function") {
                                put("name", call.name)
                                put("arguments", call.arguments)
                            }
                        }
                    }
                }
            }

            for (call in result.toolCalls) {
                val args = runCatching { JSONObject(call.arguments.ifBlank { "{}" }) }.getOrElse { JSONObject() }
                val target = args.optString("query").ifBlank { args.optString("url") }
                onTool(ToolEvent(call.name, target, "running"))
                val output = try {
                    WebTools.run(call.name, args, settings)
                } catch (e: Exception) {
                    onTool(ToolEvent(call.name, target, "error", e.message))
                    "Tool error: ${e.message}"
                }
                if (output.isNotEmpty() && !output.startsWith("Tool error")) {
                    onTool(ToolEvent(call.name, target, "done"))
                }
                messages += buildJsonObject {
                    put("role", "tool")
                    put("tool_call_id", call.id)
                    put("content", output)
                }
            }
        }
        @Suppress("UNREACHABLE_CODE")
        return@withContext full.toString()
    }

    suspend fun suggestReply(
        settings: Settings,
        simulation: Simulation,
        draft: String,
    ): String = withContext(Dispatchers.IO) {
        val model = simulation.model.ifBlank { settings.model }.trim()
        if (model.isEmpty()) throw ApiException("Set a model in Settings first.")

        val rules = if (draft.isBlank()) {
            SUGGESTION_RULES
        } else {
            "$SUGGESTION_RULES The player has already started typing this turn; keep their text as the opening."
        }

        val transcript = simulation.messages.takeLast(8).joinToString("\n") { it.content }
        val base = buildSystem(simulation, settings, transcript)

        val payload = buildJsonObject {
            put("model", model)
            put("stream", false)
            put("temperature", simulation.temperature ?: settings.temperature)
            if (settings.maxTokens > 0) put("max_tokens", settings.maxTokens)
            putJsonArray("messages") {
                addJsonObject {
                    put("role", "system")
                    put("content", "$base\n\n$rules")
                }
                historyObjects(simulation, PromptBuilder.summaryUpTo(simulation)).forEach { add(it) }
                addJsonObject {
                    put("role", "user")
                    put("content", suggestionTrigger(draft))
                }
            }
        }

        val requestBuilder = Request.Builder()
            .url(completionsUrl(settings.baseUrl))
            .header("Accept", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
        if (settings.apiKey.isNotBlank()) {
            requestBuilder.header("Authorization", "Bearer ${settings.apiKey.trim()}")
        }

        val call = client.newCall(requestBuilder.build())
        val cancelHandle = currentCoroutineContext()[Job]?.invokeOnCompletion { call.cancel() }

        try {
            call.execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) throw ApiException(errorMessage(body, response.code))
                val text = cleanSuggestion(extractFullText(body))
                if (text.isEmpty()) throw ApiException("The model returned an empty suggestion.")
                text
            }
        } catch (e: IOException) {
            if (!currentCoroutineContext().isActive) throw CancellationException("Stopped")
            throw ApiException(e.message ?: "The network request failed.")
        } finally {
            cancelHandle?.dispose()
        }
    }

    // -----------------------------------------------------------------------
    // Request building
    // -----------------------------------------------------------------------

    private fun historyObjects(simulation: Simulation, startIndex: Int = 0): List<JsonObject> {
        val outbound = mutableListOf<JsonObject>()
        for (message in simulation.messages.drop(startIndex.coerceAtLeast(0))) {
            if (message.role != "user" && message.role != "assistant") continue
            if (message.role == "assistant" || message.attachments.isEmpty()) {
                if (message.content.isBlank()) continue
                outbound += buildJsonObject {
                    put("role", message.role)
                    put("content", message.content)
                }
                continue
            }

            val parts = buildList {
                if (message.content.isNotBlank()) {
                    add(
                        buildJsonObject {
                            put("type", "text")
                            put("text", message.content)
                        },
                    )
                }
                val videos = message.attachments.filter { it.kind == "video" }
                for (video in videos) {
                    val frames = message.attachments
                        .filter { it.parentId == video.id }
                        .sortedBy { it.atMs }
                    val seconds = if (video.durationMs > 0) {
                        String.format(java.util.Locale.US, "%.1f", video.durationMs / 1000.0)
                    } else {
                        "?"
                    }
                    val stamps = frames.joinToString(", ") {
                        String.format(java.util.Locale.US, "%.1fs", it.atMs / 1000.0)
                    }
                    add(
                        buildJsonObject {
                            put("type", "text")
                            put(
                                "text",
                                "Video \"${video.name}\" (${seconds}s). " +
                                    if (frames.isNotEmpty()) {
                                        "${frames.size} frames sampled at $stamps, in order."
                                    } else {
                                        "No frames could be sampled; the clip content is unavailable."
                                    },
                            )
                        },
                    )
                    for (frame in frames) {
                        val url = readDataUrl(frame) ?: continue
                        add(imagePart(url))
                    }
                }
                for (attachment in message.attachments) {
                    if (attachment.kind == "video" || attachment.parentId.isNotEmpty()) continue
                    val url = readDataUrl(attachment) ?: continue
                    add(imagePart(url))
                }
            }

            if (parts.isEmpty()) continue
            outbound += buildJsonObject {
                put("role", message.role)
                put("content", JsonArray(parts))
            }
        }
        return outbound
    }

    private fun imagePart(url: String): JsonObject = buildJsonObject {
        put("type", "image_url")
        putJsonObject("image_url") { put("url", url) }
    }

    private fun readDataUrl(attachment: Attachment): String? {
        if (attachment.path.isBlank()) return null
        val file = File(attachment.path)
        if (!file.isFile) return null
        val bytes = runCatching { file.readBytes() }.getOrNull() ?: return null
        if (bytes.isEmpty()) return null
        return "data:${attachment.mime};base64," + Base64.getEncoder().encodeToString(bytes)
    }

    // -----------------------------------------------------------------------
    // Streaming
    // -----------------------------------------------------------------------

    private data class ToolCall(val id: String, val name: String, val arguments: String)

    private data class StreamResult(val text: String, val toolCalls: List<ToolCall>)

    private class ToolCallBuilder {
        var id: String = ""
        var name: String = ""
        val arguments = StringBuilder()

        fun build(): ToolCall = ToolCall(
            id = id.ifBlank { "call_${java.util.UUID.randomUUID()}" },
            name = name,
            arguments = arguments.toString(),
        )
    }

    private suspend fun executeStream(
        settings: Settings,
        payload: JsonObject,
        onDelta: (String) -> Unit,
    ): StreamResult {
        val requestBuilder = Request.Builder()
            .url(completionsUrl(settings.baseUrl))
            .header("Accept", "text/event-stream, application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
        if (settings.apiKey.isNotBlank()) {
            requestBuilder.header("Authorization", "Bearer ${settings.apiKey.trim()}")
        }

        val call = client.newCall(requestBuilder.build())
        val cancelHandle = currentCoroutineContext()[Job]?.invokeOnCompletion { call.cancel() }

        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    val body = response.body?.string().orEmpty()
                    throw ApiException(errorMessage(body, response.code))
                }

                val contentType = response.header("Content-Type").orEmpty()
                val body = response.body ?: throw ApiException("The server sent an empty response.")

                if (!contentType.contains("text/event-stream", ignoreCase = true)) {
                    val raw = body.string()
                    val text = extractFullText(raw)
                    val calls = extractToolCalls(raw)
                    if (text.isEmpty() && calls.isEmpty()) {
                        throw ApiException("The server returned an empty reply.")
                    }
                    if (text.isNotEmpty()) onDelta(text)
                    return StreamResult(text, calls)
                }

                val source = body.source()
                val builder = StringBuilder()
                val calls = linkedMapOf<Int, ToolCallBuilder>()
                var sawData = false

                while (true) {
                    if (!currentCoroutineContext().isActive) throw CancellationException("Stopped")
                    val line = source.readUtf8Line() ?: break
                    if (!line.startsWith("data:")) continue
                    val data = line.substring(5).trim()
                    if (data.isEmpty()) continue
                    sawData = true
                    if (data == "[DONE]") break

                    val root = runCatching { json.parseToJsonElement(data).jsonObject }.getOrNull()
                        ?: continue
                    val choice = (root["choices"] as? JsonArray)?.firstOrNull() as? JsonObject
                        ?: continue
                    val delta = choice["delta"] as? JsonObject
                    if (delta != null) {
                        (delta["tool_calls"] as? JsonArray)?.forEach { element ->
                            val obj = element as? JsonObject ?: return@forEach
                            val index = (obj["index"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull()
                                ?: calls.size
                            val entry = calls.getOrPut(index) { ToolCallBuilder() }
                            (obj["id"] as? JsonPrimitive)?.contentOrNull
                                ?.takeIf { it.isNotEmpty() }
                                ?.let { entry.id = it }
                            val fn = obj["function"] as? JsonObject
                            (fn?.get("name") as? JsonPrimitive)?.contentOrNull
                                ?.let { entry.name += it }
                            (fn?.get("arguments") as? JsonPrimitive)?.contentOrNull
                                ?.let { entry.arguments.append(it) }
                        }
                        val content = (delta["content"] as? JsonPrimitive)?.contentOrNull
                        if (!content.isNullOrEmpty()) {
                            builder.append(content)
                            onDelta(content)
                        }
                    }
                }

                if (!sawData && builder.isEmpty() && calls.isEmpty()) {
                    throw ApiException("The server sent no data.")
                }
                return StreamResult(builder.toString(), calls.values.map { it.build() })
            }
        } catch (e: IOException) {
            if (!currentCoroutineContext().isActive) throw CancellationException("Stopped")
            throw ApiException(e.message ?: "The network request failed.")
        } finally {
            cancelHandle?.dispose()
        }
    }

    private fun extractToolCalls(body: String): List<ToolCall> {
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull()
            ?: return emptyList()
        val choice = (root["choices"] as? JsonArray)?.firstOrNull() as? JsonObject
            ?: return emptyList()
        val message = choice["message"] as? JsonObject ?: return emptyList()
        val array = message["tool_calls"] as? JsonArray ?: return emptyList()
        return array.mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            val fn = obj["function"] as? JsonObject ?: return@mapNotNull null
            val name = (fn["name"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            if (name.isEmpty()) return@mapNotNull null
            ToolCall(
                id = (obj["id"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                    .ifBlank { "call_${java.util.UUID.randomUUID()}" },
                name = name,
                arguments = (fn["arguments"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
            )
        }
    }

    private fun buildSystem(
        simulation: Simulation,
        settings: Settings,
        transcript: String = simulation.messages.takeLast(8).joinToString("\n") { it.content },
    ): String {
        var system = PromptBuilder.buildSystemPrompt(simulation, settings, transcript)
        if (settings.searchEnabled) system += "\n\n${WebTools.SYSTEM_HINT}"
        return system
    }

    suspend fun summarize(
        settings: Settings,
        simulation: Simulation,
        upTo: Int,
    ): Pair<String, Int> = withContext(Dispatchers.IO) {
        val model = simulation.model.ifBlank { settings.model }.trim()
        if (model.isEmpty()) throw ApiException("Set a model in Settings first.")
        val payload = buildJsonObject {
            put("model", model)
            put("stream", false)
            put("temperature", 0.3)
            if (settings.maxTokens > 0) put("max_tokens", minOf(900, settings.maxTokens))
            putJsonArray("messages") {
                PromptBuilder.summaryMessages(simulation, upTo).forEach { (role, content) ->
                    addJsonObject {
                        put("role", role)
                        put("content", content)
                    }
                }
            }
        }
        val body = postJson(settings, payload)
        val summary = cleanSuggestion(extractFullText(body))
        if (summary.isBlank()) throw ApiException("The model returned an empty summary.")
        summary to upTo
    }

    suspend fun generateTitle(
        settings: Settings,
        simulation: Simulation,
    ): String? = withContext(Dispatchers.IO) {
        val model = simulation.model.ifBlank { settings.model }.trim()
        if (model.isEmpty()) return@withContext null
        val payload = buildJsonObject {
            put("model", model)
            put("stream", false)
            put("temperature", 0.6)
            if (settings.maxTokens > 0) put("max_tokens", minOf(80, settings.maxTokens))
            putJsonArray("messages") {
                PromptBuilder.titleMessages(simulation).forEach { (role, content) ->
                    addJsonObject {
                        put("role", role)
                        put("content", content)
                    }
                }
            }
        }
        val body = postJson(settings, payload)
        val raw = cleanSuggestion(extractFullText(body))
            .replace(Regex("^[\"“]|[\"”]$"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        raw.take(200).ifBlank { null }
    }

    suspend fun generateImage(settings: Settings, prompt: String): ByteArray = withContext(Dispatchers.IO) {
        val base = settings.imageBaseUrl.trim().trimEnd('/')
        if (base.isEmpty()) throw ApiException("Set an image base URL in Settings first.")
        val url = if (base.endsWith("/images/generations")) base else "$base/images/generations"
        val key = settings.imageApiKey.ifBlank { settings.apiKey }.trim()

        val payload = buildJsonObject {
            put("model", settings.imageModel.ifBlank { "gpt-image-1" })
            put("prompt", prompt)
            put("n", 1)
            put("size", settings.imageSize.ifBlank { "1024x1024" })
            put("response_format", "b64_json")
        }

        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
        if (key.isNotEmpty()) builder.header("Authorization", "Bearer $key")
        val call = client.newCall(builder.build())
        val handle = currentCoroutineContext()[Job]?.invokeOnCompletion { call.cancel() }
        try {
            call.execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) throw ApiException(errorMessage(body, response.code))
                val root = runCatching { JSONObject(body) }.getOrNull()
                    ?: throw ApiException("The image server returned unreadable JSON.")
                val item = root.optJSONArray("data")?.optJSONObject(0)
                    ?: throw ApiException("The image server returned no image.")
                val b64 = item.optString("b64_json")
                if (b64.isNotBlank()) return@withContext Base64.getDecoder().decode(b64)
                val link = item.optString("url")
                if (link.isNotBlank()) {
                    val imageRequest = Request.Builder().url(link).get().build()
                    client.newCall(imageRequest).execute().use { image ->
                        if (!image.isSuccessful) throw ApiException("Could not download the generated image.")
                        return@withContext image.body?.bytes() ?: ByteArray(0)
                    }
                }
                throw ApiException("The image server returned no usable image.")
            }
        } catch (e: IOException) {
            if (!currentCoroutineContext().isActive) throw CancellationException("Stopped")
            throw ApiException(e.message ?: "The image request failed.")
        } finally {
            handle?.dispose()
        }
    }

    private suspend fun postJson(settings: Settings, payload: JsonObject): String {
        val builder = Request.Builder()
            .url(completionsUrl(settings.baseUrl))
            .header("Accept", "application/json")
            .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
        if (settings.apiKey.isNotBlank()) {
            builder.header("Authorization", "Bearer ${settings.apiKey.trim()}")
        }
        val call = client.newCall(builder.build())
        val handle = currentCoroutineContext()[Job]?.invokeOnCompletion { call.cancel() }
        try {
            call.execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) throw ApiException(errorMessage(body, response.code))
                return body
            }
        } catch (e: IOException) {
            if (!currentCoroutineContext().isActive) throw CancellationException("Stopped")
            throw ApiException(e.message ?: "The network request failed.")
        } finally {
            handle?.dispose()
        }
    }

    private fun cleanSuggestion(raw: String): String {
        var value = raw.trim()
        value = value.replace(
            Regex("^(?:you|player|user)\\s*:\\s*", RegexOption.IGNORE_CASE),
            "",
        ).trim()
        if (value.length > 2) {
            val first = value.first()
            val last = value.last()
            val paired = (first == '"' && last == '"') ||
                (first == '“' && last == '”') ||
                (first == '`' && last == '`')
            if (paired) {
                val inner = value.substring(1, value.length - 1).trim()
                if (inner.isNotEmpty() &&
                    !inner.contains('"') &&
                    !inner.contains('“') &&
                    !inner.contains('”') &&
                    !inner.contains('`')
                ) {
                    value = inner
                }
            }
        }
        return value
    }

    private fun suggestionTrigger(draft: String): String {
        val base =
            "Write the next message for me — the player — in my voice. " +
                "React to the latest turn and move the scene forward from my side. " +
                "Return only the message text."
        if (draft.isBlank()) return base
        return "$base I already started it with ${JsonPrimitive(draft)}. " +
            "Keep that exact opening and finish the message from there."
    }

    private fun extractFullText(body: String): String {
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: return ""
        val choice = (root["choices"] as? JsonArray)?.firstOrNull() as? JsonObject ?: return ""
        (choice["message"] as? JsonObject)?.get("content").asStringOrNull()?.let { return it }
        (choice["text"] as? JsonPrimitive)?.contentOrNull?.let { return it }
        return ""
    }

    private fun errorMessage(body: String, code: Int): String {
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull()
        val error = root?.get("error")
        val detail = when (error) {
            is JsonObject -> error["message"].asStringOrNull()
            is JsonPrimitive -> error.contentOrNull
            else -> null
        } ?: root?.get("message").asStringOrNull()

        val clean = detail?.takeIf { it.isNotBlank() } ?: body.trim().take(300)
        return if (clean.isEmpty()) {
            "The server returned $code."
        } else {
            "The server returned $code: $clean"
        }
    }

    private fun completionsUrl(baseUrl: String): String {
        val clean = normalizeBase(baseUrl)
        return if (clean.endsWith("/chat/completions")) clean else "$clean/chat/completions"
    }

    private fun modelsUrl(baseUrl: String): String {
        val clean = normalizeBase(baseUrl)
        val root = clean.removeSuffix("/chat/completions").trimEnd('/')
        return "$root/models"
    }

    private fun normalizeBase(baseUrl: String): String {
        val clean = baseUrl.trim().trimEnd('/')
        if (clean.isEmpty()) throw ApiException("Set a base URL in Settings first.")
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            throw ApiException("Base URL must start with http:// or https://.")
        }
        return clean
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private const val DEFAULT_SYSTEM_PROMPT =
            "You are a thoughtful, immersive roleplay partner. Stay in character, " +
                "respect the scene, and write vivid but grounded prose."
        private const val SUGGESTION_RULES =
            "You are drafting the next message for the player — the person chatting with the simulation. " +
                "Write exactly one message, in the same voice, tense, person, and level of detail the player has used. " +
                "React to the latest turn in the scene and move it forward from the player's side. " +
                "Do not speak, act, or decide anything for the simulation or any other character. " +
                "Return only the message text. No quotes, no name prefix, no labels, no explanation."
    }
}

private fun JsonElement?.asStringOrNull(): String? = (this as? JsonPrimitive)?.contentOrNull
