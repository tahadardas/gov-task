package gov.taskmgmt.app.network

import gov.taskmgmt.app.data.ContentRecovery
import org.junit.Assert.*
import org.junit.Test

class ContentRecoveryContextTest {
    @Test fun archiveAndFreshDeviceHistoryHaveDifferentExplicitAad() {
        val archive = ContentRecovery.aad("org", "user", "archive").toString(Charsets.UTF_8)
        assertEquals("[\"gov.taskmgmt.content-recovery\",1,\"org\",\"user\",\"archive\"]", archive)
        val history = ContentRecovery.historyAad("org", "user", "new-device", "archive").toString(Charsets.UTF_8)
        assertEquals("[\"gov.taskmgmt.content-recovery.history\",1,\"org\",\"user\",\"new-device\",\"archive\"]", history)
        assertNotEquals(history, ContentRecovery.historyAad("org", "user", "old-device", "archive").toString(Charsets.UTF_8))
        assertNotEquals(archive, ContentRecovery.aad("org", "other-user", "archive").toString(Charsets.UTF_8))
    }
}
