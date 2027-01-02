package gov.taskmgmt.app.feature.dashboard

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.navigation.AppTab
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.ui.CreateTask
import gov.taskmgmt.app.ui.StateMessages
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel

val reminderLabels = mapOf("scheduled" to "موعد محدد", "due" to "قبل الاستحقاق", "unacknowledged" to "عدم تأكيد الاستلام", "obstacle" to "متابعة معوق", "review" to "مراجعة المهمة", "expense" to "اعتماد مصروف", "escalation" to "تصعيد")

@Composable
fun TaskRow(task: TaskItem, state: AppState, onClick: () -> Unit) {
    val c = LocalGov.current
    GovCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) { PhaseChip(task.phase); PriorityChip(task.priority); Spacer(Modifier.weight(1f)); Text(task.publicReference, style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
        Text(state.titles[task.id] ?: "العنوان غير متاح على هذا الجهاز بعد", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis, color = if (state.titles[task.id] == null) c.textMuted else c.text)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Schedule, null, tint = if (GovTime.overdue(task.dueAt, task.phase)) c.danger else c.textMuted, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(Spacing.xs)); Text(GovTime.dateTime(task.dueAt), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            if (GovTime.overdue(task.dueAt, task.phase)) { Spacer(Modifier.width(Spacing.sm)); Text("متأخرة", color = c.danger, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold) }
            Spacer(Modifier.weight(1f)); task.leadId?.let { Text(state.names[it] ?: "", style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
        }
    }
}

@Composable
fun DashboardScreen(state: AppState, model: TaskViewModel, onFilter: (String) -> Unit) {
    val c = LocalGov.current; val identity = state.identity
    val manager = identity?.role in setOf("principal", "manager")
    var creating by remember { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("مرحباً${identity?.displayName?.takeIf { it.isNotBlank() }?.let { "، $it" } ?: ""}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(GovTime.longDate(GovTime.today()), color = c.textMuted, style = MaterialTheme.typography.bodyMedium)
            }
        }
        item { StateMessages(state.error, state.notice) }
        if (manager && identity?.can("task.create") == true) item {
            Button(onClick = { creating = !creating }, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Outlined.Add, null); Spacer(Modifier.width(Spacing.sm)); Text("مهمة جديدة") }
            if (creating) GovCard { CreateTask(state, model) }
        }
        val d = state.dashboard
        if (d == null) item { Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) { SkeletonBlock(110); SkeletonBlock(110) } }
        else if (manager) item {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                    StatCard("قيد التنفيذ", "${d.active}", Icons.Outlined.PlayCircleOutline, c.success, c.successSoft, Modifier.weight(1f)) { onFilter("active") }
                    StatCard("تستحق اليوم", "${d.dueToday}", Icons.Outlined.Today, c.warning, c.warningSoft, Modifier.weight(1f)) { onFilter("today") }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                    StatCard("متأخرة", "${d.overdue}", Icons.Outlined.AlarmOn, c.danger, c.dangerSoft, Modifier.weight(1f)) { onFilter("overdue") }
                    StatCard("بانتظار الاعتماد", "${d.awaitingReview}", Icons.Outlined.HourglassTop, c.info, c.infoSoft, Modifier.weight(1f)) { onFilter("review") }
                }
            }
        } else {
            // Phase "assigned" means this member has not confirmed yet; the server moves it to active on confirmation.
            val pending = state.tasks.filter { it.phase == 1 }
            if (pending.isNotEmpty()) item { SectionHeader("مهمات جديدة بانتظار تأكيد الاستلام") }
            items(pending, key = { "p-${it.id}" }) { task ->
                GovCard {
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) { PriorityChip(task.priority); Text(task.publicReference, style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
                    Text(state.titles[task.id] ?: "مهمة جديدة مسندة إليك", fontWeight = FontWeight.Bold)
                    Text("الاستحقاق: ${GovTime.dateTime(task.dueAt)}", style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                        Button(onClick = { model.acknowledge(task) }, enabled = !state.busy) { Icon(Icons.Outlined.HowToReg, null); Spacer(Modifier.width(6.dp)); Text("تأكيد الاستلام") }
                        OutlinedButton(onClick = { model.select(task) }) { Text("التفاصيل") }
                    }
                    Text("فتح المهمة لا يعني استلامها؛ التأكيد شخصي.", style = MaterialTheme.typography.labelSmall, color = c.textMuted)
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                    StatCard("تستحق اليوم", "${d.dueToday}", Icons.Outlined.Today, c.warning, c.warningSoft, Modifier.weight(1f)) { onFilter("today") }
                    StatCard("متأخرة", "${d.overdue}", Icons.Outlined.AlarmOn, c.danger, c.dangerSoft, Modifier.weight(1f)) { onFilter("overdue") }
                }
            }
        }
        val priority = state.tasks.filter { it.phase < 4 }.sortedWith(compareByDescending<TaskItem> { it.priority }.thenBy { it.dueAt }).take(if (manager) 5 else 6)
        item { SectionHeader(if (manager) "المهمات ذات الأولوية" else "مهماتي القادمة", "الكل") { onFilter("all") } }
        if (priority.isEmpty()) item { EmptyState("لا توجد مهمات مفتوحة", icon = Icons.Outlined.TaskAlt) }
        items(priority, key = { "t-${it.id}" }) { task -> TaskRow(task, state) { model.select(task) } }
        item { SectionHeader("التذكيرات القادمة") }
        if (state.upcomingReminders.isEmpty()) item { EmptyState("لا توجد تذكيرات قريبة", icon = Icons.Outlined.NotificationsNone) }
        items(state.upcomingReminders, key = { "r-${it.id}" }) { row ->
            GovCard(onClick = { state.tasks.find { it.id == row.taskId }?.let(model::select) }) {
                Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.NotificationsActive, null, tint = c.warning); Spacer(Modifier.width(Spacing.sm))
                    Column(Modifier.weight(1f)) { Text(reminderLabels[row.kind] ?: row.kind, fontWeight = FontWeight.Bold); Text(state.titles[row.taskId] ?: row.reference, style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
                    Text(GovTime.dateTime(row.nextAt), style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
            }
        }
        if (manager) item {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.md)) {
                StatCard("معوقات مفتوحة", state.openObstacles?.toString() ?: "—", Icons.Outlined.ReportProblem, c.danger, c.dangerSoft, Modifier.weight(1f))
                StatCard("مصروفات بانتظار الاعتماد", state.pendingExpenses?.toString() ?: "—", Icons.Outlined.AccountBalanceWallet, c.warning, c.warningSoft, Modifier.weight(1f))
            }
        }
        item { OutlinedButton(onClick = model::refresh, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Outlined.Refresh, null); Spacer(Modifier.width(Spacing.sm)); Text("تحديث") } }
        if (!manager) item { TextButton(onClick = { model.tab(AppTab.Messages) }) { Text("المحادثات") } }
    }
}
