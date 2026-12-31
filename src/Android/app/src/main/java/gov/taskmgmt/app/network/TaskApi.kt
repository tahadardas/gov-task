package gov.taskmgmt.app.network

import java.net.URI
import java.net.URLEncoder
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class ApiException(val status: Int) : Exception(when (status) {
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
class TaskApi(server: String) {
    private val base = normalizeServer(server)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private suspend fun request(path: String, token: String? = null, body: String? = null, apiRelative: Boolean = true): String = withContext(Dispatchers.IO) {
        val connection = URI((if (apiRelative) base else base.removeSuffix("/api/v1")) + path).toURL().openConnection() as HttpsURLConnection
        try {
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.instanceFollowRedirects = false
            connection.requestMethod = if (body == null) "GET" else "POST"
            connection.setRequestProperty("Accept", "application/json")
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            if (status !in 200..299) throw ApiException(status)
            connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }

    suspend fun metadata(): RuntimeMetadata = json.decodeFromString(request("/health/live", apiRelative = false))
    suspend fun challenge(deviceId: String): DeviceChallenge = json.decodeFromString(request("/auth/challenge?deviceId=" + URLEncoder.encode(deviceId, "UTF-8")))
    suspend fun login(input: LoginRequest): LoginResponse = json.decodeFromString(request("/auth/login", body = json.encodeToString(input)))
    suspend fun me(token: String): Identity = json.decodeFromString(request("/auth/me", token))
    suspend fun dashboard(token: String): DashboardCounts = json.decodeFromString(request("/dashboard", token))
    suspend fun logout(token: String) { request("/auth/logout", token, "{}") }
    suspend fun tasks(token: String, cursor: TaskCursor? = null): TaskPage = json.decodeFromString(request("/tasks" + (cursor?.let {
        "?afterDueAt=" + URLEncoder.encode(it.dueAt, "UTF-8") + "&afterId=" + URLEncoder.encode(it.id, "UTF-8")
    } ?: ""), token))
    suspend fun acknowledge(token: String, task: TaskItem) {
        val id = java.util.UUID.fromString(task.id)
        request("/tasks/$id/acknowledge", token, json.encodeToString(AcknowledgeRequest(task.revision)))
    }
}
