package gov.census.cspro.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class FileSpecRegexTest {

    private fun matches(fileSpec: String, fileName: String) =
        Regex(CSProEngineService.createRegularExpressionFromFileSpec(fileSpec)).containsMatchIn(fileName)

    @Test
    fun wildcardsAreTranslatedAndDotsAreEscaped() {
        assertEquals(""".*\.pen$""", CSProEngineService.createRegularExpressionFromFileSpec("*.pen"))
        assertEquals("""data..\.csdb$""", CSProEngineService.createRegularExpressionFromFileSpec("data??.csdb"))
    }

    @Test
    fun starMatchesAnyFileNameWithTheExtension() {
        assertTrue(matches("*.pen", "Simple CAPI.pen"))
        assertFalse(matches("*.pen", "Simple CAPI.pen.bak"))
        assertFalse(matches("*.pen", "Simple CAPI.pff"))
        assertFalse(matches("*.pen", "pen"))
    }

    @Test
    fun questionMarkMatchesExactlyOneCharacter() {
        assertTrue(matches("data??.csdb", "data01.csdb"))
        assertFalse(matches("data??.csdb", "data1.csdb"))
    }
}
