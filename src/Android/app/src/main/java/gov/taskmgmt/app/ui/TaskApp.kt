package gov.taskmgmt.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import gov.taskmgmt.app.navigation.AppTab
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import gov.taskmgmt.app.BuildConfig
import gov.taskmgmt.app.R
import androidx.compose.ui.res.stringResource

private val Forest = Color(0xFF002623)
private val Ivory = Color(0xFFEDEBE0)

@Composable
fun TaskApp(model: TaskViewModel, requestUnlock: () -> Unit, confirmCredential: () -> Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    MaterialTheme(colorScheme = lightColorScheme(primary = Forest, background = Ivory), typography = AppTypography) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            BackHandler(enabled = state.selectedTask != null || state.tab != AppTab.Home) {
                if (state.selectedTask != null) model.select(null) else model.tab(AppTab.Home)
            }
            Scaffold(
                topBar = { Surface(color = Forest) { Text(stringResource(R.string.app_name), color = Color.White,
                    style = MaterialTheme.typography.headlineSmall, modifier = Modifier.fillMaxWidth().statusBarsPadding().padding(16.dp)) } },
                bottomBar = { if (state.signedIn && !state.locked) NavigationBar {
                    AppTab.entries.forEach { tab -> NavigationBarItem(
                        selected = state.tab == tab, onClick = { model.tab(tab) },
                        icon = { Icon(when (tab) {
                            AppTab.Home -> Icons.Outlined.Home
                            AppTab.Tasks -> Icons.Outlined.TaskAlt
                            AppTab.Calendar -> Icons.Outlined.CalendarMonth
                            AppTab.Messages -> Icons.Outlined.ChatBubbleOutline
                            AppTab.Account -> Icons.Outlined.PersonOutline
                        }, contentDescription = stringResource(tab.titleRes)) }, label = { Text(stringResource(tab.titleRes)) }) }
                } },
            ) { padding ->
                LazyColumn(Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 16.dp)) {
                    if (state.busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                    state.error?.let { error -> item { Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                        Text(error, Modifier.padding(16.dp))
                    } } }
                    if (state.locked) {
                        item { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(stringResource(R.string.session_locked), style = MaterialTheme.typography.headlineMedium)
                            Text("افتح الجلسة ببصمة/رمز جهازك. لا تُعرض بيانات المهام أثناء القفل.")
                            Button(onClick = requestUnlock, enabled = !state.busy) { Text(stringResource(R.string.unlock)) }
                            OutlinedButton(onClick = confirmCredential, enabled = !state.busy) { Text(stringResource(R.string.use_device_credential)) }
                        } }
                    } else if (!state.signedIn) {
                        item { LoginForm(state, model) }
                    } else if (state.selectedTask != null) {
                        item { TaskDetail(state.selectedTask!!, state.busy, model) }
                    } else when (state.tab) {
                        AppTab.Home, AppTab.Tasks -> {
                            item { Text(stringResource(state.tab.titleRes), style = MaterialTheme.typography.headlineMedium) }
                            if (state.tab == AppTab.Home) item {
                                Text("إحصاءات جميع المهام المصرح لك بها — من الخادم", style = MaterialTheme.typography.titleMedium)
                                Text("مواعيد اليوم حسب توقيت دمشق.")
                                state.dashboard?.let { dashboard ->
                                    Text("نشطة: ${dashboard.active}")
                                    Text("تستحق اليوم: ${dashboard.dueToday}")
                                    Text("متأخرة: ${dashboard.overdue}")
                                    Text("بانتظار الاستلام: ${dashboard.awaitingReceipt}")
                                    Text("بانتظار المراجعة: ${dashboard.awaitingReview}")
                                    Text("عوائق عاجلة: ${dashboard.urgentObstacles}")
                                } ?: Text(if (state.busy) "جارٍ تحميل إحصاءات الخادم…" else "إحصاءات الخادم غير متاحة. حدّث لإعادة المحاولة.")
                                Text("قائمة المهام أدناه تخص الصفحات المحملة فقط.")
                            }
                            item { OutlinedButton(onClick = model::refresh, enabled = !state.busy) { Text(stringResource(R.string.refresh)) } }
                            if (!state.busy && state.tasks.isEmpty()) item { Text("لا توجد مهام في البيانات المستلمة من الخادم.") }
                            items(state.tasks, key = TaskItem::id) { task -> TaskCard(task) { model.select(task) } }
                            if (state.nextCursor != null) item { Button(onClick = model::more, enabled = !state.busy) { Text(stringResource(R.string.load_more)) } }
                        }
                        AppTab.Calendar -> {
                            item { Text("التقويم — مواعيد استحقاق المهام", style = MaterialTheme.typography.headlineSmall) }
                            item { Text("المواعيد تخص المهام المحملة فقط؛ حمّل الصفحات الإضافية لعرض المزيد. تُعرض بتوقيت جهازك.") }
                            item { OutlinedButton(onClick = model::refresh, enabled = !state.busy) { Text(stringResource(R.string.refresh)) } }
                            if (state.tasks.isEmpty() && !state.busy) item { Text("لا توجد مواعيد في البيانات المحملة.") }
                            items(state.tasks.sortedBy { parseDue(it.dueAt)?.toInstant() }, key = TaskItem::id) { task -> TaskCard(task) { model.select(task) } }
                            if (state.nextCursor != null) item { Button(onClick = model::more, enabled = !state.busy) { Text("تحميل المزيد من المواعيد") } }
                        }
                        AppTab.Messages -> item { Text("المحادثات غير متاحة: لم يكتمل تكامل MLS مع واجهة الخادم. لا يتم إرسال أي محتوى غير مشفر.") }
                        AppTab.Account -> item { Account(state, model) }
                    }
                }
            }
        }
    }
}

@Composable
private fun LoginForm(state: AppState, model: TaskViewModel) {
    var server by rememberSaveable { mutableStateOf(state.server) }
    var userName by remember { mutableStateOf("") }
    // Credentials are deliberately not saveable and are erased immediately on submission.
    var password by remember { mutableStateOf("") }
    var totp by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.sign_in), style = MaterialTheme.typography.headlineMedium)
        Text("استخدم عنوان HTTPS موثوقاً. لا يمكن تجاوز التحقق من الشهادة.")
        if (BuildConfig.DEBUG) Text("نسخة اختبار: تثق بشهادات CA المحلية التي ثبّتها المستخدم يدوياً. ثبّت شهادة المسؤول الموثوق فقط بعد التحقق منها؛ لا تثبّت شهادة مجهولة. نسخة الإصدار لا تثق بشهادات المستخدم.")
        Text("يجب اعتماد هذا الجهاز يدوياً بواسطة المسؤول قبل الدخول. أرسل معرف الجهاز ومفتاحه العام للمسؤول عبر قناة موثوقة.")
        SelectionContainer { Column {
            Text("Device UUID: ${state.deviceId}")
            Text("Public key (X509 SPKI Base64): ${state.publicKeySpki}")
        } }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            OutlinedTextField(server, { server = it }, label = { Text("HTTPS server") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        }
        OutlinedButton(onClick = { model.metadata(server) }, enabled = !state.busy && server.isNotBlank()) { Text("فحص الخادم") }
        state.metadata?.let { Text("حالة الخادم: ${it.status}") }
        OutlinedTextField(userName, { userName = it }, label = { Text("اسم المستخدم") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(password, { password = it }, label = { Text("كلمة المرور") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(totp, { totp = it }, label = { Text("رمز التحقق (TOTP)") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        Button(onClick = {
            model.login(server, userName.trim(), password, totp.trim())
            password = ""
            totp = ""
        }, enabled = !state.busy && state.publicKeySpki.isNotBlank() && server.isNotBlank() && userName.isNotBlank() && password.isNotBlank()) { Text("دخول") }
    }
}

@Composable
private fun TaskCard(task: TaskItem, onClick: () -> Unit) {
    Card(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(task.publicReference, style = MaterialTheme.typography.titleLarge)
            Text("${phaseLabel(task.phase)} • ${priorityLabel(task.priority)}")
            Text("الاستحقاق: ${formatDue(task.dueAt)}")
        }
    }
}

@Composable
private fun TaskDetail(task: TaskItem, busy: Boolean, model: TaskViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedButton(onClick = { model.select(null) }) { Text("عودة") }
        Text(task.publicReference, style = MaterialTheme.typography.headlineMedium)
        Text("${phaseLabel(task.phase)} • ${priorityLabel(task.priority)}")
        Text("الاستحقاق: ${formatDue(task.dueAt)}")
        Text("المراجعة: ${task.revision}")
        Text("تُعرض بيانات المهمة الوصفية فقط. المحتوى المشفر غير متاح حتى اكتمال تكامل MLS.")
        if (task.phase == 1) Button(onClick = { model.acknowledge(task) }, enabled = !busy) { Text("تأكيد الاستلام") }
        OutlinedButton(onClick = model::refresh, enabled = !busy) { Text("تحديث من الخادم") }
    }
}

@Composable
private fun Account(state: AppState, model: TaskViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("الحساب", style = MaterialTheme.typography.headlineMedium)
        Text(state.server)
        state.identity?.let { Text("المستخدم: ${it.userId}\nالجهاز: ${it.deviceId}\nالدور: ${it.role}") }
        OutlinedButton(onClick = model::refresh, enabled = !state.busy) { Text("تحديث الحساب") }
        Text("إنشاء المهام والمرفقات والمحادثات معطل حتى اكتمال تكامل MLS؛ لا يُرسل نص حساس باسم التشفير.")
        Button(onClick = model::logout, enabled = !state.busy) { Text("تسجيل الخروج") }
    }
}

private fun phaseLabel(phase: Int) = when (phase) {
    0 -> "مسودة"; 1 -> "بانتظار الاستلام"; 2 -> "قيد التنفيذ"; 3 -> "مراجعة"; 4 -> "مغلقة"; 5 -> "ملغاة"
    else -> "مرحلة غير معروفة ($phase)"
}
private fun priorityLabel(priority: Int) = when (priority) {
    1 -> "عادية"; 2 -> "عالية"; 3 -> "عاجلة"; 4 -> "حرجة"
    else -> "أولوية غير معروفة ($priority)"
}
private fun parseDue(value: String) = runCatching { OffsetDateTime.parse(value) }.getOrNull()
private fun formatDue(value: String): String = parseDue(value)?.atZoneSameInstant(ZoneId.systemDefault())
    ?.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm z")) ?: "تاريخ غير صالح من الخادم"
