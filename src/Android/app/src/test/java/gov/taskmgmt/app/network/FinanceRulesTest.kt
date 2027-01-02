package gov.taskmgmt.app.network

import gov.taskmgmt.app.data.ExpenseView
import gov.taskmgmt.app.data.FinanceRules
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.math.BigDecimal

class FinanceRulesTest {
    @Test fun exactDecimalsNeverSumForeignCurrencies() {
        val rows = listOf(ExpenseView("1", "submitted", 1, "user", "0.10", "USD"), ExpenseView("2", "submitted", 1, "user", "0.20", "USD"),
            ExpenseView("3", "submitted", 1, "user", "99.50", "EUR"), ExpenseView("4", "cancelled", 1, "user", "100.00", "USD"))
        assertEquals(mapOf("USD" to BigDecimal("0.30"), "EUR" to BigDecimal("99.50")), FinanceRules.totals(rows, setOf("submitted")))
        assertEquals(emptyMap<String, BigDecimal>(), FinanceRules.totals(rows, setOf("approved")))
        listOf("1e3", "NaN", "-1", "0", "1.001", "1,20").forEach { value -> assertThrows(IllegalArgumentException::class.java) { FinanceRules.amount(value) } }
    }
    @Test fun selfApprovalPaymentAndFinancialCancellationRejected() {
        val row = ExpenseView("id", "approved", 1, "me", "1.00", "USD")
        listOf("approved", "paid", "rejected", "cancelled").forEach { assertThrows(IllegalArgumentException::class.java) { FinanceRules.decision(row, "me", it) } }
        FinanceRules.decision(row, "other", "paid")
    }
    @Test fun permissionsAreExplicitAndRefreshTokensRequired() {
        val actor = Json.decodeFromString<Identity>("""{"userId":"u","deviceId":"d","sessionId":"s","role":"manager","permissions":[]}""")
        assertFalse(actor.can("task.create"))
        assertTrue(actor.copy(permissions = listOf("task.create")).can("task.create"))
        assertThrows(Exception::class.java) { Json.decodeFromString<LoginResponse>("""{"accessToken":"a","expiresAt":"2027-01-01T00:00:00Z"}""") }
        val response = Json.decodeFromString<LoginResponse>("""{"accessToken":"a","expiresAt":"2027-01-01T00:00:00Z","refreshToken":"r","refreshExpiresAt":"2027-01-01T08:00:00Z"}""")
        assertEquals("r", response.refreshToken)
    }
}
