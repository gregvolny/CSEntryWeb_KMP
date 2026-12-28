package gov.census.cspro.util

import kotlinx.coroutines.CancellationException

/**
 * Reads the name, message and stack of a value thrown by JavaScript.
 * JavaScript can throw anything, so values that are not Error objects are converted with String().
 */
@JsFun("""(thrown) => {
    try {
        if (thrown instanceof Error) {
            const head = thrown.name + ': ' + thrown.message;
            const stack = thrown.stack ? String(thrown.stack) : '';
            if (!stack) return head;
            return stack.startsWith(head) ? stack : head + '\n' + stack;
        }
        return String(thrown);
    } catch (e) {
        return 'unprintable JavaScript value';
    }
}""")
private external fun jsDescribeThrownValue(thrown: JsAny?): String

/**
 * Does something that may fail without consequence: giving the focus to an element that is gone, telling
 * the engine about a frame that it has released already.
 */
internal inline fun quietly(action: () -> Unit) {
    try {
        action()
    } catch (e: Throwable) {
        // nothing depends on it
    }
}

/**
 * Does a step whose failure is written to the log and does not stop what follows: closing what is being
 * left. A coroutine whose screen is gone stops here, as anywhere else.
 */
internal suspend fun attempt(what: String, action: suspend () -> Unit) {
    try {
        action()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        println("[CSEntry] $what: ${e.describeForLog()}")
    }
}

/**
 * Text for the console log that says what failed and, for JavaScript errors, where.
 *
 * Errors raised by JavaScript code (browser APIs, or the Emscripten engine module when it aborts or traps)
 * reach Kotlin as [JsException]. The original JavaScript value is kept in [JsException.thrownValue]; its stack
 * is the only place that names the failing engine function, so it is logged instead of the bare message.
 *
 * [JsException] is a [Throwable] but not an [Exception]: a `catch (e: Exception)` block does not see it.
 */
internal fun Throwable.describeForLog(): String =
    if (this is JsException) "JavaScript error: ${jsDescribeThrownValue(thrownValue)}" else toString()
