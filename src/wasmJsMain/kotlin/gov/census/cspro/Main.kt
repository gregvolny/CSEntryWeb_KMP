package gov.census.cspro

import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.ui.ActivityRouter
import gov.census.cspro.ui.add
import gov.census.cspro.ui.button
import gov.census.cspro.ui.clear
import gov.census.cspro.ui.div
import gov.census.cspro.ui.heading
import gov.census.cspro.ui.paragraph
import gov.census.cspro.ui.span
import gov.census.cspro.util.describeForLog
import kotlinx.browser.document
import kotlinx.browser.window
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import org.w3c.dom.HTMLElement

// CSEntry for the web: the screens of CSEntry, written in Kotlin and compiled to WebAssembly, on top of the
// CSPro engine, which is CSPro's own C++ compiled to WebAssembly.
//
// The page (public/index.html) loads the engine with wasm/csentryKMP-loader.js and then this program. The
// program waits for the engine and shows the list of applications; from there on the screens take turns
// (ui/ActivityRouter.kt).

private val mainScope = MainScope()

fun main() {
    mainScope.launch {
        try {
            start()
        } catch (e: Throwable) {
            println("[CSEntry] CSEntry could not start: ${e.describeForLog()}")
            showFailure(e.message ?: e.toString())
        }
    }
}

private suspend fun start() {
    val app = document.getElementById("app") as? HTMLElement
        ?: throw IllegalStateException("The page has no element with the id \"app\" to show CSEntry in.")

    app.clear()
    app.add(div("app-loading") { add(div("loading-spinner"), span(text = "Loading the CSPro engine...")) })

    val engine = CSProEngineService.getInstance()

    if (!engine.initialize()) {
        showFailure(engine.lastError ?: "The CSPro engine could not be loaded.")
        return
    }

    println("[CSEntry] CSPro engine ${CSProEngineService.getVersionDetailedString()} is ready.")

    ActivityRouter.initialize()
}

// Says why CSEntry cannot be used: a browser without what the engine needs, or files that did not arrive.
private fun showFailure(reason: String) {
    val app = document.getElementById("app") as? HTMLElement ?: return

    app.clear()
    app.add(
        div("error-state") {
            setAttribute("role", "alert")
            add(
                heading(2, "CSEntry cannot run"),
                paragraph(reason, "error-message"),
                button("btn btn-primary", "Try again") { window.location.reload() },
            )
        },
    )
}
