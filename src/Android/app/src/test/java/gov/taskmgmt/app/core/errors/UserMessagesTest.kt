package gov.taskmgmt.app.core.errors

import gov.taskmgmt.app.network.ApiException
import java.io.IOException
import javax.net.ssl.SSLException
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UserMessagesTest {
    private val arabic = Regex("[\\u0600-\\u06FF]")

    @Test fun everyUserFacingMessageIsArabicAndHidesTechnicalDetail() {
        val messages = listOf(
            userMessage(ApiException(401)), userMessage(ApiException(403)), userMessage(ApiException(409)), userMessage(ApiException(429)),
            userMessage(ApiException(503)), userMessage(ApiException(418)),
            userMessage(SSLException("handshake")), userMessage(IOException("socket")),
            userMessage(IllegalArgumentException("Fingerprint confirmation mismatch.")), userMessage(IllegalStateException("boom")),
        )
        messages.forEach { message ->
            assertTrue(message, arabic.containsMatchIn(message))
            assertFalse(message, message.contains("HTTP"))
            assertFalse(message, Regex("[A-Za-z]{4,}").containsMatchIn(message))
        }
    }

    @Test fun sessionExpiryAndRateLimitAreActionable() {
        assertTrue(userMessage(ApiException(401)).contains("سجّل الدخول"))
        assertTrue(userMessage(ApiException(429)).contains("انتظر"))
    }
}
