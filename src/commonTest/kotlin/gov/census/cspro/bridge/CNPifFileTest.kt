package gov.census.cspro.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CNPifFileTest {

    private fun pff(
        description: String = "Simple CAPI",
        showInApplicationListing: Int = 0,
        isValid: Boolean = true,
    ) = CNPifFile.of(
        "/csentry/applications/Simple CAPI/Simple CAPI.pff",
        CNPifFileData(isValid = isValid, description = description, entryAppType = true, canRun = true, showInApplicationListing = showInApplicationListing),
    )

    @Test
    fun takesWhatThePffSays() {
        val file = CNPifFile.of(
            "/csentry/applications/Survey/Survey.pff",
            CNPifFileData(
                isValid = true,
                description = "Household Survey",
                entryAppType = true,
                canRun = true,
                showInApplicationListing = 1,
                inputFilename = "/csentry/applications/Survey/data.csdb",
                appFilename = "/csentry/applications/Survey/Survey.pen",
                externalFilenames = arrayOf("/csentry/applications/Survey/lookup.csdb"),
                userFilenames = arrayOf("/csentry/applications/Survey/notes.txt"),
                writeFilename = "/csentry/applications/Survey/Survey.wrt",
                onExitFilename = "/csentry/applications/Survey/menu.pff",
            ),
        )

        assertTrue(file.isValid)
        assertEquals("Household Survey", file.description)
        assertTrue(file.entryAppType)
        assertTrue(file.canRun)
        assertEquals(CNPifFile.ShowInApplicationListing.Hidden, file.showInApplicationListing)
        assertEquals("/csentry/applications/Survey/", file.pffDirectory)
        assertEquals("/csentry/applications/Survey/data.csdb", file.inputFilename)
        assertEquals("/csentry/applications/Survey/Survey.pen", file.appFilename)
        assertEquals(listOf("/csentry/applications/Survey/lookup.csdb"), file.externalFilenames.toList())
        assertEquals(listOf("/csentry/applications/Survey/notes.txt"), file.userFilenames.toList())
        assertEquals("/csentry/applications/Survey/Survey.wrt", file.writeFilename)
        assertEquals("/csentry/applications/Survey/menu.pff", file.onExitFilename)
    }

    @Test
    fun aFileThatIsNotAPffSaysNothing() {
        val file = pff(isValid = false)

        assertFalse(file.isValid)
        assertEquals("", file.description)
        assertFalse(file.entryAppType)
        assertFalse(file.canRun)
        assertEquals("", file.pffDirectory)
    }

    @Test
    fun anApplicationIsListedUnlessThePffSaysOtherwise() {
        assertTrue(pff(showInApplicationListing = 0).shouldShowInApplicationListing(showHiddenApplications = false))
        assertTrue(pff(showInApplicationListing = 0).shouldShowInApplicationListing(showHiddenApplications = true))
    }

    @Test
    fun aHiddenApplicationIsListedOnlyWhenHiddenOnesAreAskedFor() {
        assertFalse(pff(showInApplicationListing = 1).shouldShowInApplicationListing(showHiddenApplications = false))
        assertTrue(pff(showInApplicationListing = 1).shouldShowInApplicationListing(showHiddenApplications = true))
    }

    @Test
    fun anApplicationThatIsNeverListedStaysOut() {
        assertFalse(pff(showInApplicationListing = 2).shouldShowInApplicationListing(showHiddenApplications = false))
        assertFalse(pff(showInApplicationListing = 2).shouldShowInApplicationListing(showHiddenApplications = true))
    }

    @Test
    fun anApplicationWithoutADescriptionIsNotListed() {
        assertFalse(pff(description = "").shouldShowInApplicationListing(showHiddenApplications = true))
        assertFalse(pff(description = "   ").shouldShowInApplicationListing(showHiddenApplications = true))
    }

    @Test
    fun aListingValueThatIsNotKnownMeansAlways() {
        assertEquals(CNPifFile.ShowInApplicationListing.Always, pff(showInApplicationListing = 7).showInApplicationListing)
        assertEquals(CNPifFile.ShowInApplicationListing.Always, pff(showInApplicationListing = -1).showInApplicationListing)
    }
}
