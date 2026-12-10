package com.ollie.simulacrum.data

import android.content.Context

class PresetRepository(private val context: Context) {
    fun loadAll(): List<Preset> = listOf(
        Preset(
            id = "world-simulator",
            name = "Realistic world simulator",
            description = "The AI is the world itself. You are one ordinary person inside it.",
            prompt = read("presets/world_simulator.txt"),
        ),
        Preset(
            id = "fantasy-adventure",
            name = "Fantasy adventure",
            description = "A patient game master runs a living fantasy world for one traveler.",
            prompt = read("presets/fantasy_adventure.txt"),
        ),
        Preset(
            id = "noir-detective",
            name = "Noir detective",
            description = "Rain-soaked, morally gray, hard-boiled investigation.",
            prompt = read("presets/noir_detective.txt"),
        ),
        Preset(
            id = "sci-fi-derelict",
            name = "Sci-fi derelict",
            description = "Hard science fiction aboard a ship that should not be answering.",
            prompt = read("presets/sci_fi_derelict.txt"),
        ),
    )

    private fun read(path: String): String = runCatching {
        context.assets.open(path).bufferedReader().use { it.readText() }
    }.getOrDefault("")
}
