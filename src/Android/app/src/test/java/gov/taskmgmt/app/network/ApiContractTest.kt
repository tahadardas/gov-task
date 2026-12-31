package gov.taskmgmt.app.network

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class ApiContractTest {
    @Test fun dashboardDecodesAllAuthorizedGlobalCountsWithoutDefaults() {
        val dashboard = Json.decodeFromString<DashboardCounts>("""{"active":500,"dueToday":21,"overdue":13,"awaitingReceipt":8,"awaitingReview":34,"urgentObstacles":3}""")
        assertEquals(DashboardCounts(500, 21, 13, 8, 34, 3), dashboard)
        // Counts are unrelated to loaded task-page size and support SQL COUNT's 64-bit range.
        val large = Json.decodeFromString<DashboardCounts>("""{"active":3000000000,"dueToday":0,"overdue":0,"awaitingReceipt":0,"awaitingReview":0,"urgentObstacles":0}""")
        assertEquals(3_000_000_000L, large.active)
        assertEquals(0L, large.dueToday)
        assertThrows(Exception::class.java) { Json.decodeFromString<DashboardCounts>("""{"active":1}""") }
        assertThrows(Exception::class.java) { Json.decodeFromString<DashboardCounts>("""{"active":-1,"dueToday":0,"overdue":0,"awaitingReceipt":0,"awaitingReview":0,"urgentObstacles":0}""") }
    }

    @Test fun acceptsOnlyHttpsOriginsAndApiBase() {
        assertEquals("https://tasks.example/api/v1", normalizeServer(" https://tasks.example/ "))
        assertEquals("https://tasks.example:8443/api/v1", normalizeServer("https://tasks.example:8443/api/v1/"))
        listOf("http://tasks.example", "https://name:secret@tasks.example", "https://tasks.example?token=secret",
            "https://tasks.example#fragment", "https://tasks.example/other", "file:///tasks", "https://").forEach {
            assertThrows(Exception::class.java) { normalizeServer(it) }
        }
    }

    @Test fun decodesRealPagedNumericTaskContract() {
        val page = Json.decodeFromString<TaskPage>("""{"items":[{"id":"f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16","publicReference":"REF","phase":1,"priority":3,"dueAt":"2026-12-31T13:00:00Z","revision":42}],"nextCursor":{"dueAt":"2026-12-31T13:00:00Z","id":"f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16"}}""")
        assertEquals(1, page.items.single().phase)
        assertEquals(3, page.items.single().priority)
        assertEquals(42L, page.items.single().revision)
        assertEquals(page.items.single().id, page.nextCursor!!.id)
        assertEquals(page.items.single().dueAt, page.nextCursor!!.dueAt)
        assertEquals("{\"expectedRevision\":42}", Json.encodeToString(AcknowledgeRequest(42)))
        assertTrue(Json.decodeFromString<TaskPage>("""{"items":[],"nextCursor":null}""").items.isEmpty())
    }

    @Test fun loginAlwaysIncludesAndroidAndDeviceProof() {
        val encoded = Json { encodeDefaults = true }.encodeToString(LoginRequest("user", "password", "device", "123456", "challenge", "DER"))
        assertTrue(encoded.contains("\"client\":\"android\""))
        assertTrue(encoded.contains("\"challengeId\":\"challenge\""))
        assertTrue(encoded.contains("\"deviceSignature\":\"DER\""))
    }
}
