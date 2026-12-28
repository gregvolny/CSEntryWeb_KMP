package gov.census.cspro.location

import gov.census.cspro.platform.LocationData
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class GpsReadingTest {

    @Test
    fun toGpsStringUsesTheCSProSemicolonSeparatedFormat() {
        val reading = GpsReading(
            latitude = 38.5,
            longitude = -77.25,
            altitude = 120.5,
            satellites = 7,
            accuracy = 4.5f,
            readTime = 0L
        )

        // latitude;longitude;altitude;satellites;accuracy;HHMMSS - "000000" when there is no read time
        assertEquals("38.5;-77.25;120.5;7;4.5;000000", reading.toGpsString())
    }

    @Test
    fun toGpsStringRoundsCoordinatesToNineDecimals() {
        val reading = GpsReading(latitude = 1.23456789049, longitude = -0.00000000051)

        val parts = reading.toGpsString().split(";")

        assertEquals("1.23456789", parts[0])
        assertEquals(-0.000000001, parts[1].toDouble())
    }

    @Test
    fun toGpsStringFormatsTheReadTimeAsSixDigitsOfLocalTime() {
        // 2026-01-02T03:04:05Z; the local hour depends on the time zone of the machine, so only the shape is checked
        val reading = GpsReading(latitude = 0.0, longitude = 0.0, readTime = 1767323045000L)

        val time = reading.toGpsString().substringAfterLast(';')

        assertTrue(Regex("\\d{6}").matches(time), "expected HHMMSS but was '$time'")
        assertEquals("05", time.takeLast(2))
    }

    @Test
    fun fromGpsStringReadsBackWhatToGpsStringWrites() {
        val original = GpsReading(latitude = 38.5, longitude = -77.25, altitude = 120.5, satellites = 7, accuracy = 4.5f)

        val parsed = GpsReading.fromGpsString(original.toGpsString())

        assertEquals(original, parsed)
    }

    @Test
    fun fromGpsStringRejectsBlankIncompleteOrNonNumericPositions() {
        assertNull(GpsReading.fromGpsString(""))
        assertNull(GpsReading.fromGpsString("   "))
        assertNull(GpsReading.fromGpsString("38.5;-77.25;120.5;7"))
        assertNull(GpsReading.fromGpsString("north;-77.25;120.5;7;4.5"))
    }

    @Test
    fun fromGpsStringUsesDefaultsForUnreadableOptionalParts() {
        val parsed = assertNotNull(GpsReading.fromGpsString("1.5;2.5;?;?;?"))

        assertEquals(GpsReading(latitude = 1.5, longitude = 2.5, altitude = -1.0, satellites = 0, accuracy = -1f), parsed)
    }

    @Test
    fun fromLocationDataKeepsPositionAccuracyAndTimestampButNotAltitude() {
        val location = LocationData(
            latitude = 10.25,
            longitude = 20.5,
            altitude = 300.0,
            accuracy = 5f,
            satellites = 9,
            timestamp = 1234L
        )

        val reading = GpsReading.fromLocationData(location)

        assertEquals(
            GpsReading(latitude = 10.25, longitude = 20.5, altitude = -1.0, satellites = 0, accuracy = 5f, readTime = 1234L),
            reading
        )
    }
}
