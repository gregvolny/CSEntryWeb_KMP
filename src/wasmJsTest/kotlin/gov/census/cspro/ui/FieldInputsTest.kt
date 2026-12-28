package gov.census.cspro.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * What a box for a number takes while a number is typed in it. The engine has no room for a number with more
 * digits than its field has (wasm-engine/tests/fields.test.mjs), so the box does not take one, by the rule of
 * the Android CSEntry. The tests of the application (tests/app) press the keys in the real box.
 */
class FieldInputsTest {

    @Test
    fun aNumberKeepsDigitsASignInFrontAndOneDecimalPoint() {
        assertEquals("21", keepNumberCharacters("2a1x", allowDecimals = false))
        assertEquals("-21", keepNumberCharacters("-2-1", allowDecimals = false))
        assertEquals("125", keepNumberCharacters("12.5", allowDecimals = false))
        assertEquals("12.5", keepNumberCharacters("12.5", allowDecimals = true))
        assertEquals("12.55", keepNumberCharacters("12,5.5", allowDecimals = true))
        assertEquals("", keepNumberCharacters("abc", allowDecimals = true))
    }

    @Test
    fun aWholeNumberHasNoMoreDigitsThanTheFieldHasPlaces() {
        assertTrue(numberTextFits("", 3, 0))
        assertTrue(numberTextFits("7", 3, 0))
        assertTrue(numberTextFits("150", 3, 0))
        assertFalse(numberTextFits("1234", 3, 0))
        assertFalse(numberTextFits("1000", 3, 0))
    }

    @Test
    fun aSignTakesThePlaceOfADigit() {
        assertTrue(numberTextFits("-99", 3, 0))
        assertFalse(numberTextFits("-999", 3, 0))
    }

    @Test
    fun eachPartOfANumberWithDecimalsHasItsOwnPlaces() {
        // a field of seven characters with two decimals: four places, the decimal point, two places
        assertTrue(numberTextFits("1234.56", 4, 2))
        assertTrue(numberTextFits("12.5", 4, 2))
        assertTrue(numberTextFits("12.", 4, 2))
        assertTrue(numberTextFits(".5", 4, 2))
        assertFalse(numberTextFits("12345.6", 4, 2))
        assertFalse(numberTextFits("12345", 4, 2))
        assertFalse(numberTextFits("1.234", 4, 2))

        // a field without decimals has no place for one
        assertFalse(numberTextFits("12.5", 4, 0))
    }

    @Test
    fun aNumberThatIsTooLongIsCutToThePlacesOfTheField() {
        assertEquals("123", cutNumberText("1234", 3, 0))
        assertEquals("-12", cutNumberText("-123", 3, 0))
        assertEquals("1234.78", cutNumberText("123456.789", 4, 2))
        assertEquals("12.5", cutNumberText("12.5", 4, 2))
        assertEquals("12", cutNumberText("12.5", 4, 0))
        assertEquals("", cutNumberText("", 3, 0))

        // what is left fits
        for (text in listOf("1234", "-123", "123456.789", "12.5", ".123", "")) {
            assertTrue(numberTextFits(cutNumberText(text, 3, 2), 3, 2), text)
        }
    }
}
