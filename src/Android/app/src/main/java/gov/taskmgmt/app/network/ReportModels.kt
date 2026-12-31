package gov.taskmgmt.app.network

import kotlinx.serialization.Serializable

@Serializable
data class ReportMetadata(val period: String, val start: String, val end: String, val opening: Long, val newTasks: Long,
    val closed: Long, val cancelled: Long, val closing: Long, val due: Long, val overdue: Long, val unacknowledged: Long, val openObstacles: Long)

@Serializable
data class AuditItem(val id: Long, val deviceId: String?, val action: String, val entityType: String, val entityId: String?, val createdAt: String,
    val previousHash: String? = null, val eventHash: String? = null, val canonicalPayload: String? = null)

@Serializable
data class AuditPage(val items: List<AuditItem>, val trustedExternalAnchor: String? = null, val verificationLimits: String)
