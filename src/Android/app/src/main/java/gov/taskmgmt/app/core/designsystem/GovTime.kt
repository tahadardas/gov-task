package gov.taskmgmt.app.core.designsystem

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Times are stored in UTC and shown in the organisation zone (Asia/Damascus), with Latin digits like the Web client. */
object GovTime {
    val zone: ZoneId = ZoneId.of("Asia/Damascus")
    private val locale = Locale.forLanguageTag("ar-SY-u-nu-latn")
    private val dateTime = DateTimeFormatter.ofPattern("d MMM yyyy، HH:mm", locale)
    private val date = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", locale)
    private val time = DateTimeFormatter.ofPattern("HH:mm", locale)
    private val month = DateTimeFormatter.ofPattern("MMMM yyyy", locale)
    fun parse(value: String?): Instant? = value?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() ?: runCatching { Instant.parse(it) }.getOrNull() }
    fun dateTime(value: String?) = parse(value)?.atZone(zone)?.format(dateTime) ?: "—"
    fun time(value: String?) = parse(value)?.atZone(zone)?.format(time) ?: ""
    fun longDate(day: LocalDate) = day.format(date)
    fun month(day: LocalDate) = day.format(month)
    fun day(value: String?): LocalDate? = parse(value)?.atZone(zone)?.toLocalDate()
    fun today(): LocalDate = LocalDate.now(zone)
    fun relative(value: String?, now: Instant = Instant.now()): String {
        val at = parse(value) ?: return ""; val seconds = Duration.between(at, now).seconds; val abs = kotlin.math.abs(seconds)
        val future = seconds < 0
        return when {
            abs < 60 -> "الآن"
            abs < 3600 -> if (future) "بعد ${abs / 60} د" else "منذ ${abs / 60} د"
            abs < 86400 -> if (future) "بعد ${abs / 3600} س" else "منذ ${abs / 3600} س"
            abs < 7 * 86400 -> if (future) "بعد ${abs / 86400} يوم" else "منذ ${abs / 86400} يوم"
            else -> dateTime(value)
        }
    }
    fun overdue(dueAt: String, phase: Int) = phase < 4 && (parse(dueAt)?.isBefore(Instant.now()) == true)
    /** Local date + time entered by the user, interpreted in Damascus, as an ISO instant for the API. */
    fun fromLocal(day: LocalDate, hour: Int, minute: Int): String = day.atTime(hour, minute).atZone(zone).toOffsetDateTime().toString()
}
