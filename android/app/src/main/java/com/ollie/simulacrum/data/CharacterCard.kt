package com.ollie.simulacrum.data

import android.content.Context
import android.net.Uri
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.util.UUID

/** Reads Tavern V2/V3 character cards from JSON or PNG tEXt chunks. */
object CharacterCard {
    private val json = Json { ignoreUnknownKeys = true }

    data class Parsed(val simulation: Simulation, val avatarPng: ByteArray?)

    fun parse(context: Context, uri: Uri, fileName: String): Parsed {
        val bytes = readBytes(context, uri)
        val lower = fileName.lowercase()
        return if (lower.endsWith(".json") || looksLikeJson(bytes)) {
            Parsed(parseJson(bytes.toString(StandardCharsets.UTF_8)), null)
        } else {
            parsePng(bytes)
        }
    }

    private fun looksLikeJson(bytes: ByteArray): Boolean {
        val first = bytes.firstOrNull { !it.toInt().toChar().isWhitespace() }?.toInt()?.toChar()
        return first == '{'
    }

    fun parseJson(text: String): Simulation {
        val root = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            ?: throw IllegalArgumentException("That file is not a character card.")
        val data = (root["data"] as? JsonObject) ?: root
        val character = Character(
            name = data.string("name").ifBlank { data.string("char_name") },
            description = data.string("description"),
            personality = data.string("personality"),
            scenario = data.string("scenario"),
            firstMessage = data.string("first_mes").ifBlank { data.string("firstMessage") },
            exampleDialogue = data.string("mes_example"),
            creator = data.string("creator").ifBlank { data.string("created_by") },
            tags = data.stringList("tags"),
        )
        if (character.name.isBlank()) throw IllegalArgumentException("That card has no name.")
        val messages = if (character.firstMessage.isBlank()) {
            emptyList()
        } else {
            listOf(Message(role = "assistant", content = character.firstMessage))
        }
        return Simulation(
            title = character.name,
            character = character,
            tags = character.tags,
            messages = messages,
            lorebook = parseBook(data["character_book"] as? JsonObject),
        )
    }

    private fun parseBook(book: JsonObject?): List<LoreEntry> {
        if (book == null) return emptyList()
        val entries = book["entries"] as? kotlinx.serialization.json.JsonArray ?: return emptyList()
        return entries.mapNotNull { element ->
            val entry = element as? JsonObject ?: return@mapNotNull null
            val content = entry.string("content").ifBlank { entry.string("text") }
            if (content.isBlank()) return@mapNotNull null
            LoreEntry(
                keys = entry.stringList("keys"),
                content = content,
                enabled = true,
                alwaysOn = (entry["constant"] as? JsonPrimitive)?.contentOrNull == "true",
            )
        }
    }

    private fun parsePng(bytes: ByteArray): Parsed {
        if (bytes.size < 8 || bytes[0] != 0x89.toByte() || bytes[1] != 0x50.toByte()) {
            throw IllegalArgumentException("That file is not a PNG character card.")
        }
        val buffer = ByteBuffer.wrap(bytes)
        var offset = 8
        while (offset + 12 <= bytes.size) {
            val length = buffer.getInt(offset)
            val type = String(bytes, offset + 4, 4, StandardCharsets.US_ASCII)
            val start = offset + 8
            if (type == "tEXt" && start + length <= bytes.size) {
                val data = bytes.copyOfRange(start, start + length)
                val zero = data.indexOf(0.toByte())
                if (zero > 0) {
                    val keyword = String(data, 0, zero, StandardCharsets.US_ASCII)
                    if (keyword == "chara" || keyword == "ccv3") {
                        val encoded = String(data, zero + 1, data.size - zero - 1, StandardCharsets.ISO_8859_1)
                        val decoded = runCatching {
                            String(java.util.Base64.getDecoder().decode(encoded.trim()), StandardCharsets.UTF_8)
                        }.getOrNull()
                        if (decoded != null) {
                            return Parsed(parseJson(decoded), bytes)
                        }
                    }
                }
            }
            if (type == "IEND") break
            offset = start + length + 4
        }
        throw IllegalArgumentException("No character data in that PNG.")
    }

    fun avatarAttachment(context: Context, bytes: ByteArray): Attachment =
        MediaAttachments.saveBytes(context, bytes, "png", "avatar.png")

    private fun readBytes(context: Context, uri: Uri): ByteArray {
        val stream = context.contentResolver.openInputStream(uri)
            ?: throw IllegalArgumentException("Could not open that file.")
        return stream.use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                out.write(buffer, 0, read)
            }
            out.toByteArray()
        }
    }

    private fun JsonObject.string(key: String): String =
        (this[key] as? JsonPrimitive)?.contentOrNull.orEmpty()

    private fun JsonObject.stringList(key: String): List<String> {
        val array = this[key] as? kotlinx.serialization.json.JsonArray ?: return emptyList()
        return array.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
    }
}
