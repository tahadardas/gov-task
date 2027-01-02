package gov.taskmgmt.app.feature.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.feature.dashboard.TaskRow
import gov.taskmgmt.app.feature.dashboard.reminderLabels
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

@Composable
fun CalendarScreen(state: AppState, model: TaskViewModel) {
    val c = LocalGov.current
    var month by rememberSaveable { mutableStateOf(GovTime.today().withDayOfMonth(1).toString()) }
    var selected by rememberSaveable { mutableStateOf(GovTime.today().toString()) }
    val first = LocalDate.parse(month); val day = LocalDate.parse(selected)
    // Weeks start on Monday to match the server's weekly report boundaries.
    val start = first.minusDays(((first.dayOfWeek.value - DayOfWeek.MONDAY.value + 7) % 7).toLong())
    val byDay = state.tasks.groupBy { GovTime.day(it.dueAt) }
    val remindersByDay = state.upcomingReminders.groupBy { GovTime.day(it.nextAt) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { month = first.minusMonths(1).toString() }) { Icon(Icons.Outlined.ChevronRight, contentDescription = "الشهر السابق") }
                Text(GovTime.month(first), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = { month = GovTime.today().withDayOfMonth(1).toString(); selected = GovTime.today().toString() }) { Text("اليوم") }
                IconButton(onClick = { month = first.plusMonths(1).toString() }) { Icon(Icons.Outlined.ChevronLeft, contentDescription = "الشهر التالي") }
            }
        }
        item {
            GovCard {
                Row { (0..6).forEach { i -> Text(start.plusDays(i.toLong()).dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.forLanguageTag("ar")), modifier = Modifier.weight(1f), style = MaterialTheme.typography.labelSmall, color = c.textMuted, textAlign = androidx.compose.ui.text.style.TextAlign.Center) } }
                (0 until 6).forEach { week -> Row { (0..6).forEach { i ->
                    val date = start.plusDays((week * 7 + i).toLong()); val tasks = byDay[date].orEmpty(); val isSelected = date == day; val today = date == GovTime.today()
                    Column(Modifier.weight(1f).aspectRatio(1f).clip(CircleShape).background(if (isSelected) c.primary else androidx.compose.ui.graphics.Color.Transparent).clickable { selected = date.toString() }
                        .semantics { contentDescription = "${GovTime.longDate(date)}، ${tasks.size} استحقاق" }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Text("${date.dayOfMonth}", color = when { isSelected -> c.onPrimary; date.month != first.month -> c.textMuted.copy(alpha = 0.5f); today -> c.primary; else -> c.text }, fontWeight = if (today || isSelected) FontWeight.Bold else FontWeight.Normal)
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            if (tasks.isNotEmpty()) Box(Modifier.size(5.dp).clip(CircleShape).background(if (tasks.any { it.priority >= 3 }) c.danger else if (isSelected) c.onPrimary else c.primary))
                            if (remindersByDay[date].orEmpty().isNotEmpty()) Box(Modifier.size(5.dp).clip(CircleShape).background(c.warning))
                        }
                    }
                } } }
            }
        }
        item { Text(GovTime.longDate(day), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold) }
        val dayTasks = byDay[day].orEmpty(); val dayReminders = remindersByDay[day].orEmpty()
        if (dayTasks.isEmpty() && dayReminders.isEmpty()) item { EmptyState("لا توجد استحقاقات أو تذكيرات في هذا اليوم", icon = Icons.Outlined.EventAvailable) }
        items(dayReminders, key = { "r-${it.id}" }) { row -> GovCard { Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.NotificationsActive, null, tint = c.warning); Spacer(Modifier.width(Spacing.sm)); Text("${GovTime.time(row.nextAt)} · ${reminderLabels[row.kind] ?: row.kind} · ${state.titles[row.taskId] ?: row.reference}") } } }
        items(dayTasks, key = { "t-${it.id}" }) { task -> TaskRow(task, state) { model.select(task) } }
        item { Text("يعرض التقويم المهمات المحملة (${state.tasks.size}) والتذكيرات القريبة بتوقيت دمشق. حمّل المزيد من صفحة المهمات لعرض بقية المواعيد.", style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
        if (state.nextCursor != null) item { OutlinedButton(onClick = model::more, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("تحميل المزيد من المواعيد") } }
    }
}
