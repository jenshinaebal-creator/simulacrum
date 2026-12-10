package com.ollie.simulacrum.data

/**
 * Prompt shaping: characters, lorebook, variables, author notes, summaries.
 * Mirrors the web server's roleplay.js.
 */
object PromptBuilder {
    fun substitute(text: String, sim: Simulation, settings: Settings): String {
        val char = sim.character?.name?.takeIf { it.isNotBlank() } ?: "the character"
        val user = sim.promptConfig.userName.ifBlank { settings.userName }.ifBlank { "You" }
        return text
            .replace(Regex("\\{\\{char\\}\\}", RegexOption.IGNORE_CASE), char)
            .replace(Regex("\\{\\{user\\}\\}", RegexOption.IGNORE_CASE), user)
            .replace(
                Regex("\\{\\{scenario\\}\\}", RegexOption.IGNORE_CASE),
                sim.character?.scenario.orEmpty(),
            )
    }

    private fun characterBlock(character: Character?): String {
        if (character == null || character.name.isBlank()) return ""
        val lines = mutableListOf("Character: ${character.name}")
        if (character.description.isNotBlank()) lines += "Description: ${character.description}"
        if (character.personality.isNotBlank()) lines += "Personality: ${character.personality}"
        if (character.scenario.isNotBlank()) lines += "Scenario: ${character.scenario}"
        if (character.exampleDialogue.isNotBlank()) lines += "Example dialogue:\n${character.exampleDialogue}"
        return lines.joinToString("\n")
    }

    private fun rosterBlock(sim: Simulation): String {
        if (sim.characters.isEmpty()) return ""
        val lines = mutableListOf("Characters in this scene:")
        for (character in sim.characters) {
            val bits = mutableListOf(character.name.ifBlank { "Unnamed" })
            if (character.description.isNotBlank()) bits += character.description
            lines += "- ${bits.joinToString(" — ")}"
        }
        val speaker = sim.characters.firstOrNull { it.id == sim.speakerId }
        if (speaker != null) {
            lines += "Write this turn as ${speaker.name}. Other characters may react in narration."
        } else {
            lines += "Write the scene as the narrator, voicing every character as needed."
        }
        return lines.joinToString("\n")
    }

    fun activeLore(sim: Simulation, transcript: String): List<LoreEntry> {
        val haystack = transcript.lowercase()
        return sim.lorebook.filter { entry ->
            entry.content.isNotBlank() && entry.enabled &&
                (entry.alwaysOn || entry.keys.any { it.isNotBlank() && haystack.contains(it.lowercase()) })
        }
    }

    fun buildSystemPrompt(sim: Simulation, settings: Settings, transcript: String): String {
        val pieces = mutableListOf<String>()
        if (sim.systemPrompt.isNotBlank()) pieces += substitute(sim.systemPrompt, sim, settings)
        characterBlock(sim.character)?.takeIf { it.isNotBlank() }?.let {
            pieces += substitute(it, sim, settings)
        }
        rosterBlock(sim).takeIf { it.isNotBlank() }?.let {
            pieces += substitute(it, sim, settings)
        }
        if (sim.memory.isNotBlank()) {
            pieces += "Memory (always true):\n${substitute(sim.memory, sim, settings)}"
        }
        val lore = activeLore(sim, transcript)
        if (lore.isNotEmpty()) {
            pieces += "World info:\n" + lore.joinToString("\n") {
                "- ${substitute(it.content, sim, settings)}"
            }
        }
        if (sim.contextSummary.isNotBlank()) {
            pieces += "Story so far (summary):\n${substitute(sim.contextSummary, sim, settings)}"
        }
        if (sim.promptConfig.systemSuffix.isNotBlank()) {
            pieces += substitute(sim.promptConfig.systemSuffix, sim, settings)
        }
        if (pieces.isEmpty()) {
            return "You are a thoughtful, immersive roleplay partner. Stay in character, " +
                "respect the scene, and write vivid but grounded prose."
        }
        return pieces.joinToString("\n\n")
    }

    fun authorNote(sim: Simulation, settings: Settings): String {
        if (sim.promptConfig.authorNote.isBlank()) return ""
        return substitute(sim.promptConfig.authorNote, sim, settings)
    }

    fun postHistory(sim: Simulation, settings: Settings): String {
        if (sim.promptConfig.postHistory.isBlank()) return ""
        return substitute(sim.promptConfig.postHistory, sim, settings)
    }

    fun summaryUpTo(sim: Simulation): Int =
        sim.summaryUpTo.coerceIn(0, sim.messages.size)

    fun estimateTokens(sim: Simulation): Int {
        val system = buildList {
            add(sim.systemPrompt)
            sim.character?.let {
                add(it.description)
                add(it.personality)
                add(it.scenario)
                add(it.exampleDialogue)
            }
            add(sim.memory)
            add(sim.contextSummary)
            add(sim.promptConfig.authorNote)
            add(sim.promptConfig.postHistory)
            sim.lorebook.forEach { add(it.content) }
        }.joinToString("\n")
        val body = sim.messages.joinToString("\n") { it.content }
        return (system.length + body.length) / 4
    }

    fun summaryMessages(sim: Simulation, upTo: Int): List<Pair<String, String>> {
        val transcript = sim.messages.take(upTo)
            .joinToString("\n\n") {
                "${if (it.role == "assistant") "Assistant" else "User"}: ${it.content}"
            }
            .take(120000)
        return listOf(
            "system" to (
                "You compress roleplay transcripts into durable memory. Keep names, relationships, " +
                    "promises, injuries, locations, and unresolved threads. Write in plain prose, " +
                    "past tense, no headings, no commentary."
                ),
            "user" to "Summarize the story so far in at most 400 words.\n\n$transcript",
        )
    }

    fun titleMessages(sim: Simulation): List<Pair<String, String>> {
        val sample = sim.messages.take(6)
            .joinToString("\n") { "${it.role}: ${it.content}" }
            .take(6000)
        return listOf(
            "system" to (
                "You name roleplay scenes. Return only a title of at most 8 words, no quotes, " +
                    "no punctuation at the end, no explanation."
                ),
            "user" to "Name this scene:\n\n$sample",
        )
    }

    fun illustrationPrompt(message: Message?, sim: Simulation): String {
        val character = sim.character?.name?.takeIf { it.isNotBlank() }?.let { " featuring $it" } ?: ""
        val scene = message?.content.orEmpty().trim().take(1200)
        return "Illustration for a roleplay scene$character. " +
            "Scene: ${scene.ifBlank { "a quiet moment in the story" }}. " +
            "Cinematic lighting, detailed, no text, no watermark."
    }
}
