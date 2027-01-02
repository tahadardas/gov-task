package gov.taskmgmt.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.data.SecurityFields
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel
import kotlinx.serialization.json.*

@Composable
fun SecurityPanel(state: AppState, model: TaskViewModel) {
    var old by remember { mutableStateOf("") }; var next by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var confirm by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("أمان الحساب — كلمة المرور/MFA/أكواد احتياطية", style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(old, { old = it }, label = { Text("كلمة المرور الحالية") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        OutlinedTextField(code, { code = it }, label = { Text("رمز MFA الحالي غير المستعمل") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        OutlinedButton(onClick = { model.mfaBegin(old, code); old = ""; code = "" }, enabled = !state.busy && old.isNotBlank() && code.isNotBlank()) { Text("بدء تدوير MFA بإثبات الجهاز") }
        state.mfaPending?.let { pending ->
            Text("سر MFA الجديد حساس؛ يظهر هنا فقط ولا يُحفظ كنص. أضفه إلى المصادق ثم أكد رمزاً منه.")
            Text(pending["secret"]!!.jsonPrimitive.content)
            Text("الصلاحية: ${pending["expiresAt"]!!.jsonPrimitive.content}")
            OutlinedTextField(confirm, { confirm = it }, label = { Text("رمز من البذرة الجديدة") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
            Button(onClick = { model.mfaConfirm(confirm); confirm = "" }, enabled = !state.busy && confirm.isNotBlank()) { Text("تأكيد التدوير؛ يتبعه دخول كامل جديد") }
        }
        OutlinedButton(onClick = { model.backupCodes(old, code); old = ""; code = "" }, enabled = !state.busy && old.isNotBlank() && code.isNotBlank()) { Text("إصدار 10 أكواد احتياطية وحفظها مشفرة") }
        OutlinedButton(onClick = model::loadBackupCodes, enabled = !state.busy) { Text("عرض أكوادي من المخزن المشفر") }
        state.backupCodes.forEach { Text(it) }
        Text("الأكواد أحادية الاستخدام. لا مشاركة/ملفات عامة/حافظة تلقائية؛ تُمحى الشاشة عند القفل.")
        OutlinedTextField(next, { next = it }, label = { Text("كلمة المرور الجديدة") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        Button(onClick = { model.changePassword(old, next, code); old = ""; next = ""; code = "" }, enabled = !state.busy && old.isNotBlank() && next.isNotBlank() && code.isNotBlank()) { Text("تغيير كلمة المرور وإبطال الجلسات القديمة") }
        ContentRecoveryPanel(state, model)
    }
}

@Composable
private fun ContentRecoveryPanel(state: AppState, model: TaskViewModel) {
    var key by remember { mutableStateOf("") }; var archive by remember { mutableStateOf("") }; var offline by remember { mutableStateOf(false) }
    var showNewKey by remember { mutableStateOf(false) }
    val picker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocument()) { uri -> uri?.let(model::stageContentArchive) }
    LaunchedEffect(state.contentArchiveId) { state.contentArchiveId?.let { archive = it } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("استرداد المحتوى المشفر — منفصل عن استرداد الحساب/MFA", style = MaterialTheme.typography.titleMedium)
        Text("أرشيف خاص مشفر فقط (حتى 6 MiB). احفظ مفتاح الاسترداد العشوائي منفصلاً لدى المالك خارج الجهاز. لا يحفظ التطبيق المفتاح ولا يرسله للخادم. فقدان كل المفاتيح بلا أرشيف صالح غير قابل للاسترداد.")
        OutlinedButton(onClick = { val bytes = ByteArray(32).also(java.security.SecureRandom()::nextBytes); try { key = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP); showNewKey = true; offline = false } finally { bytes.fill(0) } }, enabled = !state.busy) { Text("اختيار مفتاح استرداد عشوائي مستقل") }
        if (showNewKey) Text("المفتاح الحساس — انسخه يدوياً إلى عهدة المالك المنفصلة فقط: $key")
        OutlinedTextField(key, { key = it; showNewKey = false; offline = false }, label = { Text("مفتاح الاسترداد Base64 (32 بايت)") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        Row { Checkbox(offline, { offline = it }, enabled = !state.busy); Text("أؤكد عهدة المفتاح المنفصلة وإذن المالك لنفس المستخدم/المؤسسة") }
        Button(onClick = { model.createContentArchive(key, offline); key = ""; showNewKey = false; offline = false }, enabled = !state.busy && key.isNotBlank() && offline && state.enrollment?.ready == true) { Text("إنشاء أرشيف مشفر في الملفات الخاصة فقط") }
        OutlinedTextField(archive, { archive = it }, label = { Text("UUID أرشيف خاص نُقل كـ ciphertext بواسطة المالك") }, enabled = !state.busy)
        OutlinedButton(onClick = { key = ""; showNewKey = false; offline = false; picker.launch(arrayOf("application/octet-stream", "application/json")) }, enabled = !state.busy) { Text("اختيار أرشيف ciphertext فقط بإذن المالك؛ لا استيراد نص واضح") }
        Button(onClick = { model.importContentArchive(archive, key, offline); key = ""; showNewKey = false; offline = false }, enabled = !state.busy && key.isNotBlank() && archive.isNotBlank() && offline && state.enrollment?.ready == true) { Text("استيراد تاريخ فقط على جهاز جديد معتمد لنفس المستخدم") }
        OutlinedButton(onClick = { model.contentHistory(archive) }, enabled = !state.busy && archive.isNotBlank()) { Text("عرض التاريخ المسترد من المخزن المشفر") }
        Text("لا استنساخ لهوية/توقيع/مجموعات الجهاز القديم ككاتب. المستقبل يتطلب هوية وشهادة وWelcome جديدة. لا استعادة للمفتاح الرئيسي دون سياسة عهدة معتمدة؛ هذا المسار يرفضها.")
        state.contentHistory?.let { history ->
            Text("تاريخ محلي فقط — ليس عضوية MLS أو إثبات تسليم/قرار جديد")
            history["messages"]?.jsonArray?.forEach { entry -> val r = entry.jsonObject; val p = r.getValue("payload").jsonObject
                Text("${r["channel"]!!.jsonPrimitive.content}: ${p["text"]?.jsonPrimitive?.content ?: p["description"]?.jsonPrimitive?.content ?: p["type"]!!.jsonPrimitive.content}")
                if (p["attachment"] != null) TextButton(onClick = { model.openHistoricalFile(history["archiveId"]!!.jsonPrimitive.content, r["messageId"]!!.jsonPrimitive.content) }, enabled = !state.busy) { Text("معاينة الملف التاريخي داخلياً") }
            }
        }
    }
}

@Composable
fun RecoveryClaim(state: AppState, model: TaskViewModel, server: String) {
    var open by remember { mutableStateOf(false) }; var ticket by remember { mutableStateOf("") }; var password by remember { mutableStateOf("") }; var seed by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }
    OutlinedButton(onClick = { open = !open }) { Text("مطالبة بتذكرة استرداد موظف مرتبطة بهذا الجهاز") }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("اطلب من المدير تذكرة مرتبطة بمعرف/مفتاح هذا التثبيت بعد مقارنة البصمة فعلياً. لا توجد استعادة HTTP للمدير الرئيسي المفقود.")
        OutlinedTextField(ticket, { ticket = it }, label = { Text("التذكرة أحادية الاستخدام") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        OutlinedTextField(password, { password = it }, label = { Text("كلمة المرور الجديدة القوية") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        OutlinedButton(onClick = { seed = SecurityFields.seed() }, enabled = !state.busy) { Text("اختيار بذرة MFA جديدة آمنة") }
        if (seed.isNotEmpty()) Text(seed)
        OutlinedTextField(code, { code = it }, label = { Text("رمز من البذرة الجديدة") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        Button(onClick = { model.recoveryClaim(server, ticket, password, seed, code); ticket = ""; password = ""; seed = ""; code = "" }, enabled = !state.busy && server.isNotBlank() && ticket.isNotBlank() && password.isNotBlank() && seed.isNotBlank() && code.isNotBlank()) { Text("مطالبة بإثبات المفتاح؛ اعتماد دخول فقط") }
    }
}

@Composable
fun StaffPanel(state: AppState, model: TaskViewModel) {
    var user by remember { mutableStateOf("") }; var name by remember { mutableStateOf("") }; var alias by remember { mutableStateOf("") }
    var device by remember { mutableStateOf("") }; var key by remember { mutableStateOf("") }; var password by remember { mutableStateOf("") }; var seed by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("employee") }; var revision by remember { mutableStateOf("") }; var grants by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var signed by remember { mutableStateOf("") }; var fingerprint by remember { mutableStateOf("") }
    val actor = state.identity ?: return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("المستخدمون والأجهزة والصلاحيات — API فعلية", style = MaterialTheme.typography.titleMedium)
        if (actor.can("users.manage")) {
            OutlinedButton(onClick = model::staff, enabled = !state.busy) { Text("تحميل المستخدمين الحقيقيين") }
            state.staff?.get("items")?.jsonArray?.forEach { item -> val row = item.jsonObject
                TextButton(onClick = { user = row["id"]!!.jsonPrimitive.content; name = row["displayName"]!!.jsonPrimitive.content; revision = row["revision"]!!.jsonPrimitive.content }) { Text("${row["displayName"]!!.jsonPrimitive.content} • ${row["role"]!!.jsonPrimitive.content}") }
            }
        }
        if (actor.can("devices.manage")) { OutlinedButton(onClick = model::devices, enabled = !state.busy) { Text("تحميل معلومات الأجهزة") }; state.devices?.get("items")?.jsonArray?.forEach { item -> val row = item.jsonObject; val manufacturer = row["manufacturer"]?.jsonPrimitive?.contentOrNull; val modelName = row["model"]?.jsonPrimitive?.contentOrNull; val platform = row["platform"]?.jsonPrimitive?.contentOrNull ?: "unknown"; val type = row["deviceType"]?.jsonPrimitive?.contentOrNull ?: "unknown"; val os = row["osName"]?.jsonPrimitive?.contentOrNull; val osVersion = row["osVersion"]?.jsonPrimitive?.contentOrNull; Text(listOf(manufacturer, modelName, "$platform / $type", listOfNotNull(os, osVersion).joinToString(" ").takeIf { it.isNotBlank() }).filterNotNull().joinToString(" • "), style = MaterialTheme.typography.bodySmall) } }
        OutlinedTextField(user, { user = it }, label = { Text("UUID المستخدم الموجود") }, enabled = !state.busy)
        OutlinedTextField(name, { name = it }, label = { Text("اسم العرض") }, enabled = !state.busy)
        OutlinedTextField(revision, { revision = it }, label = { Text("المراجعة المتوقعة") }, enabled = !state.busy)
        if (actor.can("users.manage")) OutlinedButton(onClick = { model.profile(user, name, revision.toLong()) }, enabled = !state.busy && user.isNotBlank() && revision.toLongOrNull() != null) { Text("تعديل اسم العرض الموجود دون تبديل الهوية") }
        OutlinedTextField(alias, { alias = it }, label = { Text("اسم المستخدم للحساب الجديد") }, enabled = !state.busy)
        OutlinedTextField(device, { device = it }, label = { Text("UUID الجهاز المقارن فعلياً") }, enabled = !state.busy)
        OutlinedTextField(key, { key = it }, label = { Text("SPKI Base64 للمفتاح العام") }, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(password, { password = it }, label = { Text("كلمة المرور الجديدة") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        OutlinedTextField(seed, { seed = it }, label = { Text("بذرة MFA للحساب الجديد (لا تُحفظ محلياً كنص)") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
        Row { listOf("employee", "technical", "manager").forEach { value -> TextButton(onClick = { role = value }) { Text("${if (value == role) "✓" else ""} $value") } } }
        if (actor.can("users.manage")) Button(onClick = { model.createStaff(buildJsonObject { put("userName", alias); put("displayName", name); put("password", password); put("role", role); put("totpSecret", seed); put("deviceId", device); put("devicePublicKey", key) }); password = ""; seed = "" }, enabled = !state.busy && alias.isNotBlank() && name.isNotBlank() && password.isNotBlank() && seed.isNotBlank() && device.isNotBlank() && key.isNotBlank()) { Text("إنشاء مستخدم/جهاز فعلي دون مفاتيح افتراضية") }
        if (actor.can("devices.manage")) OutlinedButton(onClick = { model.approveDevice(buildJsonObject { put("userId", user); put("deviceId", device); put("devicePublicKey", key) }) }, enabled = !state.busy && user.isNotBlank() && device.isNotBlank() && key.isNotBlank()) { Text("اعتماد جهاز الدخول فقط — ليس MLS") }
        if (actor.role == "principal") {
            OutlinedTextField(grants, { grants = it }, label = { Text("الصلاحيات الصريحة مفصولة بفاصلة") }, enabled = !state.busy)
            OutlinedButton(onClick = { model.permissions(user, grants.split(',').map { it.trim() }.filter { it.isNotEmpty() }) }, enabled = !state.busy && user.isNotBlank()) { Text("استبدال منح الصلاحيات دون عضوية تشفير") }
            OutlinedTextField(code, { code = it }, label = { Text("رمز MFA رئيسي جديد غير مستعمل") }, visualTransformation = PasswordVisualTransformation(), enabled = !state.busy)
            OutlinedTextField(signed, { signed = it }, label = { Text("قائمة إبطال تراكمية موقعة من الجهاز الرئيسي، إن لزمت") }, enabled = !state.busy)
            OutlinedButton(onClick = { model.role(user, role, revision.toLong(), code, signed.takeIf { it.isNotBlank() }); code = "" }, enabled = !state.busy && user.isNotBlank() && revision.toLongOrNull() != null && code.isNotBlank()) { Text("تغيير دور موظف موجود مع الإثبات/الإبطال") }
            OutlinedTextField(fingerprint, { fingerprint = it }, label = { Text("SHA-256 Base64 المؤكد بشكل مستقل لمفتاح الجهاز الجديد") }, enabled = !state.busy)
            Button(onClick = { model.recoveryTicket(user, device, key, fingerprint, code, signed.takeIf { it.isNotBlank() }); code = "" }, enabled = !state.busy && user.isNotBlank() && device.isNotBlank() && key.isNotBlank() && fingerprint.isNotBlank() && code.isNotBlank()) { Text("إصدار تذكرة موظف مرتبطة بالمفتاح بعد المقارنة الفعلية") }
            state.recoveryTicket?.let { Text("تذكرة حساسة محفوظة مشفرة؛ مدة 10 دقائق. لا مشاركة خارجية تلقائية."); Text(it["recoveryToken"]!!.jsonPrimitive.content) }
            Text("لا ترقية/إبطال حساب رئيسي عبر تأكيد مزيف؛ حوكمة المفتاح الرئيسي تفشل مغلقة. تغيير الدور/الاسترداد لا يمنح MLS أو FINANCE تلقائياً.")
        }
    }
}
