package com.ollie.simulacrum.data

import android.content.Context
import kotlinx.serialization.json.Json
import java.io.File

private val storageJson = Json {
    ignoreUnknownKeys = true
    prettyPrint = true
    encodeDefaults = true
}

class SettingsStore(context: Context) {
    private val file = File(context.filesDir, "settings.json")

    fun load(): Settings = runCatching {
        storageJson.decodeFromString(Settings.serializer(), file.readText())
    }.getOrDefault(Settings())

    fun save(settings: Settings) {
        writeAtomic(file, storageJson.encodeToString(Settings.serializer(), settings))
    }
}

class SimulationStore(context: Context) {
    private val dir = File(context.filesDir, "simulations").apply { mkdirs() }
    private val idPattern =
        Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

    fun list(): List<Simulation> =
        dir.listFiles { file -> file.isFile && file.extension == "json" }
            ?.mapNotNull { file ->
                runCatching {
                    storageJson.decodeFromString(Simulation.serializer(), file.readText())
                }.getOrNull()
            }
            ?.sortedByDescending { it.updatedAt }
            ?: emptyList()

    fun load(id: String): Simulation? {
        if (!idPattern.matches(id)) return null
        val file = File(dir, "$id.json")
        return runCatching {
            storageJson.decodeFromString(Simulation.serializer(), file.readText())
        }.getOrNull()
    }

    fun save(simulation: Simulation) {
        if (!idPattern.matches(simulation.id)) return
        val file = File(dir, "${simulation.id}.json")
        writeAtomic(file, storageJson.encodeToString(Simulation.serializer(), simulation))
    }

    fun delete(id: String) {
        if (idPattern.matches(id)) {
            File(dir, "$id.json").delete()
        }
    }
}

private fun writeAtomic(file: File, content: String) {
    file.parentFile?.mkdirs()
    val tmp = File(file.parentFile, "${file.name}.tmp")
    tmp.writeText(content)
    if (!tmp.renameTo(file)) {
        file.writeText(content)
        tmp.delete()
    }
}
