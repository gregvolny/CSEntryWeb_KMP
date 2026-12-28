package gov.census.cspro.storage

import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.asArrayOrEmpty
import gov.census.cspro.platform.asBoolean
import gov.census.cspro.platform.asInt
import gov.census.cspro.platform.asStringOrNull
import gov.census.cspro.platform.boolean
import gov.census.cspro.platform.double
import gov.census.cspro.platform.string
import kotlinx.coroutines.await
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.js.Promise

// The files of the engine.
//
// The engine works on a file system in memory. Its directory /csentry holds the applications that were
// added (under /csentry/applications), their data, and what the engine itself remembers (settings, the
// state of synchronization). public/wasm/csentry-storage.js copies that directory in from the browser's
// storage for this site (the Origin Private File System, folder "csentry") when the page starts, and
// copies what changed back when save() is called. The page therefore reads and writes the engine's files,
// and calls save() when something is to be kept.

/** A file or a folder of the engine. [path] is the full path, as the engine names it. */
data class EngineFile(
    val name: String,
    val isDirectory: Boolean,
    val path: String,
    val size: Long = 0,
    /** Milliseconds since 1970. */
    val lastModified: Double = 0.0,
)

/** What [EngineFiles.importFiles] did. */
data class ImportResult(
    /** The paths of the files that were written. */
    val written: List<String>,
    /** One line for each file that could not be written. */
    val failed: List<String>,
) {
    /** The PFF files among those written. */
    val pffFiles: List<String> get() = written.filter { it.endsWith(".pff", ignoreCase = true) }
}

private fun jsListDirectory(path: String): String = js(
    """(() => {
        const FS = window.CSEntry.Module.FS;
        try {
            return JSON.stringify(FS.readdir(path).filter(name => name !== '.' && name !== '..').map(name => {
                const stat = FS.stat(path + '/' + name);
                return { name: name, directory: FS.isDir(stat.mode), size: stat.size, modified: new Date(stat.mtime).getTime() };
            }));
        } catch (error) {
            return '[]';
        }
    })()"""
)

private fun jsFindFiles(root: String, extension: String): String = js(
    """(() => {
        const FS = window.CSEntry.Module.FS;
        const found = [];
        const walk = path => {
            let names;
            try { names = FS.readdir(path); } catch (error) { return; }
            for (const name of names) {
                if (name === '.' || name === '..') continue;
                const entry = path + '/' + name;
                let stat;
                try { stat = FS.stat(entry); } catch (error) { continue; }
                if (FS.isDir(stat.mode)) walk(entry);
                else if (name.toLowerCase().endsWith(extension)) found.push(entry);
            }
        };
        walk(root);
        return JSON.stringify(found);
    })()"""
)

private fun jsPathExists(path: String): Boolean = js("window.CSEntry.Module.FS.analyzePath(path).exists")

private fun jsIsDirectory(path: String): Boolean = js(
    """(() => {
        const FS = window.CSEntry.Module.FS;
        try { return FS.isDir(FS.stat(path).mode); } catch (error) { return false; }
    })()"""
)

private fun jsReadText(path: String): String? = js(
    """(() => {
        try { return window.CSEntry.Module.FS.readFile(path, { encoding: 'utf8' }); } catch (error) { return null; }
    })()"""
)

private fun jsRemoveFile(path: String): Boolean = js(
    """(() => {
        try { window.CSEntry.Module.FS.unlink(path); return true; } catch (error) { return false; }
    })()"""
)

// Copies the files of a folder, and of the folders in it, to another folder. Gives the number of files.
private fun jsCopyFolder(source: String, destination: String): Int = js(
    """(() => {
        const FS = window.CSEntry.Module.FS;
        let copied = 0;
        const copy = (from, to) => {
            FS.mkdirTree(to);
            for (const name of FS.readdir(from)) {
                if (name === '.' || name === '..') continue;
                if (FS.isDir(FS.stat(from + '/' + name).mode)) {
                    copy(from + '/' + name, to + '/' + name);
                } else {
                    FS.writeFile(to + '/' + name, FS.readFile(from + '/' + name));
                    copied++;
                }
            }
        };
        try { copy(source, destination); } catch (error) { return -1; }
        return copied;
    })()"""
)

// Hands a file of the engine to the browser, which saves it where the user keeps downloads.
private fun jsDownloadFile(path: String, name: String): Boolean = js(
    """(() => {
        try {
            const url = URL.createObjectURL(new Blob([window.CSEntry.Module.FS.readFile(path)]));
            const link = document.createElement('a');
            link.href = url;
            link.download = name;
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            return true;
        } catch (error) {
            return false;
        }
    })()"""
)

// Lets the user choose files, or a folder with all that is in it. Resolves with the files, or null.
private fun jsPickFiles(folder: Boolean, accept: String): Promise<JsAny?> = js(
    """new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        if (folder) input.webkitdirectory = true;
        if (accept) input.accept = accept;
        input.style.display = 'none';
        document.body.appendChild(input);
        const finish = files => { input.remove(); resolve(files); };
        input.addEventListener('change', () => finish(input.files && input.files.length > 0 ? Array.from(input.files) : null));
        input.addEventListener('cancel', () => finish(null));
        input.click();
    })"""
)

private fun jsDescribeFiles(files: JsAny): String = js(
    "JSON.stringify(Array.from(files).map(file => ({ name: file.name, path: file.webkitRelativePath || file.name, size: file.size })))"
)

// Writes the files under the folder. A file keeps the path that it has in the folder that the user chose
// (webkitRelativePath); a name can only lead downwards.
private fun jsImportFiles(files: JsAny, destination: String, progress: (Int, Int) -> Unit): Promise<JsString> = js(
    """(async () => {
        const FS = window.CSEntry.Module.FS;
        const list = Array.from(files);
        const written = [];
        const failed = [];
        for (let i = 0; i < list.length; i++) {
            const file = list[i];
            const names = String(file.webkitRelativePath || file.name).split(/[\\/]/).filter(name => name && name !== '.' && name !== '..');
            const path = destination + '/' + names.join('/');
            try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                FS.mkdirTree(path.substring(0, path.lastIndexOf('/')));
                FS.writeFile(path, bytes);
                if (file.lastModified) FS.utime(path, file.lastModified, file.lastModified);
                written.push(path);
            } catch (error) {
                failed.push(names.join('/') + ': ' + String((error && error.message) || error));
            }
            progress(i + 1, list.length);
        }
        return JSON.stringify({ written: written, failed: failed });
    })()"""
)

object EngineFiles {

    /** The directory that the browser keeps between visits. */
    const val ROOT = "/csentry"

    /** Where the applications that the user adds are put: one folder for each. */
    const val APPLICATIONS = "/csentry/applications"

    /** The example application that is part of the engine's own files. */
    const val EXAMPLE_PFF = "/Assets/examples/Simple CAPI.pff"

    fun exists(path: String): Boolean = CSEntryRuntime.isReady && jsPathExists(path)

    fun isDirectory(path: String): Boolean = CSEntryRuntime.isReady && jsIsDirectory(path)

    /** The files and folders in a folder; nothing when there is no such folder. */
    fun list(directory: String): List<EngineFile> {
        if (!CSEntryRuntime.isReady) return emptyList()

        return CSEntryRuntime.json.parseToJsonElement(jsListDirectory(directory)).asArrayOrEmpty().mapNotNull { entry ->
            val file = entry as? JsonObject ?: return@mapNotNull null
            val name = file.string("name")
            EngineFile(
                name = name,
                isDirectory = file.boolean("directory"),
                path = "$directory/$name",
                size = file.double("size").toLong(),
                lastModified = file.double("modified"),
            )
        }
    }

    /** The paths of the files under a folder, however deep, whose names end with the extension (".pff"). */
    fun find(directory: String, extension: String): List<String> {
        if (!CSEntryRuntime.isReady) return emptyList()

        return CSEntryRuntime.json.parseToJsonElement(jsFindFiles(directory, extension.lowercase()))
            .asArrayOrEmpty().mapNotNull { it.asStringOrNull() }
    }

    fun readText(path: String): String? = if (CSEntryRuntime.isReady) jsReadText(path) else null

    /**
     * Lets the user choose files of the device, or a folder ([folder]) with everything in it.
     * Gives the files as the browser hands them over, for [describe] and [importFiles]; null when the
     * user chose nothing.
     */
    suspend fun pickFiles(folder: Boolean, accept: String = ""): JsAny? = jsPickFiles(folder, accept).await<JsAny?>()

    /** The name, the path in the chosen folder, and the size of each file that the user chose. */
    fun describe(files: JsAny): List<EngineFile> =
        CSEntryRuntime.json.parseToJsonElement(jsDescribeFiles(files)).asArrayOrEmpty().mapNotNull { entry ->
            val file = entry as? JsonObject ?: return@mapNotNull null
            EngineFile(name = file.string("name"), isDirectory = false, path = file.string("path"), size = file.double("size").toLong())
        }

    /**
     * Copies files that the user chose into a folder of the engine and keeps them in the browser's storage.
     * [progress] is told how many of the files are done.
     */
    suspend fun importFiles(files: JsAny, destination: String, progress: (done: Int, total: Int) -> Unit = { _, _ -> }): ImportResult {
        CSEntryRuntime.awaitReady()

        val answer = CSEntryRuntime.json.parseToJsonElement(
            jsImportFiles(files, destination.trimEnd('/'), progress).await<JsString>().toString()
        ).jsonObject

        save()

        return ImportResult(
            written = answer["written"].asArrayOrEmpty().mapNotNull { it.asStringOrNull() },
            failed = answer["failed"].asArrayOrEmpty().mapNotNull { it.asStringOrNull() },
        )
    }

    /**
     * Copies a folder of the engine with all that is in it, and keeps the copy in the browser's storage.
     * Gives the number of files that were copied; -1 when the folder could not be copied.
     */
    suspend fun copyFolder(source: String, destination: String): Int {
        CSEntryRuntime.awaitReady()

        val copied = jsCopyFolder(source.trimEnd('/'), destination.trimEnd('/'))
        if (copied > 0) save()

        return copied
    }

    /** Gives a file of the engine to the user as a download. False when the file cannot be read. */
    fun download(path: String): Boolean = CSEntryRuntime.isReady && jsDownloadFile(path, path.substringAfterLast('/'))

    /** Removes everything that the browser keeps for the engine: the applications, their data, the settings. */
    suspend fun clear() {
        for (entry in list(ROOT)) delete(entry.path)
    }

    /** Removes a file, or a folder with all that is in it, from the engine and from the browser's storage. */
    suspend fun delete(path: String): Boolean {
        if (!exists(path)) return false

        if (isDirectory(path)) {
            CSEntryRuntime.call(EngineTarget.Storage, "removeFolder", path)
        } else {
            if (!jsRemoveFile(path)) return false
            save()
        }

        return !exists(path)
    }

    /**
     * Copies what changed in the engine's files to the browser's storage. Gives the number of files that
     * were written or removed; nothing is written when another tab holds the storage.
     */
    suspend fun save(): Int = CSEntryRuntime.call(EngineTarget.Storage, "save").asInt()

    /** Asks the browser not to clear the files when the device runs short of space. */
    suspend fun persist(): Boolean =
        runCatching { CSEntryRuntime.call(EngineTarget.Storage, "persist") }.getOrNull().asBoolean()
}
