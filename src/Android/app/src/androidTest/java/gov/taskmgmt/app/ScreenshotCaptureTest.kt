package gov.taskmgmt.app

import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.Session
import gov.taskmgmt.app.data.SessionStore
import java.time.Instant
import org.junit.Assert.assertTrue
import org.junit.Test

/** Explicit opt-in host-emulator screenshot run; disposable local state, no network or real data. */
class ScreenshotCaptureTest {
    @Test fun showLoginAndLockedSessionForHostCapture() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val store = SessionStore(instrumentation.targetContext)
        fun captureStage(stage: String) {
            instrumentation.waitForIdleSync()
            // Give the actual Compose display time to render and the host five seconds to capture it.
            SystemClock.sleep(1000)
            instrumentation.sendStatus(0, Bundle().apply { putString("stream", "CAPTURE_READY_$stage\n") })
            SystemClock.sleep(5000)
        }
        try {
            store.clear()
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { assertTrue(it.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0) }
                captureStage("LOGIN")
            }
            store.save(Session("https://tasks.example/api/v1", "disposable-screenshot-token", Instant.now().plusSeconds(900).toString()))
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { assertTrue(it.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0) }
                captureStage("LOCKED")
            }
        } finally { store.clear() }
    }
}
