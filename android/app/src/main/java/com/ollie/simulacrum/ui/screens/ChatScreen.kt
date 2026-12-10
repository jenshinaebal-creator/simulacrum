@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package com.ollie.simulacrum.ui.screens

import android.graphics.BitmapFactory
import android.net.Uri
import android.speech.tts.TextToSpeech
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.ollie.simulacrum.data.Attachment
import com.ollie.simulacrum.data.MediaAttachments
import com.ollie.simulacrum.data.Message
import com.ollie.simulacrum.data.Preset
import com.ollie.simulacrum.data.RosterCharacter
import com.ollie.simulacrum.data.Simulation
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
    onSend: (String, List<Attachment>) -> Unit,
    onStop: () -> Unit,
    onRegenerate: () -> Unit,
    onSuggest: suspend (String) -> String,
    onEditMessage: (String, String) -> Unit,
    onUpdateSimulation: (Simulation) -> Unit,
    onDelete: () -> Unit,
    onPrepareImages: suspend (List<Uri>) -> List<Attachment>,
    onDiscardImages: (List<Attachment>) -> Unit,
    onLoadModels: suspend () -> List<String>,
    onSelectModel: (String) -> Unit,
    onSummarize: (Int) -> Unit,
    onBranch: (String) -> Unit,
    onSwitchVariant: (String, Int) -> Unit,
    onIllustrate: (String) -> Unit,
    onSpeakerChange: (String) -> Unit,
    onExportBundle: () -> Unit,
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val simulation = state.active?.takeIf { it.id == simId }
    val ttsRef = remember { arrayOfNulls<TextToSpeech>(1) }

    DisposableEffect(Unit) {
        val engine = TextToSpeech(context) { status ->
            if (status != TextToSpeech.SUCCESS) {
                ttsRef[0]?.shutdown()
                ttsRef[0] = null
            }
        }
        ttsRef[0] = engine
        onDispose {
            engine.stop()
            engine.shutdown()
            ttsRef[0] = null
        }
    }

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
    var modelMenu by remember { mutableStateOf(false) }
    var models by remember { mutableStateOf<List<String>>(emptyList()) }
    var modelsLoading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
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
                    Box {
                        TextButton(
                            onClick = {
                                modelMenu = true
                                if (models.isEmpty() && !modelsLoading) {
                                    scope.launch {
                                        modelsLoading = true
                                        try {
                                            models = onLoadModels()
                                        } catch (e: CancellationException) {
                                            throw e
                                        } catch (e: Exception) {
                                            Toast.makeText(
                                                context,
                                                e.message ?: "Could not load models.",
                                                Toast.LENGTH_LONG,
                                            ).show()
                                        } finally {
                                            modelsLoading = false
                                        }
                                    }
                                }
                            },
                        ) {
                            Text(
                                text = simulation.model.ifBlank { state.settings.model },
                                style = MaterialTheme.typography.labelMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.widthIn(max = 120.dp),
                            )
                            Icon(
                                Icons.Outlined.ArrowDropDown,
                                contentDescription = "Choose model",
                            )
                        }
                        DropdownMenu(
                            expanded = modelMenu,
                            onDismissRequest = { modelMenu = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("Default — ${state.settings.model}") },
                                onClick = {
                                    modelMenu = false
                                    onSelectModel("")
                                },
                            )
                            if (modelsLoading) {
                                DropdownMenuItem(
                                    text = {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            CircularProgressIndicator(
                                                modifier = Modifier.size(14.dp),
                                                strokeWidth = 2.dp,
                                            )
                                            Spacer(Modifier.width(8.dp))
                                            Text("Loading models…")
                                        }
                                    },
                                    onClick = {},
                                )
                            }
                            models.forEach { id ->
                                DropdownMenuItem(
                                    text = { Text(id) },
                                    onClick = {
                                        modelMenu = false
                                        onSelectModel(id)
                                    },
                                )
                            }
                            DropdownMenuItem(
                                text = { Text("Export bundle") },
                                onClick = {
                                    modelMenu = false
                                    onExportBundle()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Summarize old turns") },
                                onClick = {
                                    modelMenu = false
                                    onSummarize((simulation.messages.size - 6).coerceAtLeast(1))
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Refresh models") },
                                onClick = {
                                    scope.launch {
                                        modelsLoading = true
                                        try {
                                            models = onLoadModels()
                                        } catch (e: CancellationException) {
                                            throw e
                                        } catch (e: Exception) {
                                            Toast.makeText(
                                                context,
                                                e.message ?: "Could not load models.",
                                                Toast.LENGTH_LONG,
                                            ).show()
                                        } finally {
                                            modelsLoading = false
                                        }
                                    }
                                },
                            )
                        }
                    }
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
                            onBegin = { onSend("Begin the simulation.", emptyList()) },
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
                            onSpeak = {
                                val engine = ttsRef[0]
                                if (engine != null) {
                                    engine.speak(message.content, TextToSpeech.QUEUE_FLUSH, null, "message")
                                } else {
                                    Toast.makeText(context, "Speech is not available.", Toast.LENGTH_SHORT).show()
                                }
                            },
                            onIllustrate = { onIllustrate(message.id) },
                            onBranch = { onBranch(message.id) },
                            onVariant = { index -> onSwitchVariant(message.id, index) },
                        )
                    }
                    if (streaming) {
                        item(key = "streaming") {
                            StreamingBubble(text = state.streamText, status = state.streamStatus)
                        }
                    }
                }
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            if (simulation.characters.isNotEmpty()) {
                SpeakerBar(
                    speakers = simulation.characters,
                    speakerId = simulation.speakerId,
                    onSelect = onSpeakerChange,
                )
            }
            Composer(
                simId = simulation.id,
                streaming = streaming,
                onSend = onSend,
                onStop = onStop,
                onSuggest = onSuggest,
                onPrepareImages = onPrepareImages,
                onDiscardImages = onDiscardImages,
            )
        }
    }

    if (showSettings) {
        SimulationEditorDialog(
            presets = presets,
            initial = simulation,
            onDismiss = { showSettings = false },
            onSave = { updated ->
                onUpdateSimulation(updated)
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
    onSpeak: () -> Unit,
    onIllustrate: () -> Unit,
    onBranch: () -> Unit,
    onVariant: (Int) -> Unit,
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
                Column(Modifier.padding(14.dp)) {
                    if (message.content.isNotBlank()) {
                        if (isUser) {
                            Text(
                                text = message.content,
                                style = MaterialTheme.typography.bodyLarge,
                            )
                        } else {
                            MarkdownText(text = message.content)
                        }
                    }
                    if (message.attachments.isNotEmpty()) {
                        if (message.content.isNotBlank()) Spacer(Modifier.height(10.dp))
                        AttachedMedia(attachments = message.attachments)
                    }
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
            if (!isUser) {
                TextButton(onClick = onSpeak, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("Speak", style = MaterialTheme.typography.labelMedium)
                }
                TextButton(onClick = onIllustrate, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("Illustrate", style = MaterialTheme.typography.labelMedium)
                }
            }
            TextButton(onClick = onBranch, contentPadding = PaddingValues(horizontal = 8.dp)) {
                Text("Branch", style = MaterialTheme.typography.labelMedium)
            }
            if (!isUser && isLast && !streaming) {
                TextButton(onClick = onRegenerate, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("Regenerate", style = MaterialTheme.typography.labelMedium)
                }
            }
            if (message.variants.size > 1) {
                TextButton(
                    onClick = {
                        val next = (message.variantIndex - 1 + message.variants.size) % message.variants.size
                        onVariant(next)
                    },
                    contentPadding = PaddingValues(horizontal = 6.dp),
                ) {
                    Text("‹", style = MaterialTheme.typography.labelMedium)
                }
                Text(
                    text = "${message.variantIndex + 1}/${message.variants.size}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                TextButton(
                    onClick = { onVariant((message.variantIndex + 1) % message.variants.size) },
                    contentPadding = PaddingValues(horizontal = 6.dp),
                ) {
                    Text("›", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun StreamingBubble(text: String, status: String) {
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
                            text = status.ifEmpty { "Thinking…" },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    Column(Modifier.padding(14.dp)) {
                        MarkdownText(text = text)
                        if (status.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(12.dp),
                                    strokeWidth = 2.dp,
                                )
                                Spacer(Modifier.width(7.dp))
                                Text(
                                    text = status,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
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
private fun SpeakerBar(
    speakers: List<RosterCharacter>,
    speakerId: String,
    onSelect: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val current = speakers.firstOrNull { it.id == speakerId }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Replying as",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.width(8.dp))
        Box {
            OutlinedButton(onClick = { open = true }) {
                Text(current?.name ?: "Narrator / auto", style = MaterialTheme.typography.labelMedium)
                Icon(Icons.Outlined.ArrowDropDown, contentDescription = null)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                DropdownMenuItem(
                    text = { Text("Narrator / auto") },
                    onClick = {
                        open = false
                        onSelect("")
                    },
                )
                speakers.forEach { speaker ->
                    DropdownMenuItem(
                        text = { Text(speaker.name) },
                        onClick = {
                            open = false
                            onSelect(speaker.id)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun AttachedMedia(attachments: List<Attachment>) {
    val visible = attachments.filter { it.kind != "frame" }
    if (visible.isEmpty()) return
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        maxItemsInEachRow = 2,
    ) {
        visible.forEach { attachment ->
            if (attachment.kind == "video") {
                VideoAttachment(
                    attachment = attachment,
                    modifier = Modifier
                        .widthIn(max = 320.dp)
                        .height(200.dp)
                        .clip(RoundedCornerShape(10.dp)),
                )
            } else {
                AttachmentPreview(
                    attachment = attachment,
                    modifier = Modifier
                        .size(140.dp)
                        .clip(RoundedCornerShape(10.dp)),
                )
            }
        }
    }
}

@Composable
private fun VideoAttachment(attachment: Attachment, modifier: Modifier = Modifier) {
    AndroidView(
        modifier = modifier,
        factory = { context ->
            VideoView(context).apply {
                tag = attachment.path
                setVideoPath(attachment.path)
                val controller = MediaController(context)
                controller.setAnchorView(this)
                setMediaController(controller)
                setOnPreparedListener { player ->
                    player.isLooping = false
                    seekTo(1)
                }
            }
        },
        update = { view ->
            if (view.tag != attachment.path) {
                view.tag = attachment.path
                view.setVideoPath(attachment.path)
            }
        },
    )
}

@Composable
private fun AttachmentPreview(
    attachment: Attachment,
    modifier: Modifier = Modifier,
) {
    val bitmap = remember(attachment.path) {
        runCatching { BitmapFactory.decodeFile(attachment.path) }.getOrNull()
    }
    if (bitmap != null) {
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = attachment.name,
            contentScale = ContentScale.Crop,
            modifier = modifier,
        )
    } else {
        Box(modifier.background(MaterialTheme.colorScheme.surfaceVariant))
    }
}

@Composable
private fun Composer(
    simId: String,
    streaming: Boolean,
    onSend: (String, List<Attachment>) -> Unit,
    onStop: () -> Unit,
    onSuggest: suspend (String) -> String,
    onPrepareImages: suspend (List<Uri>) -> List<Attachment>,
    onDiscardImages: (List<Attachment>) -> Unit,
) {
    var text by rememberSaveable(simId) { mutableStateOf("") }
    var suggesting by remember { mutableStateOf(false) }
    var attaching by remember { mutableStateOf(false) }
    var pending by remember(simId) { mutableStateOf<List<Attachment>>(emptyList()) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    // Unsent picks are temp files; drop them when the composer leaves the screen.
    val livePending by rememberUpdatedState(pending)
    DisposableEffect(simId) {
        onDispose { onDiscardImages(livePending) }
    }

    val pickMedia = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(100),
    ) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            attaching = true
            try {
                pending = pending + onPrepareImages(uris)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Toast.makeText(
                    context,
                    e.message ?: "Could not attach that file.",
                    Toast.LENGTH_LONG,
                ).show()
            } finally {
                attaching = false
            }
        }
    }

    fun submit() {
        if (streaming || suggesting || attaching) return
        val content = text.trim()
        if (content.isEmpty() && pending.isEmpty()) return
        val outgoing = pending
        text = ""
        pending = emptyList()
        onSend(content, outgoing)
    }

    fun generate() {
        if (streaming || suggesting || attaching) return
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

    Column(modifier = Modifier.fillMaxWidth()) {
        val visiblePending = pending.filter { it.kind != "frame" }
        if (visiblePending.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, end = 16.dp, top = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                visiblePending.forEach { attachment ->
                    Box {
                        val poster = if (attachment.kind == "video") {
                            pending.firstOrNull { it.parentId == attachment.id } ?: attachment
                        } else {
                            attachment
                        }
                        AttachmentPreview(
                            attachment = poster,
                            modifier = Modifier
                                .size(60.dp)
                                .clip(RoundedCornerShape(10.dp)),
                        )
                        IconButton(
                            onClick = {
                                val group = pending.filter {
                                    it.id == attachment.id || it.parentId == attachment.id
                                }
                                pending = pending.filterNot { it in group }
                                onDiscardImages(group)
                            },
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(2.dp)
                                .size(20.dp)
                                .background(MaterialTheme.colorScheme.surface, CircleShape),
                        ) {
                            Icon(
                                Icons.Outlined.Close,
                                contentDescription = "Remove attachment",
                                tint = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.size(13.dp),
                            )
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            IconButton(
                onClick = {
                    pickMedia.launch(
                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo),
                    )
                },
                enabled = !streaming && !suggesting && !attaching,
                modifier = Modifier.size(44.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.AttachFile,
                    contentDescription = "Attach images or video",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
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
                placeholder = {
                    Text(
                        when {
                            pending.isEmpty() -> "What do you do or say?"
                            pending.any { it.kind == "video" } -> "Describe the video…"
                            else -> "Describe the image…"
                        },
                    )
                },
                maxLines = 6,
                shape = RoundedCornerShape(22.dp),
                enabled = !streaming && !suggesting && !attaching,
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
                    enabled = (text.isNotBlank() || pending.isNotEmpty()) &&
                        !suggesting &&
                        !attaching,
                    modifier = Modifier.size(52.dp),
                ) {
                    Icon(Icons.AutoMirrored.Outlined.Send, contentDescription = "Send")
                }
            }
        }
    }
}
