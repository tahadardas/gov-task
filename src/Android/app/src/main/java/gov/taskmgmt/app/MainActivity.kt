package gov.taskmgmt.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Forest = Color(0xFF002623)
private val Green = Color(0xFF428177)
private val Gold = Color(0xFFB9A779)
private val Ivory = Color(0xFFEDEBE0)
private val Red = Color(0xFF6B1F2A)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) { super.onCreate(savedInstanceState); setContent { TaskApp() } }
}

private data class Task(val title: String, val assignee: String, val due: String, val status: String, val urgent: Boolean)

@Composable
private fun TaskApp() {
    var selected by remember { mutableStateOf(0) }
    val tasks = remember { listOf(Task("متابعة طلب علاج", "أحمد علي", "14:00", "قيد التنفيذ", true), Task("استكمال وثائق الطلب", "سارة عمر", "15:30", "بانتظار الرد", false), Task("إرفاق إيصال النقل", "ريم حسن", "16:00", "قيد التنفيذ", false)) }
    MaterialTheme(colorScheme = lightColorScheme(primary = Forest, background = Ivory, surface = Color.White)) {
        Scaffold(containerColor = Ivory, topBar = { AppTopBar() }, bottomBar = { NavigationBar(containerColor = Color.White, modifier = Modifier.navigationBarsPadding()) { listOf("الرئيسية", "مهماتي", "التقويم", "المحادثات", "المزيد").forEachIndexed { index, label -> NavigationBarItem(selected = selected == index, onClick = { selected = index }, icon = { Icon(if (index == 0) Icons.Outlined.Home else if (index == 2) Icons.Outlined.CalendarMonth else Icons.Outlined.TaskAlt, null) }, label = { Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold) }) } } }) { padding ->
            LazyColumn(modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                item { Spacer(Modifier.height(8.dp)); Text("صباح الخير، أحمد", fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, color = Forest, textAlign = TextAlign.Right, modifier = Modifier.fillMaxWidth()); Text("الخميس، 31 كانون الأول 2026", fontSize = 17.sp, color = Color.DarkGray, textAlign = TextAlign.Right, modifier = Modifier.fillMaxWidth()) }
                item { AwaitingCard() }
                item { Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) { Text("مهام اليوم", fontSize = 29.sp, fontWeight = FontWeight.ExtraBold, color = Forest); Icon(Icons.Outlined.Menu, null, tint = Color.Gray) } }
                items(tasks) { task -> TaskRow(task) }
                item { Spacer(Modifier.height(18.dp)) }
            }
        }
    }
}

@Composable private fun AppTopBar() { Row(modifier = Modifier.fillMaxWidth().background(Forest).padding(horizontal = 18.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Outlined.TaskAlt, null, tint = Gold, modifier = Modifier.size(38.dp)); Spacer(Modifier.width(10.dp)); Text("منظومة المهمات", color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f)); IconButton(onClick = {}) { Icon(Icons.Outlined.Search, null, tint = Color.White) }; IconButton(onClick = {}) { Icon(Icons.Outlined.NotificationsNone, null, tint = Color.White) } } }
@Composable private fun AwaitingCard() { Card(shape = RoundedCornerShape(15.dp), colors = CardDefaults.cardColors(containerColor = Color.White), elevation = CardDefaults.cardElevation(1.dp), modifier = Modifier.fillMaxWidth()) { Column(modifier = Modifier.padding(19.dp), horizontalAlignment = Alignment.End) { Text("بانتظار استلامك", color = Gold, fontWeight = FontWeight.Bold, fontSize = 19.sp); Text("حجز موعد قنصلي", color = Forest, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp); Text("الاستحقاق غداً، 11:00", color = Color.DarkGray, fontSize = 17.sp); Spacer(Modifier.height(14.dp)); Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { Button(onClick = {}, colors = ButtonDefaults.buttonColors(containerColor = Forest), modifier = Modifier.weight(1f)) { Icon(Icons.Outlined.CheckCircle, null); Spacer(Modifier.width(7.dp)); Text("تأكيد الاستلام", fontWeight = FontWeight.Bold) }; Button(onClick = {}, colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color.DarkGray), modifier = Modifier.weight(.6f)) { Text("التفاصيل", fontWeight = FontWeight.Bold) } } } } }
@Composable private fun TaskRow(task: Task) { Card(shape = RoundedCornerShape(12.dp), colors = CardDefaults.cardColors(containerColor = Color.White), modifier = Modifier.fillMaxWidth().clickable {}) { Row(modifier = Modifier.fillMaxWidth().padding(15.dp), verticalAlignment = Alignment.CenterVertically) { Icon(if (task.urgent) Icons.Outlined.WarningAmber else Icons.Outlined.TaskAlt, null, tint = if (task.urgent) Red else Green, modifier = Modifier.size(30.dp)); Spacer(Modifier.width(12.dp)); Column(modifier = Modifier.weight(1f), horizontalAlignment = Alignment.End) { Text(task.title, color = Forest, fontSize = 19.sp, fontWeight = FontWeight.Bold); Text("${task.due}  •  ${task.assignee}", color = Color.DarkGray, fontSize = 14.sp) }; Text(task.status, color = if (task.urgent) Red else Green, fontWeight = FontWeight.Bold, fontSize = 13.sp) } } }
