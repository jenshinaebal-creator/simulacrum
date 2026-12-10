package com.ollie.simulacrum.data

import kotlinx.serialization.Serializable
import java.util.UUID

@Serializable
data class Attachment(
    val id: String = UUID.randomUUID().toString(),
    val mime: String = "image/jpeg",
    val name: String = "image.jpg",
    val width: Int = 0,
    val height: Int = 0,
    // image | video | frame
    val kind: String = "image",
    // Absolute path to the downscaled JPEG or the copied video.
    val path: String = "",
    val durationMs: Long = 0,
    val atMs: Long = 0,
    val parentId: String = "",
)

@Serializable
data class Character(
    val name: String = "",
    val description: String = "",
    val personality: String = "",
    val scenario: String = "",
    val firstMessage: String = "",
    val exampleDialogue: String = "",
    val creator: String = "",
    val tags: List<String> = emptyList(),
)

@Serializable
data class RosterCharacter(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val description: String = "",
)

@Serializable
data class LoreEntry(
    val id: String = UUID.randomUUID().toString(),
    val keys: List<String> = emptyList(),
    val content: String = "",
    val enabled: Boolean = true,
    val alwaysOn: Boolean = false,
)

@Serializable
data class PromptConfig(
    val userName: String = "You",
    val authorNote: String = "",
    val authorNoteDepth: Int = 4,
    val postHistory: String = "",
    val systemSuffix: String = "",
)

@Serializable
data class Message(
    val id: String = UUID.randomUUID().toString(),
    val role: String,
    val content: String,
    val createdAt: Long = System.currentTimeMillis(),
    val attachments: List<Attachment> = emptyList(),
    val speakerId: String = "",
    val variants: List<String> = emptyList(),
    val variantIndex: Int = 0,
)

@Serializable
data class Simulation(
    val id: String = UUID.randomUUID().toString(),
    val title: String = "Untitled simulation",
    val systemPrompt: String = "",
    val model: String = "",
    val temperature: Float? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
    val messages: List<Message> = emptyList(),
    val avatar: String = "",
    val character: Character? = null,
    val characters: List<RosterCharacter> = emptyList(),
    val lorebook: List<LoreEntry> = emptyList(),
    val memory: String = "",
    val promptConfig: PromptConfig = PromptConfig(),
    val contextSummary: String = "",
    val summaryUpTo: Int = 0,
    val tags: List<String> = emptyList(),
    val folder: String = "",
    val speakerId: String = "",
)

@Serializable
data class Settings(
    val baseUrl: String = "https://api.openai.com/v1",
    val apiKey: String = "",
    val model: String = "gpt-4o-mini",
    val temperature: Float = 0.9f,
    val maxTokens: Int = 1200,
    val theme: String = "system",
    val searchEnabled: Boolean = false,
    val searchProvider: String = "duckduckgo",
    val searchBaseUrl: String = "",
    val userName: String = "You",
    val contextLimit: Int = 8192,
    val imageBaseUrl: String = "",
    val imageApiKey: String = "",
    val imageModel: String = "gpt-image-1",
    val imageSize: String = "1024x1024",
    val syncBaseUrl: String = "",
)

data class SimulationSummary(
    val id: String,
    val title: String,
    val preview: String,
    val messageCount: Int,
    val model: String,
    val updatedAt: Long,
    val tags: List<String> = emptyList(),
    val folder: String = "",
    val characterName: String = "",
    val avatar: String = "",
)

fun Simulation.toSummary(): SimulationSummary = SimulationSummary(
    id = id,
    title = title,
    preview = (systemPrompt.ifBlank { character?.description.orEmpty() })
        .replace(Regex("\\s+"), " ")
        .trim()
        .take(180),
    messageCount = messages.size,
    model = model,
    updatedAt = updatedAt,
    tags = tags,
    folder = folder,
    characterName = character?.name.orEmpty(),
    avatar = avatar,
)

data class Preset(
    val id: String,
    val name: String,
    val description: String,
    val prompt: String,
)
