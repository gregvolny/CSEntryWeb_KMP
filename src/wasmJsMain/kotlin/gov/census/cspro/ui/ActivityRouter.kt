package gov.census.cspro.ui

import gov.census.cspro.platform.CSEntryRuntime
import kotlinx.browser.window

// The history of the browser, as this page uses it. The page has at most two entries of its own: the one
// that it was opened with ("base") and one above it ("top").
private fun jsPushHistoryEntry(kind: String, route: String): Unit =
    js("{ window.history.pushState({ csentry: kind }, '', '#' + route); }")

private fun jsReplaceHistoryEntry(kind: String, route: String): Unit =
    js("{ window.history.replaceState({ csentry: kind }, '', '#' + route); }")

private fun jsHistoryEntryKind(): String = js("String((window.history.state && window.history.state.csentry) || '')")

private fun jsNow(): Double = js("performance.now()")

/**
 * Shows one screen at a time and keeps the way back to the screens that led to it.
 *
 * The screens are named as the Android CSEntry names its activities. A screen of an application
 * (the case list, the entry form) can only be reached from the screen before it, which names the
 * application; the page therefore always starts with the list of applications, whatever its address says.
 *
 * The Back button of the browser is the Back button of the screen that is shown ([BaseActivity.onBackPressed]):
 * the entry form closes its case first, the case list closes its application, and a dialog of the engine
 * that is open is dismissed before anything else. To make that possible, every screen but the first one is
 * shown on the "top" entry of the browser's history, so that Back leads to the "base" entry of this page and
 * not away from it. The list of applications is shown on the "base" entry: Back leaves the page there.
 */
object ActivityRouter {

    const val APPLICATIONS = "ApplicationsListActivity"
    const val CASES = "CaseListActivity"
    const val ENTRY = "EntryActivity"
    const val NON_ENTRY_APPLICATION = "NonEntryApplicationActivity"
    const val SETTINGS = "SettingsActivity"

    private const val BASE_ENTRY = "base"
    private const val TOP_ENTRY = "top"

    private class Screen(val route: String, val extras: Map<String, Any>?)

    private val stack = mutableListOf<Screen>()
    private var currentActivity: BaseActivity? = null

    // The time, in milliseconds, in which the browser is expected to have carried out a step back that the
    // page asked for. The browser carries out steps in the order in which they were asked for, so the first
    // move to the "base" entry in this time is the page's own, and the time ends with it: a Back button that
    // is pressed afterwards is never taken for it. The time is long because a browser that is busy can take
    // a second or more; it only matters if the page's step never comes about, which then costs the user one
    // press of Back.
    private const val OWN_STEP_BACK_TIME = 3000.0

    /** The browser is on the entry above the one that the page was opened with. */
    private var onTopEntry = false

    /** Until when ([jsNow]) a move to the "base" entry is the page's own step back, not the Back button. */
    private var ownStepBackUntil = 0.0

    private val currentRoute: String get() = stack.lastOrNull()?.route ?: APPLICATIONS

    /** Shows the list of applications and starts to follow the Back button of the browser. */
    fun initialize() {
        // a page that is loaded again is on the entry that it was on
        onTopEntry = jsHistoryEntryKind() == TOP_ENTRY

        window.addEventListener("popstate", { historyMoved() })

        navigateTo(APPLICATIONS)
    }

    /**
     * Shows a screen. The list of applications is the start of every way; a screen that is on the way back
     * already is gone back to, with the extras that are given now.
     */
    fun navigateTo(activityClass: String, extras: Map<String, Any>? = null) {
        val known = stack.indexOfFirst { it.route == activityClass }

        when {
            activityClass == APPLICATIONS -> stack.clear()
            known >= 0 -> while (stack.size > known) stack.removeLast()
        }

        stack.add(Screen(activityClass, extras))
        showCurrent()
    }

    /** Shows the screen that led to the one that is shown: the list of applications when there is none. */
    fun goBack() {
        if (stack.size > 1) {
            stack.removeLast()
            showCurrent()
        } else {
            navigateTo(APPLICATIONS)
        }
    }

    private fun showCurrent() {
        currentActivity?.let {
            currentActivity = null
            it.onPause()
            it.onDestroy()
        }

        var screen = stack.last()
        var activity = createActivity(screen)

        if (activity == null) {
            println("[ActivityRouter] '${screen.route}' cannot be shown; showing the applications.")
            stack.clear()
            screen = Screen(APPLICATIONS, null)
            stack.add(screen)
            activity = ApplicationsListActivity()
        }

        showInHistory(screen.route)

        currentActivity = activity
        activity.setExtras(screen.extras)
        activity.onCreate()
        activity.onStart()
        activity.onResume()
    }

    private fun createActivity(screen: Screen): BaseActivity? {
        // the screens of an application need to know which one
        val namesApplication = !(screen.extras?.get(EntryActivity.EXTRA_FILENAME) as? String).isNullOrEmpty()

        return when (screen.route) {
            APPLICATIONS -> ApplicationsListActivity()
            SETTINGS -> SettingsActivity()
            CASES -> if (namesApplication) CaseListActivity() else null
            ENTRY -> if (namesApplication) EntryActivity() else null
            NON_ENTRY_APPLICATION -> if (namesApplication) NonEntryApplicationActivity() else null
            else -> null
        }
    }

    // Puts the screen in the history of the browser, with its name as the address.
    private fun showInHistory(route: String) {
        when {
            // The list of applications is where the entry that the page was opened with leads. Coming from
            // a screen of an application, the browser is on the entry above: it is left, so that Back
            // leaves the page from the list. historyMoved is told when the browser has done so.
            route == APPLICATIONS ->
                if (onTopEntry) {
                    jsReplaceHistoryEntry(TOP_ENTRY, route)
                    ownStepBackUntil = jsNow() + OWN_STEP_BACK_TIME
                    window.history.back()
                } else {
                    jsReplaceHistoryEntry(BASE_ENTRY, route)
                }

            onTopEntry -> jsReplaceHistoryEntry(TOP_ENTRY, route)

            else -> {
                jsPushHistoryEntry(TOP_ENTRY, route)
                onTopEntry = true
            }
        }
    }

    // The user went through the history of the browser (Back, Forward), or changed the address.
    private fun historyMoved() {
        when (jsHistoryEntryKind()) {
            // forward again, to the entry above: the screen that is shown stays
            TOP_ENTRY -> {
                onTopEntry = true
                jsReplaceHistoryEntry(TOP_ENTRY, currentRoute)
            }

            BASE_ENTRY -> {
                onTopEntry = false

                if (jsNow() < ownStepBackUntil) {
                    // the page's own step back (showInHistory); a screen that came up in the meantime is
                    // shown on the entry above, as every screen but the first one is
                    ownStepBackUntil = 0.0

                    if (stack.size > 1) {
                        jsPushHistoryEntry(TOP_ENTRY, currentRoute)
                        onTopEntry = true
                    } else {
                        jsReplaceHistoryEntry(BASE_ENTRY, currentRoute)
                    }
                } else {
                    backPressed()
                }
            }

            // an address that was typed: a new entry, which becomes the entry above
            else -> {
                onTopEntry = true

                val typed = window.location.hash.removePrefix("#")
                val reachable = typed == APPLICATIONS || typed == SETTINGS

                if (reachable && typed != currentRoute && currentActivity?.onBackPressed() != false) {
                    navigateTo(typed)
                } else {
                    jsReplaceHistoryEntry(TOP_ENTRY, currentRoute)
                }
            }
        }
    }

    private fun backPressed() {
        if (stack.size <= 1) {
            // on the list of applications; the next Back leaves the page
            jsReplaceHistoryEntry(BASE_ENTRY, currentRoute)
            return
        }

        when {
            // a dialog of the engine is open: Back dismisses it, and the screen stays
            CSEntryRuntime.dismissTopDialog() -> stayOnTopEntry()

            currentActivity?.onBackPressed() != false -> goBack()

            // the screen stays until it has done what leaving takes, and then leaves by itself
            else -> stayOnTopEntry()
        }
    }

    private fun stayOnTopEntry() {
        jsPushHistoryEntry(TOP_ENTRY, currentRoute)
        onTopEntry = true
    }
}
