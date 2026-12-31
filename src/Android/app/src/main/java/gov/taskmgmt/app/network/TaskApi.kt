package gov.taskmgmt.app.network

import java.net.URI
import java.net.URLEncoder
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class ApiException(val status: Int, val code: String? = null) : Exception(when (status) {
    401 -> "Session expired or credentials rejected. Sign in again."
    403 -> "You do not have permission for this action."
    409 -> "Task changed on the server. Refresh before acknowledging again."
    429 -> "Too many requests. Try again later."
    else -> "Server request failed (HTTP $status)."
})

fun normalizeServer(value: String): String {
    val uri = URI(value.trim())
    require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) {
        "Enter an HTTPS server address without credentials, query, or fragment."
    }
    require(uri.path.isNullOrEmpty() || uri.path == "/" || uri.path.trimEnd('/') == "/api/v1") {
        "Use the server origin or its /api/v1 address."
    }
    return value.trim().trimEnd('/').removeSuffix("/api/v1") + "/api/v1"
}

/** Uses platform TLS and system trust; never follows redirects carrying credentials. */
class TaskApi(server: String, private val tokenProvider: (suspend () -> String)? = null) {
    private val base = normalizeServer(server)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private suspend fun request(path: String, token: String? = null, body: String? = null, apiRelative: Boolean = true, method: String? = null): String = withContext(Dispatchers.IO) {
        val bearer = if (token != null) tokenProvider?.invoke() ?: token else null
        val connection = URI((if (apiRelative) base else base.removeSuffix("/api/v1")) + path).toURL().openConnection() as HttpsURLConnection
        try {
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.instanceFollowRedirects = false
            connection.requestMethod = method ?: if (body == null) "GET" else "POST"
            connection.setRequestProperty("Accept", "application/json")
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            if (status !in 200..299) {
                val code = runCatching { connection.errorStream?.bufferedReader()?.use { reader ->
                    val chars = CharArray(4096); val count = reader.read(chars)
                    if (count <= 0) null else json.parseToJsonElement(String(chars, 0, count)).let {
                        (it as? kotlinx.serialization.json.JsonObject)?.get("code")?.let { value -> (value as? kotlinx.serialization.json.JsonPrimitive)?.content }
                    }
                } }.getOrNull()?.takeIf { it.matches(Regex("[a-z_]{1,80}")) }
                throw ApiException(status, code)
            }
            connection.inputStream.use { input -> java.io.ByteArrayOutputStream().use { output ->
                val buffer = ByteArray(65536)
                while (true) { val n = input.read(buffer); if (n < 0) break
                    require(output.size() + n <= 8 * 1024 * 1024) { "API response exceeds the safe client memory budget." }; output.write(buffer, 0, n)
                }
                output.toString("UTF-8")
            } }
        } finally {
            connection.disconnect()
        }
    }

    suspend fun metadata(): RuntimeMetadata = json.decodeFromString(request("/health/live", apiRelative = false))
    suspend fun challenge(deviceId: String): DeviceChallenge = json.decodeFromString(request("/auth/challenge?deviceId=" + URLEncoder.encode(deviceId, "UTF-8")))
    suspend fun login(input: LoginRequest): LoginResponse = json.decodeFromString(request("/auth/login", body = json.encodeToString(input)))
    suspend fun refresh(input: RefreshRequest): LoginResponse = json.decodeFromString(request("/auth/refresh", body = json.encodeToString(input)))
    suspend fun me(token: String): Identity = json.decodeFromString(request("/auth/me", token))
    suspend fun dashboard(token: String): DashboardCounts = json.decodeFromString(request("/dashboard", token))
    suspend fun getObject(path: String, token: String): kotlinx.serialization.json.JsonObject =
        json.decodeFromString(request(path, token))
    suspend fun postObject(path: String, token: String, body: kotlinx.serialization.json.JsonObject): kotlinx.serialization.json.JsonObject {
        val result = request(path, token, body.toString())
        return if (result.isBlank()) kotlinx.serialization.json.JsonObject(emptyMap()) else json.decodeFromString(result)
    }
    suspend fun putObject(path: String, token: String, body: kotlinx.serialization.json.JsonObject) {
        request(path, token, body.toString(), method = "PUT")
    }
    suspend fun publicPost(path: String, body: kotlinx.serialization.json.JsonObject): kotlinx.serialization.json.JsonObject {
        val result = request(path, body = body.toString())
        return if (result.isBlank()) kotlinx.serialization.json.JsonObject(emptyMap()) else json.decodeFromString(result)
    }
    suspend fun uploadFile(path: String, token: String, file: java.io.File): kotlinx.serialization.json.JsonObject = withContext(Dispatchers.IO) {
        val bearer = tokenProvider?.invoke() ?: token
        require(file.length() in 35..gov.taskmgmt.app.core.crypto.Tma2.MAX_ENVELOPE.toLong())
        val connection = URI(base + path).toURL().openConnection() as HttpsURLConnection
        try {
            connection.connectTimeout = 15_000; connection.readTimeout = 60_000; connection.instanceFollowRedirects = false
            connection.requestMethod = "POST"; connection.doOutput = true
            connection.setRequestProperty("Authorization", "Bearer $bearer"); connection.setRequestProperty("Content-Type", "application/octet-stream")
            connection.setFixedLengthStreamingMode(file.length())
            connection.outputStream.use { output -> file.inputStream().use { it.copyTo(output, 65536) } }
            if (connection.responseCode !in 200..299) throw ApiException(connection.responseCode)
            json.decodeFromString(connection.inputStream.bufferedReader().use { it.readText() })
        } finally { connection.disconnect() }
    }
    suspend fun downloadFile(path: String, token: String): ByteArray = withContext(Dispatchers.IO) {
        val bearer = tokenProvider?.invoke() ?: token
        val connection = URI(base + path).toURL().openConnection() as HttpsURLConnection
        try {
            connection.connectTimeout = 15_000; connection.readTimeout = 60_000; connection.instanceFollowRedirects = false
            connection.setRequestProperty("Authorization", "Bearer $bearer")
            if (connection.responseCode !in 200..299) throw ApiException(connection.responseCode)
            require(connection.contentLengthLong <= gov.taskmgmt.app.core.crypto.Tma2.MAX_ENVELOPE)
            connection.inputStream.use { input -> java.io.ByteArrayOutputStream().use { output ->
                val buffer = ByteArray(65536)
                while (true) { val count = input.read(buffer); if (count < 0) break
                    require(output.size() + count <= gov.taskmgmt.app.core.crypto.Tma2.MAX_ENVELOPE); output.write(buffer, 0, count)
                }
                output.toByteArray()
            } }
        } finally { connection.disconnect() }
    }
    suspend fun logout(token: String) { request("/auth/logout", token, "{}") }
    suspend fun tasks(token: String, cursor: TaskCursor? = null): TaskPage = json.decodeFromString(request("/tasks" + (cursor?.let {
        "?afterDueAt=" + URLEncoder.encode(it.dueAt, "UTF-8") + "&afterId=" + URLEncoder.encode(it.id, "UTF-8")
    } ?: ""), token))
    suspend fun acknowledge(token: String, task: TaskItem) {
        val id = java.util.UUID.fromString(task.id)
        request("/tasks/$id/acknowledge", token, json.encodeToString(AcknowledgeRequest(task.revision)))
    }
}
