@file:OptIn(ExperimentalMaterial3Api::class)

package com.ollie.simulacrum.ui.screens

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ollie.simulacrum.data.Message
import com.ollie.simulacrum.data.Preset
import com.ollie.simulacrum.ui.UiState
import com.ollie.simulacrum.ui.components.EditMessageDialog
import com.ollie.simulacrum.ui.components.MarkdownText
import com.ollie.simulacrum.ui.components.SimulationEditorDialog
import com.ollie.simulacrum.ui.components.SparkAvatar
import com.ollie.simulacrum.ui.components.countLabel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun ChatScreen(
    simId: String,
    state: UiState,
    presets: List<Preset>,
    onBack: () -> Unit,
    onSend: (String) -> Unit,
    onStop: () -> Unit,
    onRegenerate: () -> Unit,
    onSuggest: suspend (String) -> String,
    onEditMessage: (String, String) -> Unit,
    onUpdateSimulation: (String, String, String, Float?) -> Unit,
    onDelete: () -> Unit,
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val simulation = state.active?.takeIf { it.id == simId }

    if (simulation == null) {
        Scaffold(
            containerColor = MaterialTheme.colorScheme.background,
            topBar = {
                TopAppBar(
                    title = { Text("Simulation") },
                    navigationIcon = {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
                )
            },
        ) { inner ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(inner),
                contentAlignment = Alignment.Center,
            ) {
                if (state.activeLoading) {
                    CircularProgressIndicator()
                } else {
                    Text(
                        text = "Simulation not found.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        return
    }

    var showSettings by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var editingMessage by remember { mutableStateOf<Message?>(null) }
    val listState = rememberLazyListState()
    val streaming = state.streaming
    val itemCount = simulation.messages.size + if (streaming) 1 else 0

    LaunchedEffect(itemCount, simulation.id) {
        if (itemCount > 0) listState.scrollToItem(itemCount - 1)
    }
    LaunchedEffect(state.streamText.length) {
        if (streaming && itemCount > 0) {
            val info = listState.layoutInfo
            val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: -1
            if (lastVisible >= info.totalItemsCount - 2) {
                listState.scrollToItem(itemCount - 1)
            }
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                },
                title = {
                    Column {
                        Text(
                            text = simulation.title,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = listOf(
                                countLabel(simulation.messages.size),
                                simulation.model.ifBlank { state.settings.model },
                            ).joinToString("  ·  "),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                actions = {
                    IconButton(onClick = { showSettings = true }) {
                        Icon(Icons.Outlined.Edit, contentDescription = "Simulation settings")
                    }
                    IconButton(onClick = { confirmDelete = true }) {
                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete simulation")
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
                .consumeWindowInsets(inner)
                .imePadding(),
        ) {
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (simulation.messages.isEmpty() && !streaming) {
                    item(key = "empty") {
                        EmptyChat(
                            title = simulation.title,
                            onBegin = { onSend("Begin the simulation.") },
                        )
                    }
                } else {
                    itemsIndexed(
                        items = simulation.messages,
                        key = { _, message -> message.id },
                    ) { index, message ->
                        MessageBubble(
                            message = message,
                            isLast = index == simulation.messages.lastIndex,
                            streaming = streaming,
                            onCopy = {
                                clipboard.setText(AnnotatedString(message.content))
                                Toast.makeText(context, "Copied.", Toast.LENGTH_SHORT).show()
                            },
                            onEdit = { editingMessage = message },
                            onRegenerate = onRegenerate,
                        )
                    }
                    if (streaming) {
                        item(key = "streaming") {
                            StreamingBubble(text = state.streamText)
                        }
                    }
                }
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Composer(
                simId = simulation.id,
                streaming = streaming,
                onSend = onSend,
                onStop = onStop,
                onSuggest = onSuggest,
            )
        }
    }

    if (showSettings) {
        SimulationEditorDialog(
            presets = presets,
            initial = simulation,
            onDismiss = { showSettings = false },
            onSave = { title, prompt, model, temperature ->
                onUpdateSimulation(title, prompt, model, temperature)
                showSettings = false
            },
        )
    }

    editingMessage?.let { message ->
        EditMessageDialog(
            message = message,
            onDismiss = { editingMessage = null },
            onConfirm = { content ->
                onEditMessage(message.id, content)
                editingMessage = null
            },
        )
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("Delete simulation?") },
            text = {
                Text("“${simulation.title}” and its whole history will be removed. This cannot be undone.")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmDelete = false
                        onDelete()
                    },
                ) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text("Cancel") }
            },
        )
    }
}

@Composable
private fun EmptyChat(title: String, onBegin: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 56.dp, bottom = 32.dp, start = 16.dp, end = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        SparkAvatar(size = 52.dp)
        Spacer(Modifier.height(16.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = "The prompt is set and the bench is clean. Say what your character does or says — or let the simulation open the scene.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(20.dp))
        Button(onClick = onBegin, shape = RoundedCornerShape(14.dp)) {
            Text("Begin the simulation")
        }
    }
}

@Composable
private fun MessageBubble(
    message: Message,
    isLast: Boolean,
    streaming: Boolean,
    onCopy: () -> Unit,
    onEdit: () -> Unit,
    onRegenerate: () -> Unit,
) {
    val isUser = message.role == "user"
    Column(Modifier.fillMaxWidth()) {
        Text(
            text = if (isUser) "You" else "Simulation",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = if (isUser) TextAlign.End else TextAlign.Start,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 4.dp),
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
            verticalAlignment = Alignment.Top,
        ) {
            if (!isUser) {
                SparkAvatar()
                Spacer(Modifier.width(8.dp))
            }
            Surface(
                modifier = Modifier.widthIn(max = 560.dp),
                color = if (isUser) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.surface
                },
                contentColor = if (isUser) {
                    MaterialTheme.colorScheme.onPrimary
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
                shape = if (isUser) {
                    RoundedCornerShape(18.dp, 18.dp, 6.dp, 18.dp)
                } else {
                    RoundedCornerShape(6.dp, 18.dp, 18.dp, 18.dp)
                },
                border = if (isUser) null else BorderStroke(
                    1.dp,
                    MaterialTheme.colorScheme.outlineVariant,
                ),
            ) {
                if (isUser) {
                    Text(
                        text = message.content,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.padding(14.dp),
                    )
                } else {
                    MarkdownText(
                        text = message.content,
                        modifier = Modifier.padding(14.dp),
                    )
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
        ) {
            if (isUser) {
                TextButton(onClick = onEdit, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("Edit", style = MaterialTheme.typography.labelMedium)
                }
            }
            TextButton(onClick = onCopy, contentPadding = PaddingValues(horizontal = 8.dp)) {
                Text("Copy", style = MaterialTheme.typography.labelMedium)
            }
            if (!isUser && isLast && !streaming) {
                TextButton(onClick = onRegenerate, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("Regenerate", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun StreamingBubble(text: String) {
    Column(Modifier.fillMaxWidth()) {
        Text(
            text = "Simulation",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
        )
        Row(verticalAlignment = Alignment.Top) {
            SparkAvatar()
            Spacer(Modifier.width(8.dp))
            Surface(
                modifier = Modifier.widthIn(max = 560.dp),
                color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
                shape = RoundedCornerShape(6.dp, 18.dp, 18.dp, 18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            ) {
                if (text.isEmpty()) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Thinking…",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    Column(Modifier.padding(14.dp)) {
                        MarkdownText(text = text)
                        Spacer(Modifier.height(8.dp))
                        LinearProgressIndicator(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(2.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Composer(
    simId: String,
    streaming: Boolean,
    onSend: (String) -> Unit,
    onStop: () -> Unit,
    onSuggest: suspend (String) -> String,
) {
    var text by rememberSaveable(simId) { mutableStateOf("") }
    var suggesting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun submit() {
        if (streaming || suggesting) return
        val content = text.trim()
        if (content.isEmpty()) return
        text = ""
        onSend(content)
    }

    fun generate() {
        if (streaming || suggesting) return
        scope.launch {
            suggesting = true
            try {
                text = onSuggest(text.trim())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toast.makeText(
                    context,
                    e.message ?: "Could not generate a response.",
                    Toast.LENGTH_LONG,
                ).show()
            } finally {
                suggesting = false
            }
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        if (suggesting) {
            Box(
                modifier = Modifier.size(48.dp),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(20.dp),
                    strokeWidth = 2.dp,
                )
            }
        } else {
            IconButton(
                onClick = { generate() },
                enabled = !streaming,
                modifier = Modifier.size(44.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.AutoAwesome,
                    contentDescription = "Generate a response for me",
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        }
        Spacer(Modifier.width(4.dp))
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            modifier = Modifier.weight(1f),
            placeholder = { Text("What do you do or say?") },
            maxLines = 6,
            shape = RoundedCornerShape(22.dp),
            enabled = !streaming && !suggesting,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Default),
        )
        Spacer(Modifier.width(8.dp))
        if (streaming) {
            OutlinedIconButton(
                onClick = onStop,
                modifier = Modifier.size(52.dp),
            ) {
                Icon(Icons.Outlined.Stop, contentDescription = "Stop")
            }
        } else {
            FilledIconButton(
                onClick = { submit() },
                enabled = text.isNotBlank() && !suggesting,
                modifier = Modifier.size(52.dp),
            ) {
                Icon(Icons.AutoMirrored.Outlined.Send, contentDescription = "Send")
            }
        }
    }
}
