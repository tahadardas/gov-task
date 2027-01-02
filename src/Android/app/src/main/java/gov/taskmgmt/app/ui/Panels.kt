package gov.taskmgmt.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.core.designsystem.Banner
import gov.taskmgmt.app.core.designsystem.GovTime
import gov.taskmgmt.app.data.FinanceRules
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel

// Operational panels preserved from the previous single-screen layout; hosted by the new feature screens.
internal fun priorityLabel(priority: Int) = when (priority) { 1 -> "عادية"; 2 -> "عالية"; 3 -> "عاجلة"; 4 -> "حرجة"; else -> "أولوية غير معروفة ($priority)" }

@Composable
internal fun ReportPanel(state: AppState, model: TaskViewModel) {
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
internal fun CreateTask(state: AppState, model: TaskViewModel) {
    var open by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    var details by remember { mutableStateOf("") }
    var dueDate by remember { mutableStateOf<java.time.LocalDate?>(null) }
    var dueHour by remember { mutableIntStateOf(9) }
    var dueMinute by remember { mutableIntStateOf(0) }
    var priority by remember { mutableIntStateOf(1) }
    // The deadline is entered as a Damascus wall-clock date and time; the API receives a UTC instant.
    val due = dueDate?.let { GovTime.fromLocal(it, dueHour, dueMinute) }
    val dueInFuture = due?.let { GovTime.parse(it)?.isAfter(java.time.Instant.now()) == true } ?: false
    OutlinedButton(onClick = { open = !open }, enabled = !state.busy) { Text("إنشاء مهمة مشفرة") }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("تحتاج شهادة MLS إدارية معتمدة. تُنشأ WORK/CHAT/FINANCE مستقلة ويثبت تحديث العضوية قبل إرسال التفاصيل الحديثة.")
        OutlinedTextField(title, { title = it }, label = { Text("العنوان (مشفر)") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(details, { details = it }, label = { Text("التفاصيل (مشفرة)") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        DuePickers(dueDate, dueHour, dueMinute, !state.busy, onDate = { dueDate = it }, onTime = { h, m -> dueHour = h; dueMinute = m })
        if (due != null && !dueInFuture) Banner("اختر موعد استحقاق في المستقبل.", "warning")
        Row { (1..4).forEach { value -> TextButton(onClick = { priority = value }) { Text("${if (priority == value) "✓" else ""} ${priorityLabel(value)}") } } }
        Button(onClick = { model.createTask(title, details, priority, due!!); title = ""; details = ""; dueDate = null; open = false },
            enabled = !state.busy && title.isNotBlank() && dueInFuture) { Text("إنشاء وإرسال مشفر") }
        Text("الفشل لا يحذف مسودة الصادر أو حالة MLS المحفوظة. لا تعِد إنشاء مهمة جديدة بدلاً من تسوية نتيجة إنشاء غير مؤكدة.")
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DuePickers(date: java.time.LocalDate?, hour: Int, minute: Int, enabled: Boolean, onDate: (java.time.LocalDate) -> Unit, onTime: (Int, Int) -> Unit) {
    var pickingDate by remember { mutableStateOf(false) }
    var pickingTime by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        OutlinedButton(onClick = { pickingDate = true }, enabled = enabled, modifier = Modifier.weight(1f)) {
            Text(date?.let { GovTime.longDate(it) } ?: "اختر التاريخ")
        }
        OutlinedButton(onClick = { pickingTime = true }, enabled = enabled, modifier = Modifier.weight(1f)) {
            Text("الساعة ${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}")
        }
    }
    Text("التوقيت بتوقيت دمشق.", style = MaterialTheme.typography.labelSmall)
    if (pickingDate) {
        val initial = (date ?: GovTime.today()).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli()
        val pickerState = rememberDatePickerState(initialSelectedDateMillis = initial)
        DatePickerDialog(onDismissRequest = { pickingDate = false },
            confirmButton = { TextButton(onClick = {
                pickerState.selectedDateMillis?.let { onDate(java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneOffset.UTC).toLocalDate()) }
                pickingDate = false
            }) { Text("تم") } },
            dismissButton = { TextButton(onClick = { pickingDate = false }) { Text("إلغاء") } }) { DatePicker(pickerState) }
    }
    if (pickingTime) {
        val timeState = rememberTimePickerState(initialHour = hour, initialMinute = minute, is24Hour = true)
        AlertDialog(onDismissRequest = { pickingTime = false },
            confirmButton = { TextButton(onClick = { onTime(timeState.hour, timeState.minute); pickingTime = false }) { Text("تم") } },
            dismissButton = { TextButton(onClick = { pickingTime = false }) { Text("إلغاء") } },
            text = { TimePicker(timeState) })
    }
}

@Composable
internal fun AssignPanel(state: AppState, model: TaskViewModel) {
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
internal fun FinancePanel(state: AppState, model: TaskViewModel, chooseDocument: () -> Unit) {
    var amount by remember(state.selectedTask?.id) { mutableStateOf("") }
    var currency by remember(state.selectedTask?.id) { mutableStateOf("") }
    var description by remember(state.selectedTask?.id) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("المالية — عضوية وقراءة/كتابة/اعتماد مستقلة", style = MaterialTheme.typography.titleMedium)
        Text("المبالغ تستخدم أعداداً عشرية دقيقة، بلا تحويل أو جمع بين العملات. الإجماليات تخص المصاريف المحملة والمفكوكة فقط.")
        FinanceRules.totals(state.expenses, setOf("approved")).forEach { (code, total) -> Text("معتمد · $code: ${total.toPlainString()}") }
        FinanceRules.totals(state.expenses, setOf("draft", "submitted")).forEach { (code, total) -> Text("بانتظار الاعتماد · $code: ${total.toPlainString()}") }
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
internal fun ObstaclePanel(state: AppState, model: TaskViewModel) {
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
