package gov.census.cspro.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CaptureDateFormatTest {

    // the formats of CSPro's date capture type (zDictO/CaptureInfo.cpp)
    private val csproFormats = listOf(
        "DDMMYYYY", "DDYYYYMM", "YYYYDDMM", "YYYYMMDD", "MMDDYYYY", "MMYYYYDD",
        "DDMMYY", "DDYYMM", "YYDDMM", "YYMMDD", "MMDDYY", "MMYYDD",
        "DDYYYY", "DDYY", "DDMM", "MMYYYY", "MMYY", "MMDD", "YYMM", "YYDD", "YYYYMM", "YYYYDD",
    )

    @Test
    fun everyCsproFormatIsRead() {
        for (pattern in csproFormats) {
            val format = assertNotNull(CaptureDateFormat.of(pattern), pattern)
            assertEquals(pattern.length, format.length, pattern)
        }
    }

    @Test
    fun theEngineSpellingIsRead() {
        // the engine gives the format in lower case with M for the month
        val format = assertNotNull(CaptureDateFormat.of("yyyyMMdd"))

        assertTrue(format.isFullDate)
        assertEquals(4, format.yearDigits)
        assertEquals(listOf(CaptureDateFormat.Kind.Year, CaptureDateFormat.Kind.Month, CaptureDateFormat.Kind.Day), format.kinds)
    }

    @Test
    fun whatIsNotAFormatIsRefused() {
        assertNull(CaptureDateFormat.of(""))
        assertNull(CaptureDateFormat.of("yyyMMdd"))
        assertNull(CaptureDateFormat.of("yyyyMMddHH"))
        assertNull(CaptureDateFormat.of("MMddMM"))
        assertNull(CaptureDateFormat.of("yyyy-MM-dd"))
    }

    @Test
    fun aValueIsReadAndWrittenInEveryFormat() {
        val date = DateParts(year = 2026, month = 3, day = 9)

        for (pattern in csproFormats) {
            val format = assertNotNull(CaptureDateFormat.of(pattern))
            val stored = assertNotNull(format.format(date), pattern)

            assertEquals(pattern.length, stored.length, pattern)

            val read = assertNotNull(format.parse(stored, currentYear = 2026), pattern)

            assertEquals(if (format.hasYear) 2026 else null, read.year, pattern)
            assertEquals(if (format.hasMonth) 3 else null, read.month, pattern)
            assertEquals(if (format.hasDay) 9 else null, read.day, pattern)
        }
    }

    @Test
    fun theStoredTextFollowsTheOrderOfTheFormat() {
        val date = DateParts(year = 2026, month = 3, day = 9)

        assertEquals("20260309", CaptureDateFormat.of("yyyyMMdd")!!.format(date))
        assertEquals("09032026", CaptureDateFormat.of("ddMMyyyy")!!.format(date))
        assertEquals("03092026", CaptureDateFormat.of("MMddyyyy")!!.format(date))
        assertEquals("260309", CaptureDateFormat.of("yyMMdd")!!.format(date))
        assertEquals("032026", CaptureDateFormat.of("MMyyyy")!!.format(date))
        assertEquals("0309", CaptureDateFormat.of("MMdd")!!.format(date))
    }

    @Test
    fun aNumberThatLostItsLeadingZerosIsRead() {
        // 09032026 stored in a numeric field comes back as 9032026
        val read = CaptureDateFormat.of("ddMMyyyy")!!.parse("9032026", currentYear = 2026)

        assertEquals(DateParts(year = 2026, month = 3, day = 9), read)
    }

    @Test
    fun aYearOfTwoDigitsIsNearTheCurrentYear() {
        assertEquals(2026, CaptureDateFormat.expandYear(26, 2026))
        assertEquals(2046, CaptureDateFormat.expandYear(46, 2026))
        assertEquals(1947, CaptureDateFormat.expandYear(47, 2026))
        assertEquals(1999, CaptureDateFormat.expandYear(99, 2026))
        assertEquals(2105, CaptureDateFormat.expandYear(5, 2090))

        assertEquals(DateParts(year = 1985, month = 12, day = 31), CaptureDateFormat.of("yyMMdd")!!.parse("851231", currentYear = 2026))
    }

    @Test
    fun whatIsNotADateIsRefused() {
        val format = CaptureDateFormat.of("yyyyMMdd")!!

        assertNull(format.parse("", currentYear = 2026))
        assertNull(format.parse("   ", currentYear = 2026))
        assertNull(format.parse("2026-03-09", currentYear = 2026))
        assertNull(format.parse("20261309", currentYear = 2026))
        assertNull(format.parse("20260431", currentYear = 2026))
        assertNull(format.parse("20260229", currentYear = 2026))
        assertNotNull(format.parse("20240229", currentYear = 2026))
        assertNull(format.parse("202603091", currentYear = 2026))

        assertNull(format.format(DateParts(year = 2026, month = 4, day = 31)))
        assertNull(format.format(DateParts(year = 2026, month = 4)))
    }

    @Test
    fun aFormatWithoutYearAcceptsTheLeapDay() {
        val format = CaptureDateFormat.of("MMdd")!!

        assertFalse(format.isFullDate)
        assertEquals(DateParts(month = 2, day = 29), format.parse("0229", currentYear = 2026))
        assertNull(format.parse("0230", currentYear = 2026))
    }

    @Test
    fun theDateOfABrowserIsReadAndWritten() {
        assertEquals("2026-03-09", CaptureDateFormat.toIsoDate(DateParts(2026, 3, 9)))
        assertEquals("0987-12-01", CaptureDateFormat.toIsoDate(DateParts(987, 12, 1)))
        assertNull(CaptureDateFormat.toIsoDate(DateParts(year = 2026, month = 3)))

        assertEquals(DateParts(2026, 3, 9), CaptureDateFormat.fromIsoDate("2026-03-09"))
        assertNull(CaptureDateFormat.fromIsoDate(""))
        assertNull(CaptureDateFormat.fromIsoDate("2026-02-30"))
        assertNull(CaptureDateFormat.fromIsoDate("09/03/2026"))
    }
}
