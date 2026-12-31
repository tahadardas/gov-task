package gov.taskmgmt.app

import android.app.KeyguardManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.launch
import android.net.Uri
import gov.taskmgmt.app.data.TaskRepository
import gov.taskmgmt.app.data.SessionStore
import gov.taskmgmt.app.ui.TaskApp
import gov.taskmgmt.app.viewmodel.TaskViewModel

class MainActivity : FragmentActivity() {
    private lateinit var model: TaskViewModel
    private var prompt: BiometricPrompt? = null
    private data class Import(val task: String, val channel: String, val expense: String?, val uri: Uri? = null)
    private var pendingImport: Import? = null
    private val documentResult = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        pendingImport = if (uri == null) null else pendingImport?.copy(uri = uri)
        if (::model.isInitialized) deliverImport()
    }
    private val credentialResult = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == RESULT_OK) authenticated() else model.unlockError()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        model = ViewModelProvider(this, TaskViewModel.Factory(TaskRepository(SessionStore(applicationContext))))[TaskViewModel::class.java]
        setContent { TaskApp(model, ::requestUnlock, ::confirmCredential, ::chooseDocument) }
        lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { model.state.collect { state ->
            if (state.signedIn && !state.locked && !state.busy) deliverImport()
        } } }
    }

    override fun onStart() { super.onStart(); if (::model.isInitialized) model.prepare() }
    override fun onStop() {
        // Clear task/identity state before entering the background, including configuration changes.
        if (::model.isInitialized) model.lock()
        prompt?.cancelAuthentication()
        super.onStop()
    }
    override fun onUserInteraction() { super.onUserInteraction(); if (::model.isInitialized) model.touch() }
    private fun chooseDocument() {
        val state = model.state.value
        if (state.locked || state.busy || state.selectedTask == null) return
        pendingImport = Import(state.selectedTask.id, state.channel, state.invoiceExpenseId)
        // Only explicit document import. Returning from this external picker requires app unlock again.
        documentResult.launch(arrayOf("image/png", "image/jpeg", "image/webp", "application/pdf"))
    }
    private fun deliverImport() {
        val state = model.state.value; val pending = pendingImport
        if (pending?.uri != null && state.signedIn && !state.locked && !state.busy) {
            pendingImport = null; model.importFile(pending.task, pending.channel, pending.expense, pending.uri)
        }
    }
    private fun authenticated() {
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) && model.state.value.locked) model.unlock()
    }

    private fun requestUnlock() {
        if (!model.state.value.locked) return
        val authenticators = if (Build.VERSION.SDK_INT >= 30)
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        else BiometricManager.Authenticators.BIOMETRIC_STRONG
        if (BiometricManager.from(this).canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) {
            confirmCredential()
            return
        }
        prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { authenticated() }
            override fun onAuthenticationError(code: Int, message: CharSequence) {
                if (code == BiometricPrompt.ERROR_NEGATIVE_BUTTON && Build.VERSION.SDK_INT < 30) confirmCredential()
                else model.unlockError()
            }
        })
        val info = BiometricPrompt.PromptInfo.Builder().setTitle("فتح منظومة المهمات")
            .setSubtitle("تحقق من هويتك لفتح الجلسة المحلية")
            .setAllowedAuthenticators(authenticators)
        if (Build.VERSION.SDK_INT < 30) info.setNegativeButtonText("استخدام رمز الجهاز")
        prompt?.authenticate(info.build())
    }

    @Suppress("DEPRECATION")
    private fun confirmCredential() {
        if (!model.state.value.locked) return
        val manager = getSystemService(KeyguardManager::class.java)
        val intent = manager.createConfirmDeviceCredentialIntent("فتح منظومة المهمات", "تحقق من هويتك لفتح الجلسة")
        if (!manager.isDeviceSecure || intent == null) model.unlockError()
        else credentialResult.launch(intent)
    }
}
