package gov.taskmgmt.app

import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.core.app.ActivityScenario
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import android.view.WindowManager
import gov.taskmgmt.app.data.Session
import gov.taskmgmt.app.data.SessionStore
import gov.taskmgmt.app.data.TaskRepository
import gov.taskmgmt.app.network.Identity
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.viewmodel.AppState
import gov.taskmgmt.app.viewmodel.TaskViewModel
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.*
import org.junit.Test

class AppLockTest {
    @Test fun activityBackgroundLocksAndKeepsSecureWindow() {
        val store = SessionStore(InstrumentationRegistry.getInstrumentation().targetContext)
        try {
            store.save(Session("https://tasks.example/api/v1", "test-token", Instant.now().plusSeconds(900).toString()))
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val model = ViewModelProvider(activity)[TaskViewModel::class.java]
                    assertTrue(model.state.value.locked)
                    assertTrue(activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
                    val field = TaskViewModel::class.java.getDeclaredField("mutable").apply { isAccessible = true }
                    @Suppress("UNCHECKED_CAST")
                    val state = field.get(model) as MutableStateFlow<AppState>
                    state.value = state.value.copy(locked = false, identity = Identity("private-user", "device", "session", "staff"))
                }
                scenario.moveToState(Lifecycle.State.CREATED)
                scenario.moveToState(Lifecycle.State.RESUMED)
                scenario.onActivity { activity ->
                    val model = ViewModelProvider(activity)[TaskViewModel::class.java]
                    assertTrue(model.state.value.locked)
                    assertNull(model.state.value.identity)
                    assertTrue(model.state.value.tasks.isEmpty())
                }
            }
        } finally { store.clear() }
    }

    @Test fun idleTimeoutLocksAndClearsCache() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val store = SessionStore(instrumentation.targetContext)
        val completed = CountDownLatch(1)
        lateinit var model: TaskViewModel
        try {
            instrumentation.runOnMainSync {
                model = TaskViewModel(TaskRepository(store), idleTimeoutMillis = 35L)
                val field = TaskViewModel::class.java.getDeclaredField("mutable").apply { isAccessible = true }
                @Suppress("UNCHECKED_CAST")
                val state = field.get(model) as MutableStateFlow<AppState>
                state.value = state.value.copy(signedIn = true, locked = false,
                    identity = Identity("private-user", "device", "session", "staff"))
                CoroutineScope(Dispatchers.Main).launch { model.state.first { it.locked }; completed.countDown() }
                model.touch()
            }
            assertTrue("Idle timer must lock without network or user input", completed.await(5, TimeUnit.SECONDS))
            assertNull(model.state.value.identity)
            assertTrue(model.state.value.tasks.isEmpty())
        } finally { instrumentation.runOnMainSync { model.lock() }; store.clear() }
    }

    @Test fun restoredSessionStartsLockedAndBackgroundPurgesSensitiveState() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val store = SessionStore(instrumentation.targetContext)
        try {
            store.save(Session("https://tasks.example/api/v1", "test-token", Instant.now().plusSeconds(900).toString()))
            instrumentation.runOnMainSync {
                val model = TaskViewModel(TaskRepository(store))
                assertTrue(model.state.value.locked)
                assertTrue(model.state.value.signedIn)
                assertNull(model.state.value.identity)
                assertTrue(model.state.value.tasks.isEmpty())
                // Seed UI cache without any network/mock API to test actual purge behavior.
                val field = TaskViewModel::class.java.getDeclaredField("mutable").apply { isAccessible = true }
                @Suppress("UNCHECKED_CAST")
                val state = field.get(model) as MutableStateFlow<AppState>
                val task = TaskItem("f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16", "PRIVATE", 1, 3, "2026-12-31T13:00:00Z", 1)
                state.value = state.value.copy(locked = false, identity = Identity("private-user", "device", "session", "staff"), tasks = listOf(task), selectedTask = task)
                model.lock()
                assertTrue(model.state.value.locked)
                assertTrue(model.state.value.tasks.isEmpty())
                assertNull(model.state.value.identity)
                assertNull(model.state.value.selectedTask)
                assertNull(model.state.value.nextCursor)
                model.select(task)
                model.refresh()
                model.acknowledge(task)
                assertNull(model.state.value.selectedTask)
                assertFalse(model.state.value.busy)
                assertTrue(store.hasSession())
            }
        } finally { store.clear() }
    }
}
