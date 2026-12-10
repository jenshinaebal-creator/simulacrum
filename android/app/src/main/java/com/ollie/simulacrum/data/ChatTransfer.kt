package com.ollie.simulacrum.data

import android.content.Context
import android.net.Uri
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.ByteArrayOutputStream
import java.time.Instant

class ChatTransferException(message: String) : Exception(message)

/**
 * Reads the portable chat file written by the web export. The envelope is
 * { format, version, simulation } and timestamps are epoch millis, with an ISO
 * fallback so a raw simulation JSON can also be imported.
 */
object ChatTransfer {
    const val FORMAT = "simulacrum.chat"
    const val VERSION = 1

    private const val MAX_FILE_BYTES = 32 * 1024 * 1024
    private val json = Json { ignoreUnknownKeys = true }

    fun parse(text: String): Simulation {
        val root = runCatching { json.parseToJsonElement(text) }
            .getOrNull() as? JsonObject
            ?: throw ChatTransferException("That file is not a Simulacrum chat.")

        val format = root.string("format")
        if (format != null && format != FORMAT) {
            throw ChatTransferException("That file is not a Simulacrum chat.")
        }
        val version = root.string("version")?.toLongOrNull()
        if (version != null && version > VERSION) {
            throw ChatTransferException("This chat was exported by a newer version of Simulacrum.")
        }

        val source = (root["simulation"] as? JsonObject) ?: root
        val rawMessages = source["messages"] as? JsonArray
            ?: throw ChatTransferException("That file has no chat history.")

        val messages = rawMessages.mapNotNull { element ->
            val entry = element as? JsonObject ?: return@mapNotNull null
            val role = entry.string("role")?.lowercase()
            if (role != "user" && role != "assistant") return@mapNotNull null
            val content = entry.string("content")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            Message(
                role = role,
                content = content,
                createdAt = entry.millis("createdAt") ?: System.currentTimeMillis(),
            )
        }
        if (messages.isEmpty()) throw ChatTransferException("That file has no chat messages.")

        val now = System.currentTimeMillis()
        val title = source.string("title")
            ?.trim()
            ?.takeIf { it.isNotBlank() }
            ?.take(200)
            ?: "Imported chat"

        return Simulation(
            title = title,
            systemPrompt = source.string("systemPrompt").orEmpty(),
            model = source.string("model").orEmpty(),
            temperature = source.number("temperature"),
            createdAt = source.millis("createdAt") ?: now,
            updatedAt = now,
            messages = messages,
        )
    }

    fun read(context: Context, uri: Uri): String {
        val stream = context.contentResolver.openInputStream(uri)
            ?: throw ChatTransferException("Could not open that file.")
        return stream.use {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val read = it.read(buffer)
                if (read < 0) break
                total += read
                if (total > MAX_FILE_BYTES) {
                    throw ChatTransferException("That file is too large.")
                }
                out.write(buffer, 0, read)
            }
            out.toByteArray().toString(Charsets.UTF_8)
        }
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.number(key: String): Float? =
        string(key)?.toFloatOrNull()

    private fun JsonObject.millis(key: String): Long? {
        val raw = string(key)?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        raw.toLongOrNull()?.let { return it }
        return runCatching { Instant.parse(raw).toEpochMilli() }.getOrNull()
    }
}
