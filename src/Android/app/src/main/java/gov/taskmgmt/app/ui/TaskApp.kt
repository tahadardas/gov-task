package gov.taskmgmt.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import gov.taskmgmt.app.R
import gov.taskmgmt.app.core.designsystem.*
import gov.taskmgmt.app.feature.auth.LockScreen
import gov.taskmgmt.app.feature.auth.LoginScreen
import gov.taskmgmt.app.feature.calendar.CalendarScreen
import gov.taskmgmt.app.feature.chat.ChatListScreen
import gov.taskmgmt.app.feature.chat.ChatScreen
import gov.taskmgmt.app.feature.chat.ChatReadStore
import gov.taskmgmt.app.feature.dashboard.DashboardScreen
import gov.taskmgmt.app.feature.more.MoreScreen
import gov.taskmgmt.app.feature.tasks.TaskDetailScreen
import gov.taskmgmt.app.feature.tasks.TasksScreen
import gov.taskmgmt.app.navigation.AppTab
import gov.taskmgmt.app.viewmodel.TaskViewModel

/** Thin router: every screen lives in its feature package; crypto/network stay in the ViewModel and repository. */
@Composable
fun TaskApp(model: TaskViewModel, requestUnlock: () -> Unit, confirmCredential: () -> Unit, chooseDocument: () -> Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var themeMode by remember { mutableStateOf(ThemePreference.read(context)) }
    var taskFilter by rememberSaveable { mutableStateOf("all") }
    GovTheme(themeMode) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            val c = LocalGov.current
            val chatOpen = state.selectedTask != null && state.channel == "CHAT" && state.tab == AppTab.Messages
            BackHandler(enabled = state.preview != null || state.selectedTask != null || state.tab != AppTab.Home) {
                when { state.preview != null -> model.closePreview(); state.selectedTask != null -> model.select(null); else -> model.tab(AppTab.Home) }
            }
            when {
                state.locked -> LockScreen(state, requestUnlock, confirmCredential)
                !state.signedIn -> LoginScreen(state, model)
                state.preview != null -> Surface(Modifier.fillMaxSize(), color = c.background) { Column(Modifier.fillMaxSize().statusBarsPadding().padding(Spacing.lg)) { PrivatePreview(state.preview!!.first, state.preview!!.second, model::closePreview) } }
                chatOpen -> ChatScreen(state, model, chooseDocument)
                else -> Scaffold(
                    containerColor = c.background,
                    topBar = { BrandBar(state.busy) },
                    bottomBar = {
                        NavigationBar(containerColor = c.surface) {
                            AppTab.entries.forEach { tab ->
                                val unread = if (tab == AppTab.Messages) state.chats.count { ChatReadStore.unread(context, it) > 0 } else 0
                                NavigationBarItem(selected = state.tab == tab, onClick = { model.tab(tab) },
                                    icon = { BadgedBox(badge = { if (unread > 0) Badge { Text("$unread") } }) { Icon(when (tab) {
                                        AppTab.Home -> Icons.Outlined.Home; AppTab.Tasks -> Icons.Outlined.TaskAlt; AppTab.Calendar -> Icons.Outlined.CalendarMonth
                                        AppTab.Messages -> Icons.Outlined.ChatBubbleOutline; AppTab.More -> Icons.Outlined.Menu
                                    }, contentDescription = null) } },
                                    label = { Text(stringResource(tab.titleRes)) },
                                    colors = NavigationBarItemDefaults.colors(selectedIconColor = c.primary, selectedTextColor = c.primary, indicatorColor = c.successSoft))
                            }
                        }
                    },
                ) { padding ->
                    Box(Modifier.fillMaxSize().padding(padding)) {
                        when {
                            state.selectedTask != null -> TaskDetailScreen(state.selectedTask!!, state, model, chooseDocument)
                            state.tab == AppTab.Home -> DashboardScreen(state, model, onFilter = { taskFilter = it; model.tab(AppTab.Tasks) })
                            state.tab == AppTab.Tasks -> TasksScreen(state, model, taskFilter) { taskFilter = it }
                            state.tab == AppTab.Calendar -> CalendarScreen(state, model)
                            state.tab == AppTab.Messages -> ChatListScreen(state, model)
                            else -> MoreScreen(state, model, themeMode) { mode -> ThemePreference.write(context, mode); themeMode = mode }
                        }
                    }
                }
            }
        }
    }
}

/** Fixed government chrome: forest bar with the gold eagle, independent of the light/dark surface theme. */
@Composable
fun BrandBar(busy: Boolean, title: String? = null, onBack: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().background(GovPalette.Forest).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = Spacing.lg, vertical = Spacing.md), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.Outlined.ArrowForward, contentDescription = "رجوع", tint = Color.White) }
            else Image(painterResource(R.drawable.eagle_gold), contentDescription = "شعار الجمهورية العربية السورية", modifier = Modifier.size(34.dp))
            Spacer(Modifier.width(Spacing.md))
            Column(Modifier.weight(1f)) {
                Text(title ?: stringResource(R.string.app_name), color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 1)
                if (title == null) Text("إدارة المهمات الحكومية", color = GovPalette.Gold, style = MaterialTheme.typography.labelSmall)
            }
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp), color = GovPalette.Gold, trackColor = GovPalette.Emerald)
    }
}

@Composable
fun StateMessages(error: String?, notice: String?) {
    error?.let { Banner(it, "danger", Icons.Outlined.ErrorOutline) }
    notice?.let { Banner(it, "info") }
}
