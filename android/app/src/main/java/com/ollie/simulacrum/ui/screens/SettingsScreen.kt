@file:OptIn(ExperimentalMaterial3Api::class)

package com.ollie.simulacrum.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.ollie.simulacrum.data.Settings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(
    settings: Settings,
    onBack: () -> Unit,
    onSave: (Settings) -> Unit,
    onThemeChange: (String) -> Unit,
    fetchModels: suspend (String, String) -> List<String>,
) {
    var baseUrl by remember { mutableStateOf(settings.baseUrl) }
    var apiKey by remember { mutableStateOf(settings.apiKey) }
    var model by remember { mutableStateOf(settings.model) }
    var temperature by remember { mutableStateOf(settings.temperature.toString()) }
    var maxTokens by remember { mutableStateOf(settings.maxTokens.toString()) }
    var searchEnabled by remember { mutableStateOf(settings.searchEnabled) }
    var searchProvider by remember { mutableStateOf(settings.searchProvider) }
    var searchBaseUrl by remember { mutableStateOf(settings.searchBaseUrl) }
    var userName by remember { mutableStateOf(settings.userName) }
    var contextLimit by remember { mutableStateOf(settings.contextLimit.toString()) }
    var imageBaseUrl by remember { mutableStateOf(settings.imageBaseUrl) }
    var imageApiKey by remember { mutableStateOf(settings.imageApiKey) }
    var imageModel by remember { mutableStateOf(settings.imageModel) }
    var imageSize by remember { mutableStateOf(settings.imageSize) }
    var syncBaseUrl by remember { mutableStateOf(settings.syncBaseUrl) }
    var keyVisible by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }
    var statusIsError by remember { mutableStateOf(false) }
    var models by remember { mutableStateOf<List<String>>(emptyList()) }
    var showModels by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun save() {
        val temp = temperature.trim().toFloatOrNull()
        val max = maxTokens.trim().toIntOrNull()
        val error = when {
            baseUrl.isBlank() -> "Base URL cannot be empty."
            !baseUrl.trim().startsWith("http://") && !baseUrl.trim().startsWith("https://") ->
                "Base URL must start with http:// or https://."
            model.isBlank() -> "Model name cannot be empty."
            temp == null || temp < 0f || temp > 2f -> "Temperature must be between 0 and 2."
            max == null || max < 0 || max > 32768 -> "Max tokens must be between 0 and 32768."
            else -> null
        }
        if (error != null) {
            status = error
            statusIsError = true
            return
        }
        if (temp == null || max == null) return
        onSave(
            Settings(
                baseUrl = baseUrl.trim(),
                apiKey = apiKey.trim(),
                model = model.trim(),
                temperature = temp,
                maxTokens = max,
                theme = settings.theme,
                searchEnabled = searchEnabled,
                searchProvider = searchProvider,
                searchBaseUrl = searchBaseUrl.trim(),
                userName = userName.trim().ifBlank { "You" },
                contextLimit = contextLimit.toIntOrNull()?.coerceAtLeast(512) ?: 8192,
                imageBaseUrl = imageBaseUrl.trim(),
                imageApiKey = imageApiKey.trim(),
                imageModel = imageModel.trim().ifBlank { "gpt-image-1" },
                imageSize = imageSize.trim().ifBlank { "1024x1024" },
                syncBaseUrl = syncBaseUrl.trim(),
            ),
        )
        status = "Saved."
        statusIsError = false
    }

    fun fetch(testOnly: Boolean) {
        if (busy) return
        scope.launch {
            busy = true
            status = "Contacting the server…"
            statusIsError = false
            try {
                val list = fetchModels(baseUrl.trim(), apiKey.trim())
                models = list
                status = if (list.isEmpty()) {
                    "Connected. The server listed no models."
                } else {
                    "Connected — ${list.size} models available."
                }
                statusIsError = false
                if (!testOnly) showModels = true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                status = e.message ?: "Connection failed."
                statusIsError = true
            } finally {
                busy = false
            }
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Settings") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(inner)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
        ) {
            Text(
                text = "One connection, used by every simulation. The key stays on this device.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            Spacer(Modifier.height(20.dp))
            SectionTitle(
                title = "Connection",
                subtitle = "Point this at OpenAI or any server that speaks the chat completions API — Ollama, LM Studio, vLLM, llama.cpp, a proxy.",
            )
            OutlinedTextField(
                value = baseUrl,
                onValueChange = { baseUrl = it },
                label = { Text("Base URL") },
                placeholder = { Text("https://api.openai.com/v1") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                text = "Example: http://192.168.1.10:11434/v1",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            Spacer(Modifier.height(14.dp))
            OutlinedTextField(
                value = apiKey,
                onValueChange = { apiKey = it },
                label = { Text("API key") },
                singleLine = true,
                visualTransformation = if (keyVisible) {
                    VisualTransformation.None
                } else {
                    PasswordVisualTransformation()
                },
                trailingIcon = {
                    IconButton(onClick = { keyVisible = !keyVisible }) {
                        Icon(
                            imageVector = if (keyVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (keyVisible) "Hide key" else "Show key",
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                text = "Stored in this app's private storage and sent only to the base URL above. Local servers such as Ollama usually ignore it.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            Spacer(Modifier.height(14.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = model,
                    onValueChange = { model = it },
                    label = { Text("Default model") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                OutlinedButton(onClick = { fetch(false) }, enabled = !busy) {
                    Text("Load")
                }
            }
            Text(
                text = "Used unless a simulation overrides it. “Load” asks the server for its model list.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            HorizontalDivider(
                modifier = Modifier.padding(vertical = 20.dp),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SectionTitle(
                title = "Defaults",
                subtitle = "Applied to new messages. A simulation can override the temperature, and a simulation with no model override uses the default above.",
            )
            Row {
                OutlinedTextField(
                    value = temperature,
                    onValueChange = { temperature = it },
                    label = { Text("Temperature") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(12.dp))
                OutlinedTextField(
                    value = maxTokens,
                    onValueChange = { maxTokens = it },
                    label = { Text("Max tokens") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
            }
            Text(
                text = "0 is strict, 2 is wild. Roleplay usually lives between 0.7 and 1.1. Max tokens 0 lets the server decide.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            Spacer(Modifier.height(14.dp))
            Row {
                OutlinedTextField(
                    value = userName,
                    onValueChange = { userName = it },
                    label = { Text("Your name") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(12.dp))
                OutlinedTextField(
                    value = contextLimit,
                    onValueChange = { contextLimit = it },
                    label = { Text("Context budget") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
            }
            Text(
                text = "Your name fills {{user}} in prompts. The context budget drives the chat header meter.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            HorizontalDivider(
                modifier = Modifier.padding(vertical = 20.dp),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SectionTitle(
                title = "Web search",
                subtitle = "Lets the model search the public web and read pages while it answers. Needs a model that supports tool calling. Off by default.",
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = searchEnabled, onCheckedChange = { searchEnabled = it })
                Spacer(Modifier.width(6.dp))
                Text("Let the model search the web", style = MaterialTheme.typography.bodyMedium)
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = searchProvider != "searxng",
                    onClick = { searchProvider = "duckduckgo" },
                    label = { Text("DuckDuckGo") },
                )
                FilterChip(
                    selected = searchProvider == "searxng",
                    onClick = { searchProvider = "searxng" },
                    label = { Text("SearXNG") },
                )
            }
            if (searchProvider == "searxng") {
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = searchBaseUrl,
                    onValueChange = { searchBaseUrl = it },
                    label = { Text("SearXNG base URL") },
                    placeholder = { Text("https://searx.example.com") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Text(
                text = "DuckDuckGo works without a key. A SearXNG instance must allow format=json.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            HorizontalDivider(
                modifier = Modifier.padding(vertical = 20.dp),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SectionTitle(
                title = "Image generation",
                subtitle = "An OpenAI-compatible /images/generations endpoint. The Illustrate button uses it.",
            )
            OutlinedTextField(
                value = imageBaseUrl,
                onValueChange = { imageBaseUrl = it },
                label = { Text("Image base URL") },
                placeholder = { Text("https://api.openai.com/v1") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = imageApiKey,
                onValueChange = { imageApiKey = it },
                label = { Text("Image API key") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))
            Row {
                OutlinedTextField(
                    value = imageModel,
                    onValueChange = { imageModel = it },
                    label = { Text("Image model") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(12.dp))
                OutlinedTextField(
                    value = imageSize,
                    onValueChange = { imageSize = it },
                    label = { Text("Size") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
            }
            Text(
                text = "Leave the URL empty to hide Illustrate. The chat key is used when no image key is set.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )

            HorizontalDivider(
                modifier = Modifier.padding(vertical = 20.dp),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SectionTitle(
                title = "Sync",
                subtitle = "Point this at a running Simulacrum Node server. Push and pull live in the home-screen menu.",
            )
            OutlinedTextField(
                value = syncBaseUrl,
                onValueChange = { syncBaseUrl = it },
                label = { Text("Server URL") },
                placeholder = { Text("http://192.168.1.10:6767") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )

            HorizontalDivider(
                modifier = Modifier.padding(vertical = 20.dp),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SectionTitle(title = "Appearance", subtitle = "Two benches. Same work.")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ThemeChip("System", "system", settings.theme, onThemeChange)
                ThemeChip("White", "light", settings.theme, onThemeChange)
                ThemeChip("Dark", "dark", settings.theme, onThemeChange)
            }

            Spacer(Modifier.height(26.dp))
            Button(
                onClick = { save() },
                modifier = Modifier.fillMaxWidth(),
                enabled = !busy,
            ) {
                Text("Save settings")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedButton(
                onClick = { fetch(true) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !busy,
            ) {
                Text("Test connection")
            }

            status?.let { message ->
                Spacer(Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (busy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(
                        text = message,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (statusIsError) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.primary
                        },
                    )
                }
            }

            Spacer(Modifier.height(28.dp))
            Text(
                text = "Simulacrum 1.1",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            Spacer(Modifier.height(40.dp))
        }
    }

    if (showModels) {
        AlertDialog(
            onDismissRequest = { showModels = false },
            title = { Text("Models") },
            text = {
                if (models.isEmpty()) {
                    Text("The server returned no models.")
                } else {
                    LazyColumn(modifier = Modifier.heightIn(max = 360.dp)) {
                        items(models) { id ->
                            Text(
                                text = id,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        model = id
                                        showModels = false
                                    }
                                    .padding(vertical = 10.dp),
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showModels = false }) { Text("Close") }
            },
        )
    }
}

@Composable
private fun SectionTitle(title: String, subtitle: String) {
    Text(
        text = title,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.SemiBold,
    )
    Spacer(Modifier.height(4.dp))
    Text(
        text = subtitle,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Spacer(Modifier.height(14.dp))
}

@Composable
private fun ThemeChip(
    label: String,
    mode: String,
    current: String,
    onSelect: (String) -> Unit,
) {
    FilterChip(
        selected = current == mode,
        onClick = { onSelect(mode) },
        label = { Text(label) },
    )
}
