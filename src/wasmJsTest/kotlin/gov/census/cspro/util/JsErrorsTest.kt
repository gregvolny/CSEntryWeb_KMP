package gov.census.cspro.util

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

@JsFun("(message) => { throw new RangeError(message); }")
private external fun jsThrowRangeError(message: String)

@JsFun("() => { throw { code: 7 }; }")
private external fun jsThrowPlainObject()

class JsErrorsTest {

    private fun thrownBy(block: () -> Unit): Throwable {
        try {
            block()
        } catch (t: Throwable) {
            return t
        }
        fail("expected the block to throw")
    }

    @Test
    fun javaScriptErrorsAreDescribedWithTheirNameMessageAndStack() {
        val description = thrownBy { jsThrowRangeError("table index is out of bounds") }.describeForLog()

        assertTrue(
            description.startsWith("JavaScript error: RangeError: table index is out of bounds"),
            "unexpected description: $description"
        )
        // V8 appends the frames ("    at ...") to the first line; that is the part that locates an engine failure.
        assertTrue(description.lines().size > 1, "expected a stack trace in: $description")
    }

    @Test
    fun thrownValuesThatAreNotErrorsAreDescribedWithTheirStringForm() {
        val description = thrownBy { jsThrowPlainObject() }.describeForLog()

        assertEquals("JavaScript error: [object Object]", description)
    }

    @Test
    fun kotlinExceptionsKeepTheirUsualDescription() {
        val exception = IllegalStateException("Engine not initialized")

        assertEquals(exception.toString(), exception.describeForLog())
        assertTrue(exception.describeForLog().endsWith("IllegalStateException: Engine not initialized"))
    }
}
