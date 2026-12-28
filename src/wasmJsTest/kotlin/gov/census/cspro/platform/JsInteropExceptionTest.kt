package gov.census.cspro.platform

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@JsFun("(message) => { throw new Error(message); }")
private external fun jsThrowError(message: String)

@JsFun("() => { throw 'not an Error object'; }")
private external fun jsThrowString()

@JsFun("(value) => (value instanceof Error) ? value.message : String(value)")
private external fun jsMessageOf(value: JsAny?): String

@JsFun("(value) => value instanceof Error")
private external fun jsIsError(value: JsAny?): Boolean

/**
 * Pins down how errors thrown by JavaScript (browser APIs, the Emscripten engine module) reach Kotlin.
 * The engine service relies on this behaviour: its `catch (e: Exception)` blocks do not see these errors.
 */
class JsInteropExceptionTest {

    @Test
    fun anErrorThrownByJavaScriptArrivesAsJsExceptionWithItsMessage() {
        val exception = assertFailsWith<JsException> { jsThrowError("engine aborted") }

        assertEquals("engine aborted", exception.message)
    }

    @Test
    fun theOriginalJavaScriptErrorIsKeptInThrownValue() {
        val exception = assertFailsWith<JsException> { jsThrowError("engine aborted") }

        assertTrue(jsIsError(exception.thrownValue))
        assertEquals("engine aborted", jsMessageOf(exception.thrownValue))
    }

    @Test
    fun aThrownValueThatIsNotAnErrorIsStillAJsException() {
        val exception = assertFailsWith<JsException> { jsThrowString() }

        assertFalse(jsIsError(exception.thrownValue))
        assertEquals("not an Error object", jsMessageOf(exception.thrownValue))
    }

    @Test
    fun catchExceptionDoesNotCatchErrorsThrownByJavaScript() {
        var caughtBy = "nothing"

        try {
            try {
                jsThrowError("boom")
            } catch (e: Exception) {
                caughtBy = "catch (e: Exception)"
            }
        } catch (t: Throwable) {
            caughtBy = "catch (t: Throwable)"
        }

        assertEquals("catch (t: Throwable)", caughtBy)
    }
}
