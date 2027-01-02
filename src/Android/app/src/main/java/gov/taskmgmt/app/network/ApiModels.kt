package gov.taskmgmt.app.network

import kotlinx.serialization.Serializable

@Serializable
data class LoginRequest(val userName: String, val password: String, val deviceId: String, val totp: String,
    val challengeId: String, val deviceSignature: String, val client: String = "android", val backupCode: String? = null)

@Serializable
data class DeviceChallenge(val id: String, val challenge: String)

@Serializable
data class LoginResponse(val accessToken: String, val expiresAt: String, val refreshToken: String, val refreshExpiresAt: String)

@Serializable
data class RefreshRequest(val refreshToken: String, val deviceId: String, val challengeId: String, val deviceSignature: String, val client: String = "android")

@Serializable
data class Identity(val userId: String, val deviceId: String, val sessionId: String, val role: String, val permissions: List<String> = emptyList(), val displayName: String = "") {
    fun can(permission: String) = permission in permissions
}

@Serializable
data class RuntimeMetadata(val status: String)

/** Global counts within the authenticated actor's server-side authorization scope. */
@Serializable
data class DashboardCounts(val active: Long, val dueToday: Long, val overdue: Long,
    val awaitingReceipt: Long, val awaitingReview: Long, val urgentObstacles: Long) {
    init {
        require(listOf(active, dueToday, overdue, awaitingReceipt, awaitingReview, urgentObstacles).all { it >= 0 }) {
            "Invalid dashboard counts from server."
        }
    }
}

@Serializable
data class TaskItem(val id: String, val publicReference: String, val phase: Int, val priority: Int, val dueAt: String, val revision: Long, val ownerId: String? = null,
    val leadId: String? = null, val members: List<String> = emptyList(), val memberCount: Int = 0, val updatedAt: String? = null)

@Serializable
data class TaskCursor(val dueAt: String, val id: String)

@Serializable
data class TaskPage(val items: List<TaskItem>, val nextCursor: TaskCursor? = null)

@Serializable
data class AcknowledgeRequest(val expectedRevision: Long)
