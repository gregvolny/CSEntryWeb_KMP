package gov.census.cspro.bridge

import gov.census.cspro.util.Util

/**
 * What a CSPro .pff file (Program Information File) says about the application that it runs.
 * Ported from Android CNPifFile.java.
 *
 * As on Android, the file is read by the CSPro engine ([CNPifFileLoader]), so that a PFF means here what it
 * means to the engine that runs it.
 */
class CNPifFile private constructor() {
    
    enum class ShowInApplicationListing {
        Always,
        Hidden,
        Never
    }
    
    var isValid: Boolean = false
        private set
    
    var description: String = ""
        private set
    
    var entryAppType: Boolean = false
        private set

    /** Whether the engine of this program can run the application: a data entry application, or a kind that runs without a form. */
    var canRun: Boolean = false
        private set
    
    var showInApplicationListing: ShowInApplicationListing = ShowInApplicationListing.Always
        private set
    
    var inputFilename: String = ""
        private set
    
    var appFilename: String = ""
        private set
    
    var externalFilenames: Array<String> = emptyArray()
        private set
    
    var userFilenames: Array<String> = emptyArray()
        private set
    
    var writeFilename: String = ""
        private set
    
    var onExitFilename: String = ""
        private set
    
    var pffDirectory: String = ""
        private set
    
    fun shouldShowInApplicationListing(showHiddenApplications: Boolean): Boolean {
        // if the description is empty then we won't display it in the Applications Listing screen
        return description.trim().isNotEmpty() && (
            showInApplicationListing == ShowInApplicationListing.Always ||
            (showHiddenApplications && showInApplicationListing == ShowInApplicationListing.Hidden)
        )
    }
    
    private fun setFromData(filename: String, data: CNPifFileData) {
        isValid = data.isValid
        if (isValid) {
            pffDirectory = Util.removeFilename(filename)
            description = data.description
            entryAppType = data.entryAppType
            canRun = data.canRun
            showInApplicationListing =
                ShowInApplicationListing.entries.getOrElse(data.showInApplicationListing) { ShowInApplicationListing.Always }
            inputFilename = data.inputFilename
            appFilename = data.appFilename
            externalFilenames = data.externalFilenames
            userFilenames = data.userFilenames
            writeFilename = data.writeFilename
            onExitFilename = data.onExitFilename
        }
    }
    
    companion object {
        /** A PFF file whose contents are known already. */
        fun of(filename: String, data: CNPifFileData): CNPifFile = CNPifFile().apply { setFromData(filename, data) }

        /**
         * Reads a PFF file. [isValid] is false when the file is not there or cannot be read as a PFF.
         */
        fun load(filename: String): CNPifFile {
            val pif = CNPifFile()
            val data = CNPifFileLoader.load(filename)
            pif.setFromData(filename, data)
            return pif
        }
        
        /**
         * Reads a PFF file on a platform where that takes time. On the web the engine reads it at once,
         * and this is the same as [load].
         */
        suspend fun loadAsync(filename: String): CNPifFile {
            val pif = CNPifFile()
            val data = CNPifFileLoader.loadAsync(filename)
            pif.setFromData(filename, data)
            return pif
        }
    }
}

/**
 * Data class for PFF file contents
 */
data class CNPifFileData(
    val isValid: Boolean = false,
    val description: String = "",
    val entryAppType: Boolean = false,
    val canRun: Boolean = false,
    val showInApplicationListing: Int = 0,
    val inputFilename: String = "",
    val appFilename: String = "",
    val externalFilenames: Array<String> = emptyArray(),
    val userFilenames: Array<String> = emptyArray(),
    val writeFilename: String = "",
    val onExitFilename: String = ""
)

/**
 * Platform-specific PFF loader
 */
expect object CNPifFileLoader {
    fun load(filename: String): CNPifFileData
    suspend fun loadAsync(filename: String): CNPifFileData
}
