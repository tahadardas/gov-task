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
import gov.taskmgmt.app.data.FinanceRules

private val Forest = Color(0xFF002623)
private val Ivory = Color(0xFFEDEBE0)

@Composable
fun TaskApp(model: TaskViewModel, requestUnlock: () -> Unit, confirmCredential: () -> Unit, chooseDocument: () -> Unit) {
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
                    state.notice?.let { notice -> item { Text(notice) } }
                    if (state.locked) {
                        item { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(stringResource(R.string.session_locked), style = MaterialTheme.typography.headlineMedium)
                            Text("افتح الجلسة ببصمة/رمز جهازك. لا تُعرض بيانات المهام أثناء القفل.")
                            Button(onClick = requestUnlock, enabled = !state.busy) { Text(stringResource(R.string.unlock)) }
                            OutlinedButton(onClick = confirmCredential, enabled = !state.busy) { Text(stringResource(R.string.use_device_credential)) }
                        } }
                    } else if (!state.signedIn) {
                        item { LoginForm(state, model) }
                    } else if (state.preview != null) {
                        item {
                            PrivatePreview(state.preview!!.first, state.preview!!.second, model::closePreview)
                        }
                    } else if (state.selectedTask != null) {
                        item { TaskDetail(state.selectedTask!!, state, model, chooseDocument) }
                    } else when (state.tab) {
                        AppTab.Home, AppTab.Tasks -> {
                            item { Text(stringResource(state.tab.titleRes), style = MaterialTheme.typography.headlineMedium) }
                            if (state.identity?.can("task.create") == true && state.identity?.can("crypto.manage") == true) item { CreateTask(state, model) }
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
                        AppTab.Messages -> {
                            item { Text("اختر مهمة لفتح قناة المحادثة المشفرة. يجب اعتماد هوية MLS وتثبيت بصمة المؤسسة من الحساب أولاً.") }
                            items(state.tasks, key = TaskItem::id) { task -> TaskCard(task) { model.select(task); model.channel("CHAT") } }
                            if (state.nextCursor != null) item { Button(onClick = model::more, enabled = !state.busy) { Text(stringResource(R.string.load_more)) } }
                        }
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
    var backup by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.sign_in), style = MaterialTheme.typography.headlineMedium)
        Text("استخدم عنوان HTTPS موثوقاً. لا يمكن تجاوز التحقق من الشهادة.")
        if (BuildConfig.DEBUG) Text("نسخة اختبار فقط: تثق بشهادات المستخدم المعتمدة يدوياً وبشهادة الاختبار العامة المؤقتة المرفقة لمختبر API المعزول. لا تستخدمها لبيانات إنتاجية. مفتاح CA الاختباري خارج المشروع؛ لا تتجاوز TLS/اسم المضيف. الإصدار النهائي يثق بشهادات النظام فقط.")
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
        OutlinedTextField(backup, { backup = it }, label = { Text("كود احتياطي اختياري أحادي الاستخدام بدلاً من TOTP") }, visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !state.busy)
        Button(onClick = {
            model.login(server, userName.trim(), password, totp.trim(), backup.takeIf { it.isNotBlank() })
            password = ""
            totp = ""
            backup = ""
        }, enabled = !state.busy && state.publicKeySpki.isNotBlank() && server.isNotBlank() && userName.isNotBlank() && password.isNotBlank()) { Text("دخول") }
        RecoveryClaim(state, model, server)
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
private fun TaskDetail(task: TaskItem, state: AppState, model: TaskViewModel, chooseDocument: () -> Unit) {
    var text by remember(task.id, state.channel) { mutableStateOf("") }
    var replyTo by remember(task.id, state.channel) { mutableStateOf<String?>(null) }
    var quarantineConfirm by remember(task.id, state.channel) { mutableStateOf(false) }
    var historyConfirm by remember(task.id, state.channel) { mutableStateOf(false) }
    val busy = state.busy
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedButton(onClick = { model.select(null) }) { Text("عودة") }
        Text(task.publicReference, style = MaterialTheme.typography.headlineMedium)
        Text("${phaseLabel(task.phase)} • ${priorityLabel(task.priority)}")
        Text("الاستحقاق: ${formatDue(task.dueAt)}")
        Text("المراجعة: ${task.revision}")
        Text("بناء Rust/NDK29 الحالي مرفق؛ تحقق سلوك الجهاز الحقيقي والتشغيل الإنتاجي ما زال مطلوباً. لا يمنح الدور عضوية تشفير تلقائية.")
        if (task.phase == 1) Button(onClick = { model.acknowledge(task) }, enabled = !busy) { Text("تأكيد الاستلام") }
        val canTransition = state.identity?.role == "employee" || state.identity?.can("task.transition") == true
        if (task.phase == 2 && canTransition) Button(onClick = { model.transition(task, 3) }, enabled = !busy) { Text("إرسال للمراجعة") }
        if (task.phase == 3 && task.ownerId == state.identity?.userId && canTransition) Button(onClick = { model.transition(task, 4) }, enabled = !busy) { Text("إغلاق بعد المراجعة") }
        OutlinedButton(onClick = model::refresh, enabled = !busy) { Text("تحديث من الخادم") }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("WORK", "CHAT", "FINANCE").forEach { channel -> OutlinedButton(onClick = { model.channel(channel) }, enabled = !busy) { Text(channel) } }
        }
        Text("القناة: ${state.channel} — تعتمد على عضوية هذه القناة فقط؛ لا توجد قناة RESTRICTED على الهاتف الشخصي.")
        if (task.ownerId == state.identity?.userId && state.identity?.role in setOf("principal", "manager") && state.identity?.can("crypto.manage") == true)
            OutlinedButton(onClick = model::renewCredential, enabled = !busy) { Text("تجديد شهادة هذه القناة — تحديث عضوية خالص") }
        else Text("تجديد الموظف يحتاج مديراً مخولاً لإزالته وإعادة إضافته بنفس الجهاز وحزمة جديدة وWelcome؛ لا يوجد نجاح تجديد تلقائي.")
        OutlinedButton(onClick = model::rejoinWelcome, enabled = !busy) { Text("الانضمام الصريح إلى Welcome أحدث بعد إعادة الإضافة") }
        OutlinedButton(onClick = model::loadChannel, enabled = !busy) { Text("مزامنة المحتوى / إعادة إرسال الصادر") }
        state.pendingPacket?.let { sequence ->
            Text("الحزمة $sequence لم تُطبق على حالة MLS. يمكن حجرها محلياً بصراحة دون حذفها أو اعتبارها مقروءة.")
            OutlinedButton(onClick = { quarantineConfirm = true }, enabled = !busy) { Text("طلب حجر محلي") }
            if (quarantineConfirm) AlertDialog(onDismissRequest = { quarantineConfirm = false }, title = { Text("تأكيد حجر الحزمة") },
                text = { Text("ستبقى الحزمة المشفرة محفوظة، ولن تُطبق حالة Rust الناتجة ولن يُرسل إشعار قراءة. يتقدم المؤشر المحلي فقط. هل تؤكد؟") },
                confirmButton = { TextButton(onClick = { model.quarantinePacket(sequence); quarantineConfirm = false }) { Text("تأكيد") } },
                dismissButton = { TextButton(onClick = { quarantineConfirm = false }) { Text("إلغاء") } })
        }
        OutlinedButton(onClick = { historyConfirm = true }, enabled = !busy) { Text("حذف السجل المقروء محلياً فقط") }
        if (historyConfirm) AlertDialog(onDismissRequest = { historyConfirm = false }, title = { Text("تأكيد حذف الذاكرة المقروءة") },
            text = { Text("تبقى حالة المجموعة والصادر غير المؤكد محفوظين. قد لا يمكن فك المحتوى القديم بعد حذف النسخة المحلية. لا يُحذف شيء من الخادم.") },
            confirmButton = { TextButton(onClick = { model.clearReadHistory(); historyConfirm = false }) { Text("حذف النسخة المحلية") } },
            dismissButton = { TextButton(onClick = { historyConfirm = false }) { Text("إلغاء") } })
        if (state.messages.isEmpty()) Text("لا يوجد محتوى مفكوك ومتحقق منه في الذاكرة. المزامنة قد تحتاج موافقة الهوية وWelcome.")
        state.messages.forEach { message -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) {
            Text(message.type); Text(message.text); Text("${message.sender} • ${message.status}")
            message.replyTo?.let { Text("رد على: $it") }
            if (state.channel == "CHAT") TextButton(onClick = { replyTo = message.id }) { Text("رد") }
            if (message.hasAttachment) TextButton(onClick = { model.openFile(message.id) }, enabled = !busy) { Text("فتح داخل التطبيق فقط") }
        } } }
        if (state.channel == "CHAT") {
            replyTo?.let { Text("الرد على: $it"); TextButton(onClick = { replyTo = null }) { Text("إلغاء الرد") } }
            OutlinedTextField(text, { text = it }, label = { Text("رسالة مشفرة") }, modifier = Modifier.fillMaxWidth(), enabled = !busy)
            Button(onClick = { model.sendMessage(text, replyTo); text = ""; replyTo = null }, enabled = !busy && text.isNotBlank()) { Text("حفظ في الصادر المشفر وإرسال") }
        }
        if (state.channel == "CHAT") OutlinedButton(onClick = chooseDocument, enabled = !busy) { Text("استيراد ملف وتشفيره TMA2") }
        if (state.channel == "WORK") Text("ملفات WORK العامة غير موجودة في مخطط الحمولة المشترك؛ استخدم مرفقات CHAT أو فواتير FINANCE دون بروتوكول منفرد.")
        Text("Rust TMA2 فقط؛ سقف الغلاف المشفر كاملاً 25 MiB. النقل الداخلي مضبوط بحدود JSON/base64 خاصة بالعملية دون نسخ نصية ضخمة. لا رجوع إلى TMA1 أو فتح خارجي. الاستيراد يتطلب فتح القفل مجدداً.")
        if (state.channel == "FINANCE") FinancePanel(state, model, chooseDocument)
        if (state.channel == "WORK") ObstaclePanel(state, model)
        if (task.ownerId == state.identity?.userId && state.identity?.can("task.assign") == true && state.identity?.can("crypto.manage") == true) AssignPanel(state, model)
    }
}

@Composable
private fun Account(state: AppState, model: TaskViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("الحساب", style = MaterialTheme.typography.headlineMedium)
        Text(state.server)
        state.identity?.let { Text("المستخدم: ${it.userId}\nالجهاز: ${it.deviceId}\nالدور: ${it.role}") }
        state.identity?.let { Text("الصلاحيات الممنوحة: ${it.permissions.joinToString()}") }
        OutlinedButton(onClick = model::refresh, enabled = !state.busy) { Text("تحديث الحساب") }
        Text("اعتماد التشفير — لا تُرسل أسرار المؤسسة إلى الخادم. الاعتماد النهائي من جهاز Web الرئيسي.")
        OutlinedButton(onClick = model::enrollment, enabled = !state.busy) { Text("طلب هوية MLS / تحديث الاعتماد") }
        if (state.identity?.role in setOf("employee", "technical")) OutlinedButton(onClick = model::prepareEmployeeRenewal, enabled = !state.busy) { Text("إعداد شهادة وحزم جديدة بنفس الهوية؛ بانتظار إعادة الإضافة") }
        state.enrollment?.let { enrollment ->
            Text(enrollment.status)
            enrollment.verificationCode?.let { code ->
                Text("رمز مطابقة مفتاحي هذا الجهاز (SAS) للمقارنة المباشرة مع المسؤول")
                Text(code, style = MaterialTheme.typography.titleLarge.copy(
                    textDirection = androidx.compose.ui.text.style.TextDirection.Ltr
                ))
            }
            enrollment.pendingTasks.forEach { id -> OutlinedButton(onClick = { model.resumeTask(id) }, enabled = !state.busy) { Text("تسوية المسودة المحفوظة: $id") } }
            if (enrollment.fingerprint.isNotEmpty()) {
                SelectionContainer { Text("SHA-256: ${enrollment.fingerprint}") }
                var confirmation by remember { mutableStateOf("") }
                Text("قارن البصمة مع المسؤول عبر قناة موثوقة. أدخلها كاملة لتثبيتها؛ لا تثق بالخادم وحده.")
                OutlinedTextField(confirmation, { confirmation = it }, label = { Text("البصمة المؤكدة") }, enabled = !state.busy)
                Button(onClick = { model.pinAuthority(confirmation); confirmation = "" }, enabled = !state.busy && confirmation.length == 64 && !enrollment.ready) { Text("تثبيت البصمة والتحقق من الشهادة") }
            }
        }
        Text("الشهادة تُقارن بمعرف المستخدم والجهاز ومفتاح تسجيل الدخول وMLS والدور. المكتبتان الأصليتان وفق إيصال بناء Rust/NDK29 الحالي؛ لا يُدّعى اختبار هاتف حقيقي.")
        SecurityPanel(state, model)
        if (state.identity?.can("users.manage") == true || state.identity?.can("devices.manage") == true) StaffPanel(state, model)
        if (state.identity?.can("reports.read") == true) ReportPanel(state, model)
        if (state.identity?.can("audit.read") == true) {
            OutlinedButton(onClick = model::audit, enabled = !state.busy) { Text("تحميل سجل التدقيق المصرح") }
            state.audit?.let { audit ->
                Text(if (gov.taskmgmt.app.data.AuditVerification.segment(audit.items)) "استمرارية المقطع صحيحة؛ لا توجد ثقة بمرساة خارجية." else "المقطع غير متحقق/قديم/فارغ؛ لا يُدّعى توثيق السلسلة.")
                Text(audit.verificationLimits)
                audit.items.forEach { row -> Text("${row.id} • ${row.action} • ${row.createdAt}") }
            }
        }
        Button(onClick = model::logout, enabled = !state.busy) { Text("تسجيل الخروج") }
    }
}

@Composable
private fun ReportPanel(state: AppState, model: TaskViewModel) {
    var at by remember { mutableStateOf(java.time.Instant.now().toString()) }
    var period by remember { mutableStateOf("daily") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("تقارير فعلية — حدود دمشق من الخادم", style = MaterialTheme.typography.titleMedium)
        Row { listOf("daily", "weekly", "monthly").forEach { value -> TextButton(onClick = { period = value }) { Text("${if (period == value) "✓" else ""} $value") } } }
        OutlinedTextField(at, { at = it }, label = { Text("وقت التقرير ISO-8601") }, enabled = !state.busy)
        OutlinedButton(onClick = { model.report(period, at) }, enabled = !state.busy) { Text("تحميل التقرير المصرح") }
        state.report?.let { report ->
            gov.taskmgmt.app.data.ReportExport.rows(report).forEach { Text("${it.first}: ${it.second}") }
            if (state.identity?.can("reports.export") == true) {
                listOf("pdf", "xlsx").forEach { format -> OutlinedButton(onClick = { model.exportReport(format) }, enabled = !state.busy) { Text("توليد $format مشفر خاص مع تسجيل الطلب") } }
            }
        }
        state.reportFile?.let { Text("تولد ملف ${it.format} مشفر في التخزين الخاص. المعاينة داخلية وتُمحى عند القفل. الطباعة والتصدير الخارجي معطلان لغياب سياسة معتمدة.") }
        OutlinedButton(onClick = model::privateReports, enabled = !state.busy) { Text("تحميل أرشيفي المشفر الخاص") }
        state.privateReports.forEach { artifact ->
            Text("${artifact.format} • ${artifact.file.name}")
            if (artifact.format == "pdf") TextButton(onClick = { model.previewReport(artifact) }, enabled = !state.busy) { Text("معاينة داخلية") }
        }
        Text("لا تُخترع إجماليات مالية من بيانات وصفية. إجماليات FINANCE المحملة منفصلة حسب العملة ولا تمثل هذه المدة دون تواريخ مؤهلة.")
    }
}

@Composable
private fun CreateTask(state: AppState, model: TaskViewModel) {
    var open by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    var details by remember { mutableStateOf("") }
    var due by remember { mutableStateOf("") }
    var priority by remember { mutableIntStateOf(1) }
    OutlinedButton(onClick = { open = !open }, enabled = !state.busy) { Text("إنشاء مهمة مشفرة") }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("تحتاج شهادة MLS إدارية معتمدة. تُنشأ WORK/CHAT/FINANCE مستقلة ويثبت تحديث العضوية قبل إرسال التفاصيل الحديثة.")
        OutlinedTextField(title, { title = it }, label = { Text("العنوان (مشفر)") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(details, { details = it }, label = { Text("التفاصيل (مشفرة)") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(due, { due = it }, label = { Text("الاستحقاق ISO-8601 مع المنطقة الزمنية") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        Row { (1..4).forEach { value -> TextButton(onClick = { priority = value }) { Text("${if (priority == value) "✓" else ""} ${priorityLabel(value)}") } } }
        Button(onClick = { model.createTask(title, details, priority, due); title = ""; details = ""; open = false },
            enabled = !state.busy && title.isNotBlank() && due.isNotBlank()) { Text("إنشاء وإرسال مشفر") }
        Text("الفشل لا يحذف مسودة الصادر أو حالة MLS المحفوظة. لا تعِد إنشاء مهمة جديدة بدلاً من تسوية نتيجة إنشاء غير مؤكدة.")
    }
}

@Composable
private fun AssignPanel(state: AppState, model: TaskViewModel) {
    var selected by remember(state.selectedTask?.id) { mutableStateOf<String?>(null) }
    var device by remember(state.selectedTask?.id) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state.identity?.can("users.manage") == true) OutlinedButton(onClick = model::employees, enabled = !state.busy) { Text("تحميل الموظفين الحقيقيين للتكليف") }
        state.employees.forEach { employee -> TextButton(onClick = { selected = employee.first }) { Text("${if (selected == employee.first) "✓" else ""} ${employee.second}") } }
        if (state.identity?.can("users.manage") != true) OutlinedTextField(selected ?: "", { selected = it }, label = { Text("UUID المستخدم الحقيقي (يتحقق الخادم من نشاطه)") }, enabled = !state.busy)
        OutlinedTextField(device, { device = it }, label = { Text("UUID الجهاز المعتمد للموظف") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        Button(onClick = { model.assignDevice(selected!!, device) }, enabled = !state.busy && selected != null && device.isNotBlank()) { Text("تكليف وإضافة الجهاز إلى WORK وCHAT") }
        Text("يجب أن يكون الجهاز معتمداً وله حزمة مفاتيح. العضوية المالية لا تُمنح تلقائياً مع المحادثة.")
        OutlinedButton(onClick = { model.readdEmployeeDevice(device) }, enabled = !state.busy && device.isNotBlank()) { Text("إزالة وإعادة إضافة نفس جهاز الموظف بحزمة مجددة؛ دون استنساخ هوية") }
        if (state.identity?.can("finance.manage") == true && state.identity?.can("crypto.manage") == true) {
            Text("وصول FINANCE مستقل: الاعتماد/القراءة لا يمنح الكتابة العشوائية. كل تغيير يعيد تشفير العضوية.")
            listOf("none", "read", "write", "approve").forEach { access -> OutlinedButton(
                onClick = { model.financeAccess(selected!!, device, access) }, enabled = !state.busy && selected != null && device.isNotBlank()) { Text("FINANCE: $access") } }
        }
    }
}

@Composable
private fun FinancePanel(state: AppState, model: TaskViewModel, chooseDocument: () -> Unit) {
    var amount by remember(state.selectedTask?.id) { mutableStateOf("") }
    var currency by remember(state.selectedTask?.id) { mutableStateOf("") }
    var description by remember(state.selectedTask?.id) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("المالية — عضوية وقراءة/كتابة/اعتماد مستقلة", style = MaterialTheme.typography.titleMedium)
        Text("المبالغ تستخدم أعداداً عشرية دقيقة، بلا تحويل أو جمع بين العملات. الإجماليات تخص المصاريف المحملة والمفكوكة فقط.")
        FinanceRules.totals(state.expenses).forEach { (code, total) -> Text("$code: ${total.toPlainString()}") }
        state.expenses.forEach { expense -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) {
            Text("${expense.id} • ${expense.state} • المراجعة ${expense.revision}")
            Text(if (expense.amount != null) "${expense.amount} ${expense.currency}\n${expense.description}" else "التفاصيل المشفرة غير متاحة لهذا الترحيب/العصر؛ لا يمكن اعتمادها دون تحقق.")
            var reason by remember(expense.id) { mutableStateOf("") }
            OutlinedTextField(reason, { reason = it }, label = { Text("إثبات/سبب القرار (مشفر دائماً)") }, enabled = !state.busy)
            val own = expense.submittedBy == state.identity?.userId
            val manager = expense.canApprove
            val actions = when {
                expense.state == "draft" && own -> listOf("submitted", "cancelled")
                expense.state == "submitted" && manager && !own -> listOf("approved", "rejected")
                expense.state == "approved" && manager && !own -> listOf("paid", "cancelled")
                expense.state == "paid" && manager && !own -> listOf("cancelled")
                else -> emptyList()
            }
            actions.forEach { action -> Button(onClick = { model.expenseDecision(expense, action, reason); reason = "" }, enabled = !state.busy && reason.isNotBlank() && expense.amount != null) { Text(action) } }
            OutlinedButton(onClick = { model.invoice(expense.id); chooseDocument() }, enabled = !state.busy && state.financeCanWrite) { Text("إرفاق فاتورة لهذا المصروف (ليس مصروفاً جديداً)") }
        } } }
        OutlinedTextField(amount, { amount = it }, label = { Text("المبلغ العشري الدقيق") }, enabled = !state.busy)
        OutlinedTextField(currency, { currency = it }, label = { Text("رمز العملة الثلاثي") }, enabled = !state.busy)
        OutlinedTextField(description, { description = it }, label = { Text("وصف المصروف المشفر") }, enabled = !state.busy)
        Button(onClick = { model.expense(amount, currency, description); amount = ""; description = "" }, enabled = !state.busy && state.financeCanWrite && amount.isNotBlank() && currency.length == 3 && description.isNotBlank()) { Text("حفظ مصروف وإرساله في FINANCE") }
        Text("الخادم يتحقق من الصلاحيات الفعلية. لا يمكن اعتماد/دفع مصروف ذاتي، وكل قرار جديد يحمل إثبات MLS مشفراً.")
    }
}

@Composable
private fun ObstaclePanel(state: AppState, model: TaskViewModel) {
    var text by remember(state.selectedTask?.id) { mutableStateOf("") }
    var followUp by remember(state.selectedTask?.id) { mutableStateOf("") }
    var severity by remember(state.selectedTask?.id) { mutableIntStateOf(1) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("العوائق — بيانات وصفية فعلية ووصف مشفر في WORK", style = MaterialTheme.typography.titleMedium)
        if (!gov.taskmgmt.app.data.OperationalCrypto.sharedObstaclePayloads) Text("النشر مشروط بتوحيد حمولة العوائق مع عميل Web. لن يُنشر نوع غير مدعوم يوقف سجل الطرف الآخر.")
        state.obstacles.forEach { obstacle -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) {
            Text("${obstacle.id} • شدة ${obstacle.severity} • ${if (obstacle.resolved) "محلول" else "مفتوح"}")
            Text(obstacle.description ?: "الوصف المشفر غير متاح في الترحيب/الذاكرة الحالية.")
            obstacle.resolution?.let { Text(it) }
            var resolution by remember(obstacle.id) { mutableStateOf("") }
            if (!obstacle.resolved && obstacle.canResolve) {
                OutlinedTextField(resolution, { resolution = it }, label = { Text("الحل المشفر") }, enabled = !state.busy)
                Button(onClick = { model.obstacle(resolution, obstacle.severity, null, obstacle); resolution = "" }, enabled = gov.taskmgmt.app.data.OperationalCrypto.sharedObstaclePayloads && !state.busy && resolution.isNotBlank()) { Text("تسجيل الحل") }
            }
        } } }
        OutlinedTextField(text, { text = it }, label = { Text("وصف العائق المشفر") }, enabled = !state.busy)
        OutlinedTextField(followUp, { followUp = it }, label = { Text("متابعة اختيارية ISO-8601") }, enabled = !state.busy)
        Row { (1..4).forEach { value -> TextButton(onClick = { severity = value }) { Text("${if (severity == value) "✓" else ""} $value") } } }
        Button(onClick = { model.obstacle(text, severity, followUp.takeIf { it.isNotBlank() }); text = "" }, enabled = gov.taskmgmt.app.data.OperationalCrypto.sharedObstaclePayloads && !state.busy && text.isNotBlank()) { Text("حفظ العائق وإرسال مشفر") }
        Text("لا يُعد العائق مسجلاً/محلولاً إلا بعد قبول API؛ الرسائل والصادر لا يستبدلان حالة السجل.")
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
