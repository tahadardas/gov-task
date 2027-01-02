package gov.taskmgmt.app.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

val phaseLabels = listOf("مسودة", "مسندة", "قيد التنفيذ", "للمراجعة", "مغلقة", "ملغاة")
val priorityLabels = listOf("", "عادية", "عالية", "عاجلة", "حرجة")

/** Status is always icon + text, never colour alone. */
@Composable
fun StatusChip(label: String, icon: ImageVector, fg: Color, bg: Color, modifier: Modifier = Modifier) {
    Row(modifier.clip(RoundedCornerShape(Radius.pill)).background(bg).padding(horizontal = 8.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = fg, modifier = Modifier.size(14.dp)); Spacer(Modifier.width(4.dp))
        Text(label, color = fg, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
fun PhaseChip(phase: Int) {
    val c = LocalGov.current
    val (icon, fg, bg) = when (phase) {
        0 -> Triple(Icons.Outlined.EditNote, c.info, c.infoSoft); 1 -> Triple(Icons.Outlined.Send, c.warning, c.warningSoft)
        2 -> Triple(Icons.Outlined.PlayCircleOutline, c.primary, c.successSoft); 3 -> Triple(Icons.Outlined.HourglassTop, c.warning, c.warningSoft)
        4 -> Triple(Icons.Outlined.CheckCircleOutline, c.success, c.successSoft); else -> Triple(Icons.Outlined.Block, c.textMuted, c.surfaceMuted)
    }
    StatusChip(phaseLabels.getOrElse(phase) { "غير معروفة" }, icon, fg, bg)
}

@Composable
fun PriorityChip(priority: Int) {
    val c = LocalGov.current
    when {
        priority >= 3 -> StatusChip(priorityLabels[priority.coerceAtMost(4)], if (priority >= 4) Icons.Outlined.Warning else Icons.Outlined.Flag, c.danger, c.dangerSoft,
            Modifier.semantics { contentDescription = "أولوية ${priorityLabels[priority.coerceAtMost(4)]}، مستقلة عن مرحلة المهمة" })
        priority == 2 -> StatusChip(priorityLabels[2], Icons.Outlined.Flag, c.warning, c.warningSoft)
        else -> StatusChip(priorityLabels.getOrElse(priority) { "" }, Icons.Outlined.OutlinedFlag, c.textMuted, c.surfaceMuted)
    }
}

@Composable
fun GovCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = LocalGov.current
    val shape = RoundedCornerShape(Radius.lg)
    Column(modifier.fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.border, shape)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(Spacing.lg),
        verticalArrangement = Arrangement.spacedBy(Spacing.sm), content = content)
}

@Composable
fun SectionHeader(title: String, action: String? = null, onAction: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(top = Spacing.sm), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
        if (action != null && onAction != null) TextButton(onClick = onAction) { Text(action) }
    }
}

@Composable
fun StatCard(label: String, value: String, icon: ImageVector, fg: Color, bg: Color, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    val c = LocalGov.current; val shape = RoundedCornerShape(Radius.lg)
    Column(modifier.clip(shape).background(c.surface).border(1.dp, c.border, shape).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(Spacing.lg).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(Radius.md)).background(bg), contentAlignment = Alignment.Center) { Icon(icon, null, tint = fg) }
        Text(value, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = c.text)
        Text(label, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun EmptyState(title: String, body: String? = null, icon: ImageVector = Icons.Outlined.Inbox) {
    val c = LocalGov.current
    Column(Modifier.fillMaxWidth().padding(vertical = Spacing.xl), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Spacing.sm)) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(c.surfaceMuted), contentAlignment = Alignment.Center) { Icon(icon, null, tint = c.primary) }
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        if (body != null) Text(body, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
    }
}

@Composable
fun Avatar(name: String, size: Int = 36) {
    val initials = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.let { parts -> if (parts.size > 1) "${parts[0].first()}${parts[1].first()}" else parts.firstOrNull()?.take(2) ?: "؟" }
    Box(Modifier.size(size.dp).clip(CircleShape).background(GovPalette.Gold.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) {
        Text(initials, fontWeight = FontWeight.ExtraBold, color = GovPalette.Forest, fontSize = (size / 2.6).sp)
    }
}

@Composable
fun Banner(text: String, tone: String = "info", icon: ImageVector = Icons.Outlined.Info) {
    val c = LocalGov.current
    val (fg, bg) = when (tone) { "danger" -> c.danger to c.dangerSoft; "warning" -> c.warning to c.warningSoft; "success" -> c.success to c.successSoft; else -> c.info to c.infoSoft }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.md)).background(bg).padding(Spacing.md), verticalAlignment = Alignment.Top) {
        Icon(icon, null, tint = fg, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(Spacing.sm)); Text(text, color = c.text, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun SkeletonBlock(height: Int = 72) {
    val c = LocalGov.current
    Box(Modifier.fillMaxWidth().height(height.dp).clip(RoundedCornerShape(Radius.lg)).background(c.surfaceMuted))
}
