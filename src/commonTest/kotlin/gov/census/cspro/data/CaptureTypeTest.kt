package gov.census.cspro.data

import kotlin.test.Test
import kotlin.test.assertEquals

class CaptureTypeTest {

    @Test
    fun engineCaptureTypeCodesMapToTheWebWidgetNames() {
        assertEquals("textbox", CaptureType.fromInt(0))
        assertEquals("radiobutton", CaptureType.fromInt(1))
        assertEquals("checkbox", CaptureType.fromInt(2))
        assertEquals("dropdown", CaptureType.fromInt(3))
        assertEquals("combobox", CaptureType.fromInt(4))
        assertEquals("date", CaptureType.fromInt(5))
        assertEquals("barcode", CaptureType.fromInt(7))
        assertEquals("slider", CaptureType.fromInt(8))
        assertEquals("togglebutton", CaptureType.fromInt(9))
        assertEquals("photo", CaptureType.fromInt(10))
        assertEquals("signature", CaptureType.fromInt(11))
        assertEquals("audio", CaptureType.fromInt(12))
    }

    @Test
    fun unknownCaptureTypeCodesFallBackToATextBox() {
        // 6 is unassigned in the engine's DATA_CAPTURE_* numbering
        assertEquals(CaptureType.TEXT_BOX, CaptureType.fromInt(6))
        assertEquals(CaptureType.TEXT_BOX, CaptureType.fromInt(-1))
        assertEquals(CaptureType.TEXT_BOX, CaptureType.fromInt(99))
    }

    @Test
    fun responsePairsPreferTheLegacyResponsesList() {
        val field = field(
            responses = listOf("1" to "Male", "2" to "Female"),
            valueSet = listOf(ValueSetEntry(code = "9", label = "Ignored"))
        )

        assertEquals(listOf("1" to "Male", "2" to "Female"), field.getResponsePairs())
    }

    @Test
    fun responsePairsAreDerivedFromTheValueSetWhenThereAreNoLegacyResponses() {
        val field = field(
            valueSet = listOf(
                ValueSetEntry(code = "1", label = "Urban"),
                ValueSetEntry(code = "2", label = "Rural", imagePath = "rural.png")
            )
        )

        assertEquals(listOf("1" to "Urban", "2" to "Rural"), field.getResponsePairs())
    }

    private fun field(
        responses: List<Pair<String, String>> = emptyList(),
        valueSet: List<ValueSetEntry> = emptyList()
    ) = CDEField(
        name = "AREA_TYPE",
        label = "Type of area",
        value = "",
        dataType = "numeric",
        captureType = CaptureType.RADIO_BUTTON,
        responses = responses,
        valueSet = valueSet
    )
}
