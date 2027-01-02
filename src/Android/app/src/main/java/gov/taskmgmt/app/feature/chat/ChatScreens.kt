package gov.taskmgmt.app.feature.chat

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.DisposableEffect
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.data.ChannelMessage
import gov.taskmgmt.app.ui.BrandBar
import gov.taskmgmt.app.ui.StateMessages
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.ChatRow
import gov.taskmgmt.app.viewmodel.TaskViewModel

/** Per-conversation read marker: only task ids and packet sequence numbers, never content. */
object ChatReadStore {
    private const val FILE = "gov_chat_read"
    fun marker(context: Context, taskId: String) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getLong(taskId, 0L)
    fun mark(context: Context, taskId: String, sequence: Long) { if (sequence > marker(context, taskId)) context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putLong(taskId, sequence).apply() }
    fun unread(context: Context, row: ChatRow) = (row.lastSequence - marker(context, row.taskId)).coerceAtLeast(0)
    fun readReceipts(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean("readReceipts", true)
    fun setReadReceipts(context: Context, on: Boolean) { context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean("readReceipts", on).apply() }
    fun lastReported(context: Context, taskId: String) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("read:$taskId", null)
    fun reported(context: Context, taskId: String, messageId: String) { context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString("read:$taskId", messageId).apply() }
}

@Composable
fun ChatListScreen(state: AppState, model: TaskViewModel) {
    val c = LocalGov.current; val context = LocalContext.current
    var query by remember { mutableStateOf("") }; var unreadOnly by remember { mutableStateOf(false) }; var archived by remember { mutableStateOf(false) }
    val rows = state.chats.filter { row ->
        val isArchived = row.phase in setOf("closed", "cancelled")
        (archived == isArchived) && (!unreadOnly || ChatReadStore.unread(context, row) > 0) &&
            (query.isBlank() || row.reference.contains(query, true) || state.titles[row.taskId]?.contains(query) == true)
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = Spacing.lg)) {
        item { Text("المحادثات", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = Spacing.lg)) }
        item { Column(Modifier.padding(Spacing.lg), verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
            StateMessages(state.error, null)
            OutlinedTextField(query, { query = it }, placeholder = { Text("بحث في المحادثات") }, leadingIcon = { Icon(Icons.Outlined.Search, null) }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(Radius.pill))
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.sm)) {
                FilterChip(!unreadOnly && !archived, { unreadOnly = false; archived = false }, { Text("الكل") })
                FilterChip(unreadOnly, { unreadOnly = !unreadOnly; archived = false }, { Text("غير المقروءة") })
                FilterChip(archived, { archived = !archived; unreadOnly = false }, { Text("المؤرشفة") })
            }
        } }
        if (rows.isEmpty()) item { EmptyState(if (archived) "لا توجد محادثات مؤرشفة" else "لا توجد محادثات", "تظهر هنا محادثات المهمات التي يملك هاتفك عضويتها.", Icons.Outlined.Forum) }
        items(rows, key = { it.taskId }) { row ->
            val unread = ChatReadStore.unread(context, row)
            Row(Modifier.fillMaxWidth().clickable { model.openChat(row.taskId) }.padding(horizontal = Spacing.lg, vertical = Spacing.md), verticalAlignment = Alignment.CenterVertically) {
                Avatar(state.titles[row.taskId] ?: row.reference, 44); Spacer(Modifier.width(Spacing.md))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { Text(state.titles[row.taskId] ?: row.reference, fontWeight = if (unread > 0) FontWeight.Bold else FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)); Text(GovTime.relative(row.lastAt), style = MaterialTheme.typography.labelSmall, color = if (unread > 0) c.success else c.textMuted) }
                    Row(verticalAlignment = Alignment.CenterVertically) { Text(row.reference, style = MaterialTheme.typography.bodySmall, color = c.textMuted, modifier = Modifier.weight(1f), maxLines = 1)
                        if (unread > 0) Box(Modifier.clip(CircleShape).background(c.success).padding(horizontal = 7.dp, vertical = 2.dp)) { Text(if (unread > 99) "99+" else "$unread", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold) } }
                }
            }
            HorizontalDivider(color = c.border, modifier = Modifier.padding(start = 72.dp))
        }
        item { Text("الرسائل مشفرة طرفياً. عداد غير المقروء مبني على تسلسل الحزم المحفوظة على الخادم.", style = MaterialTheme.typography.labelSmall, color = c.textMuted, modifier = Modifier.padding(Spacing.lg)) }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(state: AppState, model: TaskViewModel, chooseDocument: () -> Unit) {
    val c = LocalGov.current; val context = LocalContext.current; val clipboard = LocalClipboardManager.current
    val task = state.selectedTask ?: return
    var text by remember(task.id) { mutableStateOf("") }
    var replyTo by remember(task.id) { mutableStateOf<ChannelMessage?>(null) }
    var editing by remember(task.id) { mutableStateOf<ChannelMessage?>(null) }
    var menuFor by remember(task.id) { mutableStateOf<ChannelMessage?>(null) }
    var deleting by remember(task.id) { mutableStateOf<ChannelMessage?>(null) }
    val messages = state.messages.filter { it.type == "chat.message" }
    val listState = rememberLazyListState()
    val chatRow = state.chats.find { it.taskId == task.id }
    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) listState.animateScrollToItem(0)
        chatRow?.let { ChatReadStore.mark(context, task.id, it.lastSequence) }
        // A read event is sent only while this conversation is open and only if enabled on this phone.
        val latestIncoming = messages.lastOrNull { it.senderUser != null && it.senderUser != state.identity?.userId && !it.deleted }
        if (latestIncoming != null && ChatReadStore.readReceipts(context) && ChatReadStore.lastReported(context, task.id) != latestIncoming.id && !state.busy) {
            ChatReadStore.reported(context, task.id, latestIncoming.id); model.chatEvent("chat.read", latestIncoming.id)
        }
    }
    // The open conversation refreshes itself while visible; it never runs a second request while one is in flight.
    LaunchedEffect(task.id) {
        // Read the live state: the composable's parameter is a snapshot from when this effect started.
        while (true) { delay(8_000); if (!model.state.value.busy) model.loadChannel() }
    }
    // Voice notes: capture stays in memory; cancelling, leaving the screen or locking the app discards it.
    val recorder = remember(task.id) { gov.taskmgmt.app.core.audio.VoiceRecorder() }
    val voiceScope = rememberCoroutineScope()
    var recording by remember(task.id) { mutableStateOf(false) }
    var elapsed by remember(task.id) { mutableIntStateOf(0) }
    var voiceError by remember(task.id) { mutableStateOf<String?>(null) }
    DisposableEffect(task.id) { onDispose { recorder.abandon() } }
    fun beginVoice() {
        voiceError = null
        if (recorder.start(voiceScope)) { recording = true; elapsed = 0 } else voiceError = "الميكروفون غير متاح على هذا الجهاز."
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) beginVoice() else voiceError = "لم يُمنح إذن الميكروفون؛ لن يُسجل أي صوت."
    }
    fun finishVoice() {
        voiceScope.launch {
            val wav = recorder.stop(); recording = false
            if (wav != null) model.sendVoice(wav) else voiceError = "التسجيل قصير جداً."
        }
    }
    LaunchedEffect(recording) {
        while (recording) {
            delay(250); elapsed = recorder.elapsedSeconds
            if (elapsed >= gov.taskmgmt.app.core.audio.VoiceRecorder.MAX_SECONDS) finishVoice()
        }
    }
    val pinned = messages.lastOrNull { it.pinned }
    Scaffold(containerColor = c.background,
        topBar = { Column { BrandBar(state.busy, state.titles[task.id] ?: task.publicReference) { model.select(null) }
            Row(Modifier.fillMaxWidth().background(c.surface).padding(horizontal = Spacing.lg, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, null, tint = c.success, modifier = Modifier.size(14.dp)); Spacer(Modifier.width(4.dp)); Text("مشفرة طرفياً", color = c.success, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f)); IconButton(onClick = model::loadChannel, enabled = !state.busy) { Icon(Icons.Outlined.Sync, contentDescription = "مزامنة") }
            }
            pinned?.let { Row(Modifier.fillMaxWidth().background(GovPalette.Gold.copy(alpha = 0.15f)).padding(horizontal = Spacing.lg, vertical = Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.PushPin, null, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(6.dp)); Text(it.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall) } }
        } },
        bottomBar = {
            Column(Modifier.fillMaxWidth().background(c.surface).navigationBarsPadding().imePadding().padding(Spacing.sm)) {
                StateMessages(state.error, null)
                (editing ?: replyTo)?.let { target -> Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.sm)).background(c.surfaceMuted).padding(Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (editing != null) Icons.Outlined.Edit else Icons.Outlined.Reply, null, tint = c.primary, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(6.dp))
                    Text((if (editing != null) "تعديل: " else "رد على: ") + target.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    IconButton(onClick = { replyTo = null; if (editing != null) { editing = null; text = "" } }) { Icon(Icons.Outlined.Close, contentDescription = "إلغاء") }
                } }
                voiceError?.let { Banner(it, "warning") }
                if (recording) Row(Modifier.fillMaxWidth().padding(vertical = Spacing.xs), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { voiceScope.launch { recorder.abandon(); recording = false } }) { Icon(Icons.Outlined.Delete, contentDescription = "إلغاء التسجيل", tint = c.danger) }
                    Box(Modifier.size(10.dp).clip(CircleShape).background(c.danger)); Spacer(Modifier.width(Spacing.sm))
                    Text("تسجيل ${elapsed / 60}:${(elapsed % 60).toString().padStart(2, '0')} / 1:00", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                    FilledIconButton(onClick = { finishVoice() }, modifier = Modifier.size(48.dp)) { Icon(Icons.Outlined.Send, contentDescription = "إيقاف وإرسال الرسالة الصوتية") }
                } else Row(verticalAlignment = Alignment.Bottom) {
                    IconButton(onClick = chooseDocument, enabled = !state.busy && editing == null) { Icon(Icons.Outlined.AttachFile, contentDescription = "إرفاق صورة أو مستند") }
                    OutlinedTextField(text, { text = it }, placeholder = { Text("اكتب رسالة…") }, modifier = Modifier.weight(1f), maxLines = 5, shape = RoundedCornerShape(22.dp))
                    Spacer(Modifier.width(6.dp))
                    if (text.isBlank() && editing == null && replyTo == null) FilledIconButton(onClick = {
                        val granted = androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED
                        if (granted) beginVoice() else micPermission.launch(android.Manifest.permission.RECORD_AUDIO)
                    }, enabled = !state.busy, modifier = Modifier.size(48.dp)) { Icon(Icons.Outlined.Mic, contentDescription = "تسجيل رسالة صوتية") }
                    else FilledIconButton(onClick = {
                        val body = text.trim(); if (body.isEmpty()) return@FilledIconButton
                        val target = editing
                        if (target != null) { if (body != target.text) model.chatEvent("chat.edit", target.id, body); editing = null }
                        else { model.sendMessage(body, replyTo?.id); replyTo = null }
                        text = ""
                    }, enabled = !state.busy && text.isNotBlank(), modifier = Modifier.size(48.dp)) { Icon(if (editing != null) Icons.Outlined.Check else Icons.Outlined.Send, contentDescription = if (editing != null) "حفظ التعديل" else "إرسال") }
                }
            }
        }) { padding ->
        if (messages.isEmpty()) Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { EmptyState(if (state.busy) "جارٍ مزامنة الرسائل المشفرة…" else "لا توجد رسائل بعد", "تُشفر الرسائل على هذا الهاتف قبل إرسالها.", Icons.Outlined.ChatBubbleOutline) }
        else LazyColumn(Modifier.fillMaxSize().padding(padding), state = listState, reverseLayout = true, contentPadding = PaddingValues(Spacing.md), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val ordered = messages.reversed()
            items(ordered.size, key = { ordered[it].id }) { index ->
                val message = ordered[index]; val own = message.senderUser == null || message.senderUser == state.identity?.userId
                val older = ordered.getOrNull(index + 1)
                val newDay = older == null || GovTime.day(older.at) != GovTime.day(message.at)
                Column {
                    if (newDay && message.at != null) Box(Modifier.fillMaxWidth().padding(vertical = Spacing.sm), contentAlignment = Alignment.Center) {
                        Text(GovTime.day(message.at)?.let(GovTime::longDate) ?: "", style = MaterialTheme.typography.labelSmall, modifier = Modifier.clip(RoundedCornerShape(Radius.pill)).background(c.surface).padding(horizontal = 10.dp, vertical = 3.dp))
                    }
                    Bubble(message, own, state, onLong = { menuFor = message }, onOpen = { model.openFile(message.id) })
                }
            }
        }
    }
    menuFor?.let { message ->
        val own = message.senderUser == null || message.senderUser == state.identity?.userId
        ModalBottomSheet(onDismissRequest = { menuFor = null }) {
            Column(Modifier.padding(bottom = Spacing.xl)) {
                if (!message.deleted) {
                    SheetAction(Icons.Outlined.Reply, "رد") { replyTo = message; menuFor = null }
                    if (message.text.isNotBlank()) SheetAction(Icons.Outlined.ContentCopy, "نسخ") { clipboard.setText(AnnotatedString(message.text)); menuFor = null }
                    if (own && !message.hasAttachment && message.status != "queued") SheetAction(Icons.Outlined.Edit, "تعديل") { editing = message; replyTo = null; text = message.text; menuFor = null }
                    SheetAction(Icons.Outlined.PushPin, if (message.pinned) "إلغاء التثبيت" else "تثبيت") { model.chatEvent("chat.pin", message.id, pinned = !message.pinned); menuFor = null }
                    if (own) SheetAction(Icons.Outlined.Delete, "حذف للجميع", c.danger) { deleting = message; menuFor = null }
                }
            }
        }
    }
    deleting?.let { message -> AlertDialog(onDismissRequest = { deleting = null }, title = { Text("حذف الرسالة") },
        text = { Text("ستظهر الرسالة محذوفة لدى المشاركين على الأجهزة المتوافقة ويُسجل الحذف كحدث. لا يضمن ذلك محو النسخ السابقة على أجهزة المستلمين.") },
        confirmButton = { TextButton(onClick = { model.chatEvent("chat.delete", message.id); deleting = null }) { Text("حذف", color = c.danger) } }, dismissButton = { TextButton(onClick = { deleting = null }) { Text("تراجع") } }) }
}

@Composable
private fun SheetAction(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, tint: Color? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Spacing.xl, vertical = Spacing.md), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = tint ?: LocalGov.current.text); Spacer(Modifier.width(Spacing.lg)); Text(label, color = tint ?: LocalGov.current.text)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Bubble(message: ChannelMessage, own: Boolean, state: AppState, onLong: () -> Unit, onOpen: () -> Unit) {
    val c = LocalGov.current
    val shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomStart = if (own) 14.dp else 4.dp, bottomEnd = if (own) 4.dp else 14.dp)
    // RTL mirror of familiar messengers: incoming on the start (right), own on the end (left).
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (own) Arrangement.End else Arrangement.Start) {
        Column(Modifier.widthIn(max = 300.dp).clip(shape).background(if (own) c.bubbleOwn else c.bubbleOther).combinedClickable(onClick = { if (message.hasAttachment) onOpen() }, onLongClick = onLong).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!own) Text(message.senderUser?.let { state.names[it] } ?: "مشارك", style = MaterialTheme.typography.labelSmall, color = c.primary, fontWeight = FontWeight.Bold)
            message.replyTo?.let { target -> state.messages.find { it.id == target }?.let { quoted -> Text(if (quoted.deleted) "رسالة محذوفة" else quoted.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = c.textMuted,
                modifier = Modifier.clip(RoundedCornerShape(Radius.sm)).background(c.surfaceMuted).padding(6.dp)) } }
            when {
                message.deleted -> Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.Delete, null, tint = c.textMuted, modifier = Modifier.size(14.dp)); Spacer(Modifier.width(4.dp)); Text("حُذفت هذه الرسالة", fontStyle = FontStyle.Italic, color = c.textMuted) }
                else -> {
                    if (message.hasAttachment) Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.Description, null, tint = c.primary); Spacer(Modifier.width(6.dp)); Text("مرفق مشفر — اضغط للفتح داخل التطبيق", style = MaterialTheme.typography.bodySmall, color = c.primary) }
                    if (message.text.isNotBlank()) Text(message.text, color = c.text)
                    if (message.mentions.contains(state.identity?.userId)) Text("@ أشار إليك", style = MaterialTheme.typography.labelSmall, color = GovPalette.Sand, fontWeight = FontWeight.Bold)
                }
            }
            Row(Modifier.align(Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                if (message.pinned) Icon(Icons.Outlined.PushPin, contentDescription = "مثبتة", modifier = Modifier.size(12.dp), tint = c.textMuted)
                if (message.edited) Text("معدلة ", fontSize = 10.sp, fontStyle = FontStyle.Italic, color = c.textMuted)
                Text(GovTime.time(message.at), fontSize = 10.sp, color = c.textMuted)
                if (own) { Spacer(Modifier.width(3.dp)); DeliveryMark(message) }
            }
        }
    }
}

@Composable
private fun DeliveryMark(message: ChannelMessage) {
    val c = LocalGov.current
    val (icon, tint, label) = when {
        message.status in setOf("queued", "uncertain", "sending") -> Triple(Icons.Outlined.Schedule, c.warning, "قيد الإرسال")
        message.status == "blocked" -> Triple(Icons.Outlined.ErrorOutline, c.danger, "فشل الإرسال")
        message.readBy > 0 -> Triple(Icons.Outlined.DoneAll, c.primary, "مقروءة")
        message.status == "delivered" -> Triple(Icons.Outlined.DoneAll, c.textMuted, "مستلمة على جهاز مخول")
        else -> Triple(Icons.Outlined.Done, c.textMuted, "محفوظة على الخادم")
    }
    Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(14.dp))
}
