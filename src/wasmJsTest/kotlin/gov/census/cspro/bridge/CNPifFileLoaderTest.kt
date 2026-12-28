package gov.census.cspro.bridge

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CNPifFileLoaderTest {

    // what the engine's getPffInfo gives for the example application (wasm-engine/tests/module.test.mjs)
    private val simpleCapi = """
        {
            "description": "Simple CAPI (Sample Questionnaire)",
            "isEntryApplication": true,
            "canRun": true,
            "showInApplicationListing": 0,
            "appFilename": "/Assets/examples/Simple CAPI.pen",
            "inputFilename": "/Assets/examples/Simple CAPI Data.csdb",
            "writeFilename": "",
            "onExitFilename": "",
            "externalFilenames": [],
            "userFilenames": []
        }
    """

    private fun fromEngine(json: String) = CNPifFileLoader.fromEngine(Json.parseToJsonElement(json).jsonObject)

    @Test
    fun readsWhatTheEngineSaysAboutAPff() {
        val data = fromEngine(simpleCapi)

        assertTrue(data.isValid)
        assertEquals("Simple CAPI (Sample Questionnaire)", data.description)
        assertTrue(data.entryAppType)
        assertTrue(data.canRun)
        assertEquals(0, data.showInApplicationListing)
        assertEquals("/Assets/examples/Simple CAPI.pen", data.appFilename)
        assertEquals("/Assets/examples/Simple CAPI Data.csdb", data.inputFilename)
        assertEquals("", data.writeFilename)
        assertEquals("", data.onExitFilename)
        assertEquals(emptyList(), data.externalFilenames.toList())
        assertEquals(emptyList(), data.userFilenames.toList())
    }

    @Test
    fun readsTheFilesOfAnApplicationThatIsNotForDataEntry() {
        val data = fromEngine(
            """
            {
                "description": "  Export  ",
                "isEntryApplication": false,
                "canRun": false,
                "showInApplicationListing": 1,
                "appFilename": "/csentry/applications/Export/Export.exf",
                "inputFilename": "",
                "writeFilename": "/csentry/applications/Export/Export.wrt",
                "onExitFilename": "/csentry/applications/Export/menu.pff",
                "externalFilenames": ["/csentry/applications/Export/lookup.csdb", "/csentry/applications/Export/codes.csdb"],
                "userFilenames": ["/csentry/applications/Export/notes.txt"]
            }
            """,
        )

        assertEquals("Export", data.description)
        assertFalse(data.entryAppType)
        assertFalse(data.canRun)
        assertEquals(1, data.showInApplicationListing)
        assertEquals("/csentry/applications/Export/Export.wrt", data.writeFilename)
        assertEquals("/csentry/applications/Export/menu.pff", data.onExitFilename)
        assertEquals(
            listOf("/csentry/applications/Export/lookup.csdb", "/csentry/applications/Export/codes.csdb"),
            data.externalFilenames.toList(),
        )
        assertEquals(listOf("/csentry/applications/Export/notes.txt"), data.userFilenames.toList())
    }

    @Test
    fun aValueThatTheEngineLeavesOutIsEmpty() {
        val data = fromEngine("""{ "description": "Short" }""")

        assertTrue(data.isValid)
        assertEquals("Short", data.description)
        assertFalse(data.entryAppType)
        assertFalse(data.canRun)
        assertEquals(0, data.showInApplicationListing)
        assertEquals("", data.appFilename)
        assertEquals(emptyList(), data.externalFilenames.toList())
    }

    @Test
    fun nothingCanBeReadBeforeTheEngineIsLoaded() {
        // the tests run without the engine: the files are the engine's, so there is none to read
        val file = CNPifFile.load("/csentry/applications/Simple CAPI/Simple CAPI.pff")

        assertFalse(file.isValid)
        assertFalse(file.shouldShowInApplicationListing(showHiddenApplications = true))
    }
}
