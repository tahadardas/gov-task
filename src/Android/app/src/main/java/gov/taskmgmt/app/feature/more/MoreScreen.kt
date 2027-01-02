package gov.taskmgmt.app.feature.more

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.feature.chat.ChatReadStore
import gov.taskmgmt.app.ui.ReportPanel
import gov.taskmgmt.app.ui.SecurityPanel
import gov.taskmgmt.app.ui.StaffPanel
import gov.taskmgmt.app.ui.StateMessages
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel

private val roleLabels = mapOf("principal" to "صاحب الصلاحية", "manager" to "مدير", "employee" to "موظف", "technical" to "مشرف تقني")
private enum class Page(val label: String) { Home(""), Encryption("هوية التشفير"), Security("أمان الحساب"), Staff("الموظفون والأجهزة"), Reports("التقارير"), Audit("سجل التدقيق") }

@Composable
fun MoreScreen(state: AppState, model: TaskViewModel, themeMode: ThemeMode, setTheme: (ThemeMode) -> Unit) {
    val c = LocalGov.current; val context = LocalContext.current; val identity = state.identity
    var page by rememberSaveable { mutableStateOf(Page.Home) }
    var readReceipts by remember { mutableStateOf(ChatReadStore.readReceipts(context)) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
        if (page != Page.Home) TextButton(onClick = { page = Page.Home }) { Icon(Icons.Outlined.ArrowForward, null); Spacer(Modifier.width(6.dp)); Text("رجوع") }
        StateMessages(state.error, state.notice)
        when (page) {
            Page.Home -> {
                GovCard { Row(verticalAlignment = Alignment.CenterVertically) { Avatar(identity?.displayName?.ifBlank { null } ?: "مستخدم", 48); Spacer(Modifier.width(Spacing.md))
                    Column { Text(identity?.displayName?.ifBlank { null } ?: "مستخدم", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium); Text(roleLabels[identity?.role] ?: "", color = c.textMuted) } } }
                GovCard {
                    Text("المظهر", fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) { ThemeMode.entries.forEach { mode -> FilterChip(themeMode == mode, { setTheme(mode) }, { Text(mode.label) }) } }
                    Text("ألوان الهوية الحكومية ثابتة ولا تتأثر بخلفية الهاتف.", style = MaterialTheme.typography.labelSmall, color = c.textMuted)
                    HorizontalDivider(color = c.border)
                    Row(verticalAlignment = Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Text("إشعارات القراءة"); Text("عند الإيقاف لا يعلم الآخرون أنك قرأت رسائلهم.", style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
                        Switch(readReceipts, { readReceipts = it; ChatReadStore.setReadReceipts(context, it) }) }
                }
                GovCard {
                    Nav(Icons.Outlined.Shield, Page.Encryption.label, state.enrollment?.status) { page = Page.Encryption; model.enrollment() }
                    Nav(Icons.Outlined.Password, Page.Security.label, "كلمة المرور، MFA، الرموز الاحتياطية") { page = Page.Security }
                    if (identity?.can("users.manage") == true || identity?.can("devices.manage") == true) Nav(Icons.Outlined.Groups, Page.Staff.label, null) { page = Page.Staff }
                    if (identity?.can("reports.read") == true) Nav(Icons.Outlined.Assessment, Page.Reports.label, null) { page = Page.Reports }
                    if (identity?.can("audit.read") == true) Nav(Icons.Outlined.ReceiptLong, Page.Audit.label, null) { page = Page.Audit; model.audit() }
                }
                Text(state.server, style = MaterialTheme.typography.labelSmall, color = c.textMuted)
                OutlinedButton(onClick = model::logout, enabled = !state.busy, modifier = Modifier.fillMaxWidth(), colors = ButtonDefaults.outlinedButtonColors(contentColor = c.danger)) { Icon(Icons.Outlined.Logout, null); Spacer(Modifier.width(Spacing.sm)); Text("تسجيل الخروج") }
            }
            Page.Encryption -> GovCard { Encryption(state, model) }
            Page.Security -> GovCard { SecurityPanel(state, model) }
            Page.Staff -> GovCard { StaffPanel(state, model) }
            Page.Reports -> GovCard { ReportPanel(state, model) }
            Page.Audit -> GovCard {
                Text("سجل التدقيق", fontWeight = FontWeight.Bold)
                state.audit?.let { audit ->
                    Banner(if (gov.taskmgmt.app.data.AuditVerification.segment(audit.items)) "استمرارية هذا المقطع صحيحة؛ لا توجد مرساة خارجية موثوقة." else "المقطع غير متحقق أو قديم.", "info")
                    audit.items.forEach { row -> Text("${GovTime.dateTime(row.createdAt)} · ${row.action}", style = MaterialTheme.typography.bodySmall) }
                } ?: SkeletonBlock()
            }
        }
    }
}

@Composable
private fun Nav(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, subtitle: String?, onClick: () -> Unit) {
    val c = LocalGov.current
    Surface(onClick = onClick, color = c.surface) { Row(Modifier.fillMaxWidth().padding(vertical = Spacing.md), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = c.primary); Spacer(Modifier.width(Spacing.md)); Column(Modifier.weight(1f)) { Text(title, fontWeight = FontWeight.SemiBold); subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.textMuted) } }
        Icon(Icons.Outlined.ChevronLeft, null, tint = c.textMuted) } }
}

@Composable
private fun Encryption(state: AppState, model: TaskViewModel) {
    val c = LocalGov.current
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Text("هوية التشفير لهذا الهاتف", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
        Text("لا تُرسل أسرار التشفير إلى الخادم. يعتمد المسؤول هذا الهاتف من جهاز الجذر بعد مقارنة رمز التحقق معك مباشرة.", color = c.textMuted, style = MaterialTheme.typography.bodySmall)
        Button(onClick = model::enrollment, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("طلب الاعتماد / تحديث الحالة") }
        if (state.identity?.role in setOf("employee", "technical")) OutlinedButton(onClick = model::prepareEmployeeRenewal, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("إعداد شهادة وحزم جديدة بنفس الهوية") }
        state.enrollment?.let { enrollment ->
            Banner(enrollment.status, if (enrollment.ready) "success" else "warning")
            enrollment.verificationCode?.let { code ->
                Text("رمز التحقق — قارنه مع المسؤول مباشرة:", color = c.textMuted)
                Text(code, style = MaterialTheme.typography.headlineMedium.copy(textDirection = TextDirection.Ltr), fontWeight = FontWeight.Bold)
            }
            enrollment.pendingTasks.forEach { id -> OutlinedButton(onClick = { model.resumeTask(id) }, enabled = !state.busy) { Text("إكمال إنشاء مهمة محفوظة") } }
            if (enrollment.fingerprint.isNotEmpty() && !enrollment.ready) {
                SelectionContainer { Text("بصمة الجذر: ${enrollment.fingerprint.chunked(4).joinToString(" ")}", style = MaterialTheme.typography.bodySmall.copy(textDirection = TextDirection.Ltr)) }
                var confirmation by remember { mutableStateOf("") }
                OutlinedTextField(confirmation, { confirmation = it.filter { ch -> !ch.isWhitespace() } }, label = { Text("أدخل البصمة المؤكدة من المسؤول") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
                Button(onClick = { model.pinAuthority(confirmation); confirmation = "" }, enabled = !state.busy && confirmation.length == 64) { Text("تثبيت البصمة والتحقق من الشهادة") }
            }
        }
    }
}
