package gov.census.cspro.data

import kotlin.test.Test
import kotlin.test.assertEquals

class FieldNumberTest {

    @Test
    fun aBlankFieldHasNoText() {
        assertEquals("", formatFieldNumber(null, 0))
        assertEquals("", formatFieldNumber(null, 2))
        assertEquals("", formatFieldNumber(Double.NaN, 2))
    }

    @Test
    fun aWholeNumberHasNoDecimalPoint() {
        assertEquals("0", formatFieldNumber(0.0, 0))
        assertEquals("21", formatFieldNumber(21.0, 0))
        assertEquals("-7", formatFieldNumber(-7.0, 0))
        assertEquals("123456789012345", formatFieldNumber(123456789012345.0, 0))
    }

    @Test
    fun aFieldWithDecimalsShowsAllOfThem() {
        // as the Android CSEntry does with "%.2f"
        assertEquals("12.50", formatFieldNumber(12.5, 2))
        assertEquals("12.00", formatFieldNumber(12.0, 2))
        assertEquals("0.05", formatFieldNumber(0.05, 2))
        assertEquals("12.35", formatFieldNumber(12.35, 2))
        assertEquals("1.005", formatFieldNumber(1.005, 3))
        assertEquals("3.1", formatFieldNumber(3.1, 1))
    }

    @Test
    fun aSmallNumberIsNotWrittenWithAnExponent() {
        assertEquals("0.0001", formatFieldNumber(0.0001, 4))
        assertEquals("0.000001", formatFieldNumber(0.000001, 6))
        assertEquals("0.000000001", formatFieldNumber(1e-9, 9))
    }

    @Test
    fun aNegativeNumberKeepsItsSign() {
        assertEquals("-12.50", formatFieldNumber(-12.5, 2))
        assertEquals("-0.25", formatFieldNumber(-0.25, 2))
        assertEquals("0.00", formatFieldNumber(-0.0, 2))
    }

    @Test
    fun whatCannotBeWholeIsShownAsItIs() {
        assertEquals("2.5", formatFieldNumber(2.5, 0))
    }
}
