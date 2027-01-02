package gov.taskmgmt.app.data

import java.math.BigDecimal

object FinanceRules {
    fun amount(value: String, allowZero: Boolean = false): String {
        require(value.matches(Regex("[0-9]{1,100}(\\.[0-9]{1,2})?"))) { "Use an exact decimal amount, at most two decimal places." }
        val amount = BigDecimal(value)
        require(if (allowZero) amount >= BigDecimal.ZERO else amount > BigDecimal.ZERO)
        return amount.toPlainString()
    }
    fun currency(value: String): String = value.uppercase().also { require(it in setOf("USD", "EUR", "SYP")) { "Use a currency supported by both clients (USD/EUR/SYP)." } }
    fun totals(rows: List<ExpenseView>, states: Set<String>): Map<String, BigDecimal> = rows.filter { it.amount != null && it.currency != null && it.state in states }
        .groupBy { it.currency!! }.mapValues { (_, items) -> items.fold(BigDecimal.ZERO) { total, item -> total + BigDecimal(item.amount!!) } }
    fun decision(row: ExpenseView, actor: String, state: String) {
        require(state in setOf("submitted", "approved", "rejected", "paid", "cancelled"))
        if (state in setOf("approved", "rejected", "paid") || (state == "cancelled" && row.state in setOf("approved", "paid")))
            require(row.submittedBy != actor) { "Self-approval/payment is prohibited." }
    }
}
data class ExpenseView(val id: String, val state: String, val revision: Long, val submittedBy: String,
    val amount: String? = null, val currency: String? = null, val description: String? = null, val canApprove: Boolean = false)
