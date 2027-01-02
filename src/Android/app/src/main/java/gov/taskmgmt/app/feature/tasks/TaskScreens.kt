package gov.taskmgmt.app.feature.tasks

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.feature.dashboard.TaskRow
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.ui.CreateTask
import gov.taskmgmt.app.ui.StateMessages
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel

private val filters = listOf("all" to "الكل", "active" to "قيد التنفيذ", "today" to "اليوم", "overdue" to "متأخرة", "receipt" to "بانتظار الاستلام", "review" to "للمراجعة", "closed" to "مغلقة")

fun matches(task: TaskItem, filter: String): Boolean = when (filter) {
    "active" -> task.phase == 2; "today" -> task.phase < 4 && GovTime.day(task.dueAt) == GovTime.today(); "overdue" -> GovTime.overdue(task.dueAt, task.phase)
    "receipt" -> task.phase == 1; "review" -> task.phase == 3; "closed" -> task.phase >= 4; else -> true
}

@Composable
fun TasksScreen(state: AppState, model: TaskViewModel, filter: String, onFilter: (String) -> Unit) {
    val c = LocalGov.current
    var query by rememberSaveable { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    val normalized = query.trim()
    val shown = state.tasks.filter { matches(it, filter) && (normalized.isEmpty() || it.publicReference.contains(normalized, true) || (state.titles[it.id]?.contains(normalized) == true)) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        item { Row(verticalAlignment = Alignment.CenterVertically) { Text("المهمات", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            if (state.identity?.can("task.create") == true && state.identity.can("crypto.manage")) FilledTonalButton(onClick = { creating = !creating }) { Icon(Icons.Outlined.Add, null); Text("جديدة") } } }
        if (creating) item { GovCard { CreateTask(state, model) } }
        item { StateMessages(state.error, state.notice) }
        item {
            OutlinedTextField(query, { query = it }, placeholder = { Text("ابحث بالمرجع أو العنوان المفكوك") }, leadingIcon = { Icon(Icons.Outlined.Search, null) }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(Radius.pill))
        }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) { filters.forEach { (key, label) -> FilterChip(selected = filter == key, onClick = { onFilter(key) }, label = { Text(label) }) } } }
        item { Text("البحث والتصفية ضمن الصفحات المحملة (${state.tasks.size} مهمة). العناوين مشفرة وتُطابق محلياً فقط.", style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
        if (state.busy && state.tasks.isEmpty()) items(3) { SkeletonBlock(96) }
        else if (shown.isEmpty()) item { EmptyState("لا توجد مهمات ضمن هذا العرض", if (state.nextCursor != null) "حمّل المزيد للبحث في بقية المهمات." else null, Icons.Outlined.TaskAlt) }
        items(shown, key = TaskItem::id) { task -> TaskRow(task, state) { model.select(task) } }
        if (state.nextCursor != null) item { OutlinedButton(onClick = model::more, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("تحميل المزيد") } }
    }
}

private enum class Section(val label: String) { Overview("نظرة عامة"), Finance("الفواتير والمصاريف"), Obstacles("المعوقات"), People("المشاركون"), Security("الأمان والتشفير") }

@Composable
fun TaskDetailScreen(task: TaskItem, state: AppState, model: TaskViewModel, chooseDocument: () -> Unit) {
    val c = LocalGov.current; val identity = state.identity
    var section by rememberSaveable(task.id) { mutableStateOf(Section.Overview) }
    var decision by remember(task.id) { mutableStateOf<Pair<Int, String>?>(null) }
    LaunchedEffect(task.id, section) {
        val channel = when (section) { Section.Finance -> "FINANCE"; else -> "WORK" }
        if (state.channel != channel || state.messages.isEmpty()) model.channel(channel)
    }
    val owner = task.ownerId == identity?.userId
    val details = state.messages.lastOrNull { it.type == "task.details" }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        item { TextButton(onClick = { model.select(null) }) { Icon(Icons.Outlined.ArrowForward, null); Spacer(Modifier.width(6.dp)); Text("رجوع إلى القائمة") } }
        item {
            GovCard {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm), verticalAlignment = Alignment.CenterVertically) { PhaseChip(task.phase); PriorityChip(task.priority); Spacer(Modifier.weight(1f)); Text(task.publicReference, style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
                Text(state.titles[task.id] ?: details?.text?.substringBefore('\n') ?: "العنوان غير متاح على هذا الجهاز", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Fact(Icons.Outlined.Person, "المسؤول", task.leadId?.let { state.names[it] } ?: "—")
                Fact(Icons.Outlined.Schedule, "الاستحقاق", GovTime.dateTime(task.dueAt) + if (GovTime.overdue(task.dueAt, task.phase)) " — متأخرة" else "")
                Fact(Icons.Outlined.Groups, "المشاركون", if (task.memberCount > 0) "${task.memberCount}" else "لم تُسند")
                val canTransition = identity?.role == "employee" || identity?.can("task.transition") == true
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                    if (task.phase == 1) Button(onClick = { model.acknowledge(task) }, enabled = !state.busy) { Icon(Icons.Outlined.HowToReg, null); Spacer(Modifier.width(6.dp)); Text("تأكيد الاستلام") }
                    if (task.phase == 2 && canTransition && !owner) Button(onClick = { decision = 3 to "إرسال للمراجعة" }, enabled = !state.busy) { Text("إرسال للمراجعة") }
                    if (task.phase == 3 && owner && canTransition) { Button(onClick = { decision = 4 to "اعتماد وإغلاق" }, enabled = !state.busy) { Text("اعتماد وإغلاق") }; OutlinedButton(onClick = { decision = 2 to "إعادة للتعديل" }, enabled = !state.busy) { Text("إعادة للتعديل") } }
                }
                if (task.phase == 1) Text("فتح المهمة لا يعني استلامها؛ التأكيد شخصي ويُسجل باسمك.", style = MaterialTheme.typography.labelSmall, color = c.textMuted)
            }
        }
        item { StateMessages(state.error, state.notice) }
        item {
            GovCard {
                SectionLink(Icons.Outlined.ChatBubbleOutline, "المحادثة", "رسائل مشفرة مع المشاركين") { model.tab(gov.taskmgmt.app.navigation.AppTab.Messages); model.openChat(task.id) }
                Section.entries.filter { it != Section.Overview }.forEach { item -> SectionLink(when (item) { Section.Finance -> Icons.Outlined.AccountBalanceWallet; Section.Obstacles -> Icons.Outlined.ReportProblem; Section.People -> Icons.Outlined.Groups; else -> Icons.Outlined.Security }, item.label, null, selected = section == item) { section = if (section == item) Section.Overview else item } }
            }
        }
        item {
            when (section) {
                Section.Overview -> GovCard { Text("الوصف", fontWeight = FontWeight.Bold); Text(details?.text?.substringAfter('\n', "")?.ifBlank { null } ?: if (details == null) "لا تتوفر تفاصيل مفكوكة على هذا الجهاز بعد؛ تتطلب عضوية تشفير في قناة العمل." else "لا يوجد وصف.", color = c.textMuted) }
                Section.Finance -> GovCard { gov.taskmgmt.app.ui.FinancePanel(state, model, chooseDocument) }
                Section.Obstacles -> GovCard { gov.taskmgmt.app.ui.ObstaclePanel(state, model) }
                Section.People -> GovCard { if (owner && identity?.can("task.assign") == true && identity.can("crypto.manage")) gov.taskmgmt.app.ui.AssignPanel(state, model) else Text("يدير المالك المشاركين وعضويات التشفير من هذا القسم.", color = c.textMuted) }
                Section.Security -> GovCard { ChannelSecurity(state, model, task) }
            }
        }
    }
    decision?.let { (phase, label) ->
        var reason by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { decision = null }, title = { Text(label) },
            text = { Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) { Text("السبب أو الملاحظة تُشفر على هذا الجهاز.", color = c.textMuted); OutlinedTextField(reason, { reason = it }, label = { Text(if (phase == 2) "السبب (مطلوب)" else "ملاحظة (اختياري)") }, modifier = Modifier.fillMaxWidth()) } },
            confirmButton = { TextButton(onClick = { model.transition(task, phase, reason); decision = null }, enabled = phase != 2 || reason.isNotBlank()) { Text(label) } },
            dismissButton = { TextButton(onClick = { decision = null }) { Text("تراجع") } })
    }
}

@Composable
private fun Fact(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, value: String) {
    val c = LocalGov.current
    Row(verticalAlignment = Alignment.CenterVertically) { Icon(icon, null, tint = c.textMuted, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(Spacing.sm)); Text("$label: ", color = c.textMuted, style = MaterialTheme.typography.bodyMedium); Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold) }
}

@Composable
private fun SectionLink(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, subtitle: String?, selected: Boolean = false, onClick: () -> Unit) {
    val c = LocalGov.current
    Surface(onClick = onClick, color = if (selected) c.successSoft else c.surface, shape = RoundedCornerShape(Radius.md)) {
        Row(Modifier.fillMaxWidth().padding(Spacing.md), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = c.primary); Spacer(Modifier.width(Spacing.md))
            Column(Modifier.weight(1f)) { Text(title, fontWeight = FontWeight.SemiBold); if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
            Icon(if (selected) Icons.Outlined.ExpandLess else Icons.Outlined.ChevronLeft, null, tint = c.textMuted)
        }
    }
}

@Composable
private fun ChannelSecurity(state: AppState, model: TaskViewModel, task: TaskItem) {
    val c = LocalGov.current
    var quarantineConfirm by remember(task.id) { mutableStateOf(false) }; var historyConfirm by remember(task.id) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Text("قناة ${if (state.channel == "FINANCE") "المالية" else "العمل"} — تعتمد على عضوية هذه القناة فقط. لا تتوفر قناة RESTRICTED على الهاتف الشخصي.", color = c.textMuted, style = MaterialTheme.typography.bodySmall)
        OutlinedButton(onClick = model::loadChannel, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("مزامنة المحتوى وإعادة إرسال الصادر") }
        OutlinedButton(onClick = model::rejoinWelcome, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("الانضمام إلى دعوة عضوية أحدث") }
        if (task.ownerId == state.identity?.userId && state.identity?.role in setOf("principal", "manager") && state.identity?.can("crypto.manage") == true)
            OutlinedButton(onClick = model::renewCredential, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("نشر الشهادة المجددة في هذه القناة") }
        state.pendingPacket?.let { sequence ->
            Banner("رُفضت الحزمة $sequence لفشل التحقق ولم تُطبق. يمكن حجرها محلياً دون حذفها.", "danger")
            OutlinedButton(onClick = { quarantineConfirm = true }, enabled = !state.busy) { Text("حجر الحزمة محلياً") }
        }
        TextButton(onClick = { historyConfirm = true }, enabled = !state.busy) { Text("حذف السجل المقروء من هذا الجهاز فقط", color = c.danger) }
    }
    if (quarantineConfirm) AlertDialog(onDismissRequest = { quarantineConfirm = false }, title = { Text("حجر الحزمة") }, text = { Text("تبقى الحزمة المشفرة محفوظة ولا تُطبق حالتها. يتقدم المؤشر المحلي فقط.") },
        confirmButton = { TextButton(onClick = { state.pendingPacket?.let(model::quarantinePacket); quarantineConfirm = false }) { Text("تأكيد") } }, dismissButton = { TextButton(onClick = { quarantineConfirm = false }) { Text("تراجع") } })
    if (historyConfirm) AlertDialog(onDismissRequest = { historyConfirm = false }, title = { Text("حذف النسخة المحلية") }, text = { Text("تبقى حالة المجموعة والصادر غير المؤكد محفوظين، وقد لا يمكن فك المحتوى القديم بعد الحذف. لا يُحذف شيء من الخادم.") },
        confirmButton = { TextButton(onClick = { model.clearReadHistory(); historyConfirm = false }) { Text("حذف") } }, dismissButton = { TextButton(onClick = { historyConfirm = false }) { Text("تراجع") } })
}
