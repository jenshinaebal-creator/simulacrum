package com.ollie.simulacrum.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ollie.simulacrum.data.Character
import com.ollie.simulacrum.data.LoreEntry
import com.ollie.simulacrum.data.Message
import com.ollie.simulacrum.data.Preset
import com.ollie.simulacrum.data.PromptConfig
import com.ollie.simulacrum.data.RosterCharacter
import com.ollie.simulacrum.data.Simulation
import java.util.UUID

private fun loreToText(entries: List<LoreEntry>): String = entries.joinToString("\n") { entry ->
    val flags = if (entry.alwaysOn) " | always" else ""
    "${entry.keys.joinToString(",")} | ${entry.content.replace("\n", " ")}$flags"
}

private fun textToLore(text: String): List<LoreEntry> = text.lines().mapNotNull { line ->
    val trimmed = line.trim()
    if (trimmed.isEmpty()) return@mapNotNull null
    val parts = trimmed.split("|").map { it.trim() }
    val content = parts.getOrNull(1).orEmpty()
    if (content.isEmpty()) return@mapNotNull null
    LoreEntry(
        keys = parts[0].split(",").map { it.trim() }.filter { it.isNotEmpty() },
        content = content,
        alwaysOn = parts.getOrNull(2)?.equals("always", ignoreCase = true) == true,
    )
}

private fun rosterToText(entries: List<RosterCharacter>): String =
    entries.joinToString("\n") { "${it.name} | ${it.description}" }

private fun textToRoster(text: String): List<RosterCharacter> = text.lines().mapNotNull { line ->
    val trimmed = line.trim()
    if (trimmed.isEmpty()) return@mapNotNull null
    val parts = trimmed.split("|").map { it.trim() }
    val name = parts.getOrNull(0).orEmpty()
    if (name.isEmpty()) return@mapNotNull null
    RosterCharacter(name = name, description = parts.getOrNull(1).orEmpty())
}

@Composable
fun SimulationEditorDialog(
    presets: List<Preset>,
    initial: Simulation?,
    onDismiss: () -> Unit,
    onSave: (Simulation) -> Unit,
) {
    val base = initial ?: Simulation()
    var title by remember(initial?.id) { mutableStateOf(base.title) }
    var prompt by remember(initial?.id) { mutableStateOf(base.systemPrompt) }
    var model by remember(initial?.id) { mutableStateOf(base.model) }
    var temperature by remember(initial?.id) {
        mutableStateOf(base.temperature?.toString().orEmpty())
    }
    var charName by remember(initial?.id) { mutableStateOf(base.character?.name.orEmpty()) }
    var charDescription by remember(initial?.id) { mutableStateOf(base.character?.description.orEmpty()) }
    var charPersonality by remember(initial?.id) { mutableStateOf(base.character?.personality.orEmpty()) }
    var charScenario by remember(initial?.id) { mutableStateOf(base.character?.scenario.orEmpty()) }
    var charFirst by remember(initial?.id) { mutableStateOf(base.character?.firstMessage.orEmpty()) }
    var charExample by remember(initial?.id) { mutableStateOf(base.character?.exampleDialogue.orEmpty()) }
    var userName by remember(initial?.id) { mutableStateOf(base.promptConfig.userName) }
    var authorNote by remember(initial?.id) { mutableStateOf(base.promptConfig.authorNote) }
    var authorDepth by remember(initial?.id) { mutableStateOf(base.promptConfig.authorNoteDepth.toString()) }
    var postHistory by remember(initial?.id) { mutableStateOf(base.promptConfig.postHistory) }
    var systemSuffix by remember(initial?.id) { mutableStateOf(base.promptConfig.systemSuffix) }
    var memory by remember(initial?.id) { mutableStateOf(base.memory) }
    var loreText by remember(initial?.id) { mutableStateOf(loreToText(base.lorebook)) }
    var rosterText by remember(initial?.id) { mutableStateOf(rosterToText(base.characters)) }
    var summary by remember(initial?.id) { mutableStateOf(base.contextSummary) }
    var tagsText by remember(initial?.id) { mutableStateOf(base.tags.joinToString(", ")) }
    var folder by remember(initial?.id) { mutableStateOf(base.folder) }
    var advanced by remember { mutableStateOf(false) }
    var presetMenu by remember { mutableStateOf(false) }
    var selectedPreset by remember { mutableStateOf<Preset?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .widthIn(max = 560.dp)
                .heightIn(max = 760.dp),
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 6.dp,
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(24.dp),
            ) {
                Text(
                    text = if (initial == null) "Make a new simulation" else "Simulation settings",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = if (initial == null) {
                        "Pick a prompt, give it a name, and the world starts there."
                    } else {
                        "Changes apply to the next message in this chat."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(18.dp))

                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                if (initial == null) {
                    Spacer(Modifier.height(12.dp))
                    Box(Modifier.fillMaxWidth()) {
                        OutlinedButton(
                            onClick = { presetMenu = true },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = selectedPreset?.name ?: "Start from a preset",
                                modifier = Modifier.weight(1f),
                                textAlign = TextAlign.Start,
                            )
                            Icon(Icons.Outlined.ArrowDropDown, contentDescription = null)
                        }
                        DropdownMenu(
                            expanded = presetMenu,
                            onDismissRequest = { presetMenu = false },
                        ) {
                            presets.forEach { preset ->
                                DropdownMenuItem(
                                    text = {
                                        Column {
                                            Text(preset.name)
                                            Text(
                                                text = preset.description,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    },
                                    onClick = {
                                        selectedPreset = preset
                                        if (title.isBlank()) title = preset.name
                                        prompt = preset.prompt
                                        presetMenu = false
                                    },
                                )
                            }
                        }
                    }
                }

                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = prompt,
                    onValueChange = { prompt = it },
                    label = { Text("System prompt") },
                    minLines = 4,
                    maxLines = 10,
                    modifier = Modifier.fillMaxWidth(),
                )

                Spacer(Modifier.height(6.dp))
                TextButton(onClick = { advanced = !advanced }) {
                    Icon(
                        imageVector = if (advanced) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                        contentDescription = null,
                    )
                    Spacer(Modifier.width(4.dp))
                    Text("Character, prompt, lore and context")
                }

                AnimatedVisibility(visible = advanced) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedTextField(
                            value = charName,
                            onValueChange = { charName = it },
                            label = { Text("Character name") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = charDescription,
                            onValueChange = { charDescription = it },
                            label = { Text("Character description") },
                            minLines = 2,
                            maxLines = 5,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = charPersonality,
                            onValueChange = { charPersonality = it },
                            label = { Text("Personality") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = charScenario,
                            onValueChange = { charScenario = it },
                            label = { Text("Scenario") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = charFirst,
                            onValueChange = { charFirst = it },
                            label = { Text("First message") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = charExample,
                            onValueChange = { charExample = it },
                            label = { Text("Example dialogue") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )

                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedTextField(
                                value = userName,
                                onValueChange = { userName = it },
                                label = { Text("Your name") },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedTextField(
                                value = authorDepth,
                                onValueChange = { authorDepth = it },
                                label = { Text("Note depth") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                        }
                        OutlinedTextField(
                            value = authorNote,
                            onValueChange = { authorNote = it },
                            label = { Text("Author's note") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = postHistory,
                            onValueChange = { postHistory = it },
                            label = { Text("Post-history instructions") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = systemSuffix,
                            onValueChange = { systemSuffix = it },
                            label = { Text("System suffix") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = memory,
                            onValueChange = { memory = it },
                            label = { Text("Memory (always true)") },
                            minLines = 2,
                            maxLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = loreText,
                            onValueChange = { loreText = it },
                            label = { Text("Lorebook — keys | text | always") },
                            placeholder = { Text("lighthouse, sea | The light was dark for years.\ninn | The inn smells of pine.") },
                            minLines = 3,
                            maxLines = 8,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = rosterText,
                            onValueChange = { rosterText = it },
                            label = { Text("Group cast — name | description") },
                            minLines = 2,
                            maxLines = 5,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = summary,
                            onValueChange = { summary = it },
                            label = { Text("Story summary") },
                            minLines = 3,
                            maxLines = 8,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedTextField(
                                value = tagsText,
                                onValueChange = { tagsText = it },
                                label = { Text("Tags") },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedTextField(
                                value = folder,
                                onValueChange = { folder = it },
                                label = { Text("Folder") },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        OutlinedTextField(
                            value = model,
                            onValueChange = { model = it },
                            label = { Text("Model override") },
                            placeholder = { Text("Use the model from Settings") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = temperature,
                            onValueChange = { temperature = it },
                            label = { Text("Temperature override") },
                            placeholder = { Text("Use Settings") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }

                error?.let {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = it,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }

                Spacer(Modifier.height(20.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = onDismiss) { Text("Cancel") }
                    Spacer(Modifier.width(8.dp))
                    Button(
                        onClick = {
                            val parsed = temperature.trim().let {
                                if (it.isEmpty()) null else it.toFloatOrNull()
                            }
                            val depth = authorDepth.trim().toIntOrNull()
                            if (temperature.isNotBlank() && (parsed == null || parsed !in 0f..2f)) {
                                error = "Temperature must be between 0 and 2."
                            } else {
                                val character = Character(
                                    name = charName.trim(),
                                    description = charDescription,
                                    personality = charPersonality,
                                    scenario = charScenario,
                                    firstMessage = charFirst,
                                    exampleDialogue = charExample,
                                    creator = base.character?.creator.orEmpty(),
                                    tags = base.character?.tags.orEmpty(),
                                )
                                onSave(
                                    base.copy(
                                        title = title.trim().ifBlank { "Untitled simulation" },
                                        systemPrompt = prompt,
                                        model = model.trim(),
                                        temperature = parsed,
                                        character = character.takeIf { it.name.isNotBlank() },
                                        promptConfig = PromptConfig(
                                            userName = userName.trim().ifBlank { "You" },
                                            authorNote = authorNote,
                                            authorNoteDepth = (depth ?: 4).coerceIn(0, 200),
                                            postHistory = postHistory,
                                            systemSuffix = systemSuffix,
                                        ),
                                        memory = memory,
                                        lorebook = textToLore(loreText),
                                        characters = textToRoster(rosterText),
                                        contextSummary = summary,
                                        tags = tagsText.split(",").map { it.trim() }.filter { it.isNotEmpty() },
                                        folder = folder.trim(),
                                    ),
                                )
                            }
                        },
                    ) {
                        Text(if (initial == null) "Create simulation" else "Save changes")
                    }
                }
            }
        }
    }
}

@Composable
fun EditMessageDialog(
    message: Message,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by remember(message.id) { mutableStateOf(message.content) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit message") },
        text = {
            Column {
                Text(
                    text = "Saving removes every message after this one and generates a fresh reply from the edited text.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    minLines = 4,
                    maxLines = 10,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { if (text.isNotBlank()) onConfirm(text.trim()) },
                enabled = text.isNotBlank(),
            ) {
                Text("Save & regenerate")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}
