package gov.taskmgmt.app.navigation

import androidx.annotation.StringRes
import gov.taskmgmt.app.R

enum class AppTab(@param:StringRes @get:StringRes val titleRes: Int) {
    Home(R.string.tab_home), Tasks(R.string.tab_tasks), Calendar(R.string.tab_calendar),
    Messages(R.string.tab_messages), Account(R.string.tab_account)
}
