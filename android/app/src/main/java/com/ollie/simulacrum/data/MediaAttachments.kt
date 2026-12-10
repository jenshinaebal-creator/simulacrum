package com.ollie.simulacrum.data

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID
import kotlin.math.ceil

/**
 * Turns picked media into what the model can read.
 *
 * Images are downscaled JPEGs. Videos stay on disk for playback and are
 * sampled into JPEG frames — one every two seconds — because OpenAI-compatible
 * chat endpoints do not accept raw video.
 */
object MediaAttachments {
    private const val MAX_EDGE = 1568
    private const val FRAME_EDGE = 1024
    private const val FRAME_INTERVAL_MS = 2000L
    private const val JPEG_QUALITY = 86

    fun directory(context: Context): File = File(context.filesDir, "attachments").apply { mkdirs() }

    fun prepare(context: Context, uri: Uri): List<Attachment> {
        val mime = context.contentResolver.getType(uri)?.lowercase().orEmpty()
        return when {
            mime.startsWith("image/") -> listOf(prepareImage(context, uri, mime))
            mime.startsWith("video/") -> prepareVideo(context, uri, mime)
            else -> throw IllegalArgumentException("Only images and videos can be attached.")
        }
    }

    fun prepareImage(context: Context, uri: Uri, mime: String = "image/*"): Attachment {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            throw IllegalArgumentException("Could not read that image.")
        }

        var sample = 1
        val longest = maxOf(bounds.outWidth, bounds.outHeight)
        while (longest / (sample * 2) >= MAX_EDGE) sample *= 2

        val decoded = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(
                it,
                null,
                BitmapFactory.Options().apply { inSampleSize = sample },
            )
        } ?: throw IllegalArgumentException("Could not read that image.")

        val scale = minOf(1f, MAX_EDGE.toFloat() / maxOf(decoded.width, decoded.height))
        val width = maxOf(1, (decoded.width * scale).toInt())
        val height = maxOf(1, (decoded.height * scale).toInt())
        val scaled = if (width == decoded.width && height == decoded.height) {
            decoded
        } else {
            Bitmap.createScaledBitmap(decoded, width, height, true)
        }

        val file = File(directory(context), "${UUID.randomUUID()}.jpg")
        file.outputStream().use { out -> scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out) }
        if (scaled !== decoded) scaled.recycle()
        decoded.recycle()

        return Attachment(
            id = file.nameWithoutExtension,
            mime = "image/jpeg",
            name = displayName(resolver, uri).replace(Regex("\\.[^.]+$"), "").take(200) + ".jpg",
            width = width,
            height = height,
            kind = "image",
            path = file.absolutePath,
        )
    }

    fun prepareVideo(context: Context, uri: Uri, mime: String = "video/mp4"): List<Attachment> {
        val resolver = context.contentResolver
        val ext = when (mime) {
            "video/webm" -> "webm"
            "video/quicktime" -> "mov"
            "video/x-m4v" -> "m4v"
            "video/ogg" -> "ogv"
            else -> "mp4"
        }

        val videoFile = File(directory(context), "${UUID.randomUUID()}.$ext")
        copyToFile(resolver, uri, videoFile)

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(videoFile.absolutePath)
            val durationMs = retriever
                .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull() ?: 0L
            val width = retriever
                .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
                ?.toIntOrNull() ?: 0
            val height = retriever
                .extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
                ?.toIntOrNull() ?: 0

            val baseName = displayName(resolver, uri).replace(Regex("\\.[^.]+$"), "").take(200)
            val videoId = UUID.randomUUID().toString()
            val video = Attachment(
                id = videoId,
                mime = mime,
                name = "$baseName.$ext",
                width = width,
                height = height,
                kind = "video",
                path = videoFile.absolutePath,
                durationMs = durationMs,
            )

            val count = if (durationMs > 0) {
                maxOf(2, ceil(durationMs.toDouble() / FRAME_INTERVAL_MS).toInt())
            } else {
                2
            }
            val frames = mutableListOf<Attachment>()
            for (index in 0 until count) {
                val atMs = if (durationMs > 0) durationMs * index / count else 0L
                val frame = runCatching {
                    retriever.getFrameAtTime(atMs * 1000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                }.getOrNull() ?: continue
                frames += saveFrame(context, frame, atMs, videoId, baseName)
            }

            return listOf(video) + frames
        } finally {
            runCatching { retriever.release() }
        }
    }

    private fun saveFrame(
        context: Context,
        frame: Bitmap,
        atMs: Long,
        parentId: String,
        baseName: String,
    ): Attachment {
        val scale = minOf(1f, FRAME_EDGE.toFloat() / maxOf(frame.width, frame.height))
        val width = maxOf(1, (frame.width * scale).toInt())
        val height = maxOf(1, (frame.height * scale).toInt())
        val scaled = if (width == frame.width && height == frame.height) {
            frame
        } else {
            Bitmap.createScaledBitmap(frame, width, height, true)
        }

        val file = File(directory(context), "${UUID.randomUUID()}.jpg")
        file.outputStream().use { out -> scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out) }
        if (scaled !== frame) scaled.recycle()
        frame.recycle()

        return Attachment(
            id = file.nameWithoutExtension,
            mime = "image/jpeg",
            name = "$baseName-frame.jpg",
            width = width,
            height = height,
            kind = "frame",
            path = file.absolutePath,
            atMs = atMs,
            parentId = parentId,
        )
    }

    fun delete(attachments: List<Attachment>) {
        attachments.forEach { attachment ->
            if (attachment.path.isNotBlank()) File(attachment.path).delete()
        }
    }

    fun saveBytes(
        context: Context,
        bytes: ByteArray,
        ext: String,
        name: String = "illustration.$ext",
        kind: String = "image",
    ): Attachment {
        val file = File(directory(context), "${UUID.randomUUID()}.$ext")
        file.writeBytes(bytes)
        return Attachment(
            id = file.nameWithoutExtension,
            mime = when (ext.lowercase()) {
                "jpg", "jpeg" -> "image/jpeg"
                "webp" -> "image/webp"
                "gif" -> "image/gif"
                else -> "image/png"
            },
            name = name,
            kind = kind,
            path = file.absolutePath,
        )
    }

    fun readBase64(attachment: Attachment): String? {
        if (attachment.path.isBlank()) return null
        val file = File(attachment.path)
        if (!file.isFile) return null
        return runCatching {
            java.util.Base64.getEncoder().encodeToString(file.readBytes())
        }.getOrNull()
    }

    fun clone(context: Context, attachment: Attachment): Attachment? {
        if (attachment.path.isBlank()) return null
        val source = File(attachment.path)
        if (!source.isFile) return null
        val ext = source.extension.ifBlank { "bin" }
        val target = File(directory(context), "${UUID.randomUUID()}.$ext")
        return runCatching {
            source.copyTo(target, overwrite = true)
            attachment.copy(id = target.nameWithoutExtension, path = target.absolutePath)
        }.getOrNull()
    }

    private fun copyToFile(resolver: ContentResolver, uri: Uri, target: File) {
        val stream = resolver.openInputStream(uri)
            ?: throw IllegalArgumentException("Could not open that file.")
        stream.use { input ->
            target.outputStream().use { out ->
                val buffer = ByteArray(128 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                }
            }
        }
    }

    private fun displayName(resolver: ContentResolver, uri: Uri): String {
        val projection = arrayOf(OpenableColumns.DISPLAY_NAME)
        resolver.query(uri, projection, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (index >= 0) {
                    val value = cursor.getString(index)
                    if (!value.isNullOrBlank()) return value
                }
            }
        }
        return "attachment"
    }
}
