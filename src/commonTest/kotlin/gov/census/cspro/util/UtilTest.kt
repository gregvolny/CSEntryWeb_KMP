package gov.census.cspro.util

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class UtilTest {

    @Test
    fun combinePathJoinsSegmentsWithExactlyOneForwardSlash() {
        assertEquals("applications/Simple CAPI", Util.combinePath("applications", "Simple CAPI"))
        assertEquals("applications/Simple CAPI", Util.combinePath("applications/", "/Simple CAPI"))
        assertEquals("C:/data/app.pff", Util.combinePath("C:/data\\", "\\app.pff"))
    }

    @Test
    fun combinePathReturnsTheOtherSegmentWhenOneIsEmpty() {
        assertEquals("b", Util.combinePath("", "b"))
        assertEquals("a", Util.combinePath("a", ""))
        assertEquals("", Util.combinePath("", ""))
    }

    @Test
    fun removeFilenameKeepsTheDirectoryWithItsTrailingSlash() {
        assertEquals("applications/census/", Util.removeFilename("applications/census/census.pff"))
        assertEquals("/", Util.removeFilename("/census.pff"))
    }

    @Test
    fun removeFilenameOnADirectoryPathReturnsItsParent() {
        assertEquals("applications/", Util.removeFilename("applications/census/"))
    }

    @Test
    fun removeFilenameLeavesPathsWithoutAParentUnchanged() {
        assertEquals("census.pff", Util.removeFilename("census.pff"))
        assertEquals("census/", Util.removeFilename("census/"))
        assertEquals("/", Util.removeFilename("/"))
    }

    @Test
    fun removeDirectoryReturnsTheLastPathElement() {
        assertEquals("census.pff", Util.removeDirectory("applications/census/census.pff"))
        assertEquals("census.pff", Util.removeDirectory("census.pff"))
        assertEquals("", Util.removeDirectory("applications/census/"))
    }

    @Test
    fun removeFilenameAndRemoveDirectorySplitAPathWithoutLosingCharacters() {
        val path = "applications/Simple CAPI/Simple CAPI.pff"
        assertEquals(path, Util.removeFilename(path) + Util.removeDirectory(path))
    }

    @Test
    fun stringIsNullOrEmptyTreatsWhitespaceAsContent() {
        assertTrue(Util.stringIsNullOrEmpty(null))
        assertTrue(Util.stringIsNullOrEmpty(""))
        assertFalse(Util.stringIsNullOrEmpty(" "))
    }

    @Test
    fun stringIsNullOrEmptyTrimTreatsWhitespaceAsEmpty() {
        assertTrue(Util.stringIsNullOrEmptyTrim(null))
        assertTrue(Util.stringIsNullOrEmptyTrim(" \t\r\n"))
        assertFalse(Util.stringIsNullOrEmptyTrim(" a "))
    }

    @Test
    fun padLeftPadsToTheRequestedWidthAndNeverTruncates() {
        assertEquals("00042", Util.padLeft(5, '0', "42"))
        assertEquals("42", Util.padLeft(2, '0', "42"))
        assertEquals("12345", Util.padLeft(2, '0', "12345"))
    }
}
