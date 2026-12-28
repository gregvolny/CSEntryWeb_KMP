package gov.census.cspro.bridge

import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.array
import gov.census.cspro.platform.asObjectOrNull
import gov.census.cspro.platform.asStringOrNull
import gov.census.cspro.platform.boolean
import gov.census.cspro.platform.int
import gov.census.cspro.platform.string
import kotlinx.serialization.json.JsonObject

/**
 * Reads PFF files with the CSPro engine (getPffInfo in wasm-engine/api/engine-calls.json), as the Android
 * CSEntry does through its native library: the engine evaluates the description and resolves the names of
 * the files against the folder of the PFF.
 *
 * A file can only be read once the engine is loaded, because the files are the engine's; before that, and
 * for a file that is not a PFF, the result is not valid.
 */
actual object CNPifFileLoader {

    actual fun load(filename: String): CNPifFileData {
        if (!CSEntryRuntime.isReady) return CNPifFileData(isValid = false)

        val info = runCatching { CSEntryRuntime.callNow(EngineTarget.Module, "getPffInfo", filename) }.getOrNull().asObjectOrNull()
            ?: return CNPifFileData(isValid = false)

        return fromEngine(info)
    }

    actual suspend fun loadAsync(filename: String): CNPifFileData = load(filename)

    /** What the engine's description of a PFF is as [CNPifFileData]. */
    internal fun fromEngine(info: JsonObject): CNPifFileData = CNPifFileData(
        isValid = true,
        description = info.string("description").trim(),
        entryAppType = info.boolean("isEntryApplication"),
        canRun = info.boolean("canRun"),
        showInApplicationListing = info.int("showInApplicationListing"),
        inputFilename = info.string("inputFilename"),
        appFilename = info.string("appFilename"),
        externalFilenames = info.array("externalFilenames").mapNotNull { it.asStringOrNull() }.toTypedArray(),
        userFilenames = info.array("userFilenames").mapNotNull { it.asStringOrNull() }.toTypedArray(),
        writeFilename = info.string("writeFilename"),
        onExitFilename = info.string("onExitFilename"),
    )
}
