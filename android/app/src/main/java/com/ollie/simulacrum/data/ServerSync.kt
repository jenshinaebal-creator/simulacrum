package com.ollie.simulacrum.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Talks to another Simulacrum Node server for push/pull sync. */
class ServerSync {
    private val json = Json { ignoreUnknownKeys = true }

    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.MINUTES)
        .build()

    fun list(baseUrl: String): List<ServerSimulation> {
        val body = get(baseUrl.trimEnd('/') + "/api/simulations")
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: return emptyList()
        val array = root["simulations"] as? JsonArray ?: return emptyList()
        return array.mapNotNull { element ->
            val item = element as? JsonObject ?: return@mapNotNull null
            ServerSimulation(
                id = (item["id"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                title = (item["title"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                updatedAt = (item["updatedAt"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
            )
        }
    }

    fun fetchBundle(baseUrl: String, id: String): String =
        get("${baseUrl.trimEnd('/')}/api/simulations/$id/bundle")

    fun pushBundle(baseUrl: String, bundleJson: String, replace: Boolean) {
        // Merge the flag into the existing bundle object without re-encoding it.
        val merged = bundleJson.trimEnd().removeSuffix("}") +
            ",\"replace\":" + (if (replace) "true" else "false") + "}"
        val request = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/simulations/import")
            .post(merged.toRequestBody(JSON))
            .build()
        execute(request)
    }

    private fun get(url: String): String {
        val request = Request.Builder().url(url).get().build()
        return execute(request)
    }

    private fun execute(request: Request): String {
        try {
            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    throw ApiException("Server returned ${response.code}: ${body.take(300)}")
                }
                return body
            }
        } catch (e: IOException) {
            throw ApiException(e.message ?: "Could not reach the sync server.")
        }
    }

    companion object {
        private val JSON = "application/json; charset=utf-8".toMediaType()
    }
}

data class ServerSimulation(
    val id: String,
    val title: String,
    val updatedAt: String,
)
