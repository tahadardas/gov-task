package gov.taskmgmt.app.feature.auth

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import gov.taskmgmt.app.BuildConfig
import gov.taskmgmt.app.R
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.ui.RecoveryClaim
import gov.taskmgmt.app.ui.StateMessages
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel

@Composable
private fun BrandHeader(subtitle: String) {
    Column(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(GovPalette.Forest, GovPalette.Emerald))).statusBarsPadding().padding(vertical = Spacing.xxl, horizontal = Spacing.xl),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Image(painterResource(R.drawable.eagle_gold), contentDescription = "شعار الجمهورية العربية السورية", modifier = Modifier.size(84.dp))
        Text("منظومة المهمات", color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(subtitle, color = GovPalette.Gold, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
    }
}

@Composable
fun LoginScreen(state: AppState, model: TaskViewModel) {
    val c = LocalGov.current
    var server by rememberSaveable { mutableStateOf(state.server) }
    var userName by remember { mutableStateOf("") }
    // Credentials are deliberately not saveable and are erased immediately on submission.
    var password by remember { mutableStateOf("") }; var totp by remember { mutableStateOf("") }; var backup by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }; var useBackup by remember { mutableStateOf(false) }; var showDevice by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(c.background).verticalScroll(rememberScrollState()).imePadding()) {
        BrandHeader("الدخول الآمن من جهاز معتمد")
        Column(Modifier.padding(Spacing.lg).offset(y = (-24).dp).clip(RoundedCornerShape(Radius.lg)).background(c.surface).padding(Spacing.xl), verticalArrangement = Arrangement.spacedBy(Spacing.md)) {
            Text("تسجيل الدخول", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            StateMessages(state.error, state.notice)
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                OutlinedTextField(server, { server = it }, label = { Text("عنوان الخادم (HTTPS)") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth(),
                    leadingIcon = { Icon(Icons.Outlined.Dns, null) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    trailingIcon = { TextButton(onClick = { model.metadata(server) }, enabled = !state.busy && server.isNotBlank()) { Text("فحص") } })
            }
            state.metadata?.let { Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.CheckCircle, null, tint = c.success, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(6.dp)); Text(if (it.status == "ready") "الخادم متصل وجاهز" else "حالة الخادم: ${it.status}", color = c.textMuted, style = MaterialTheme.typography.bodySmall) } }
            OutlinedTextField(userName, { userName = it }, label = { Text("اسم المستخدم") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth(), leadingIcon = { Icon(Icons.Outlined.Person, null) })
            OutlinedTextField(password, { password = it }, label = { Text("كلمة المرور") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth(),
                visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(), leadingIcon = { Icon(Icons.Outlined.Lock, null) },
                trailingIcon = { IconButton(onClick = { showPassword = !showPassword }) { Icon(if (showPassword) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, contentDescription = if (showPassword) "إخفاء كلمة المرور" else "إظهار كلمة المرور") } })
            if (useBackup) OutlinedTextField(backup, { backup = it }, label = { Text("الرمز الاحتياطي لمرة واحدة") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth(), visualTransformation = PasswordVisualTransformation())
            else OutlinedTextField(totp, { if (it.length <= 6 && it.all(Char::isDigit)) totp = it }, label = { Text("رمز التحقق (6 أرقام)") }, singleLine = true, enabled = !state.busy, modifier = Modifier.fillMaxWidth(),
                leadingIcon = { Icon(Icons.Outlined.Pin, null) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
            Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(useBackup, { useBackup = it; totp = ""; backup = "" }); Text("استخدام رمز احتياطي بدلاً من رمز التحقق") }
            Button(onClick = {
                model.login(server, userName.trim(), password, totp.trim(), backup.takeIf { useBackup && it.isNotBlank() })
                password = ""; totp = ""; backup = ""
            }, enabled = !state.busy && state.publicKeySpki.isNotBlank() && server.isNotBlank() && userName.isNotBlank() && password.isNotBlank() && (useBackup && backup.isNotBlank() || !useBackup && totp.length == 6),
                modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(Radius.md)) { Text(if (state.busy) "جارٍ التحقق…" else "تسجيل الدخول", fontWeight = FontWeight.Bold) }
            HorizontalDivider(color = c.border)
            TextButton(onClick = { showDevice = !showDevice }) { Icon(Icons.Outlined.PhonelinkLock, null); Spacer(Modifier.width(6.dp)); Text(if (showDevice) "إخفاء بيانات اعتماد الجهاز" else "اعتماد هذا الجهاز لأول مرة") }
            if (showDevice) Column(verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                Text("سلّم البيانات التالية لمسؤول الأجهزة عبر قناة موثوقة ليعتمد هذا الهاتف. المفتاح الخاص محفوظ في Android Keystore ولا يغادر الجهاز.", style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                SelectionContainer { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.sm)).background(c.surfaceMuted).padding(Spacing.md), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Device ID", style = MaterialTheme.typography.labelSmall, color = c.textMuted); Text(state.deviceId, style = MaterialTheme.typography.bodySmall)
                    Text("Public key (SPKI)", style = MaterialTheme.typography.labelSmall, color = c.textMuted); Text(state.publicKeySpki, style = MaterialTheme.typography.bodySmall)
                } } }
            }
            RecoveryClaim(state, model, server)
            if (BuildConfig.DEBUG) Text("نسخة اختبار: تثق بشهادة المختبر العامة المرفقة فقط. لا تستخدمها لبيانات حقيقية.", style = MaterialTheme.typography.labelSmall, color = c.warning)
        }
    }
}

@Composable
fun LockScreen(state: AppState, requestUnlock: () -> Unit, confirmCredential: () -> Unit) {
    val c = LocalGov.current
    Column(Modifier.fillMaxSize().background(c.background)) {
        BrandHeader("الجلسة مقفلة لحماية البيانات")
        Column(Modifier.fillMaxWidth().padding(Spacing.xl), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Spacing.lg)) {
            Icon(Icons.Outlined.Fingerprint, null, tint = c.primary, modifier = Modifier.size(64.dp))
            Text("افتح الجلسة ببصمتك أو رمز الجهاز. لا تُعرض بيانات المهمات أثناء القفل، ولا تظهر في قائمة التطبيقات الأخيرة.", textAlign = TextAlign.Center, color = c.textMuted)
            state.error?.let { Banner(it, "warning") }
            Button(onClick = requestUnlock, enabled = !state.busy, modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(Radius.md)) { Icon(Icons.Outlined.Fingerprint, null); Spacer(Modifier.width(8.dp)); Text("فتح بالبصمة", fontWeight = FontWeight.Bold) }
            OutlinedButton(onClick = confirmCredential, enabled = !state.busy, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(Radius.md)) { Text("استخدام رمز الجهاز") }
        }
    }
}
