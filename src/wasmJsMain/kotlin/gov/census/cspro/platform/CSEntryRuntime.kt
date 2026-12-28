package gov.census.cspro.platform

import kotlinx.coroutines.await
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import org.w3c.dom.HTMLIFrameElement
import kotlin.js.Promise

// The Kotlin side of the page's contract with the CSPro engine.
//
// public/wasm/csentryKMP-loader.js loads the engine (the Emscripten module public/wasm/csentryKMP.js) and
// publishes window.CSEntry = { Module, engine, host, storage } and the Promise window.CSEntryReady:
//
//   Module   the functions of wasm-engine/api/engine-calls.json that belong to no class, and the file system
//   engine   the CSProEngine object: the application that is open and the case that is being entered
//   host     what the page does for the engine (public/wasm/csentry-host.js): dialogs, the pages of the
//            engine in frames, GPS, files; it raises 'refresh', 'userbar' and 'property' events
//   storage  the copy of the engine's /csentry directory that the browser keeps (csentry-storage.js)
//
// Everything crosses the boundary as JSON text. A function of the engine either answers at once
// ("immediate" in engine-calls.json) or returns a Promise because it may have to wait for the user, a
// position or a server ("exclusive"); callNow and call below are the two ways to reach them. An error comes
// back as a value, not as a JavaScript exception, so that it reaches Kotlin as an EngineException whatever
// kind of Throwable the browser would have made of it.

/** What the engine, or the page that hosts it, reported in place of a result. */
class EngineException(
    message: String,
    /** The name of the JavaScript error: CSProEngineError for an error that the engine reported. */
    val errorName: String = "Error",
    /** True when the host does not provide what was asked for. */
    val unsupported: Boolean = false,
) : Exception(message)

/** The objects of window.CSEntry that have functions to call. */
enum class EngineTarget(internal val key: String) {
    Engine("engine"),
    Module("module"),
    Storage("storage"),
    Dialogs("dialogs"),

    /**
     * The services that the page provides to the engine, by the names of wasm-engine/api/host-methods.json:
     * call(EngineTarget.Host, "ui.barcodeRead", arguments, HOST_CAN_WAIT).
     */
    Host("host"),

    /** What the engine was given to keep for signing in to servers: count() and clear(). */
    Credentials("credentials"),
}

// Resolves with nothing when the engine is ready, or with the reason why it cannot be used.
private fun jsWhenReady(): Promise<JsString> = js(
    """(window.CSEntryReady
        ? window.CSEntryReady.then(() => '', error => String((error && error.message) || error || 'The CSPro engine could not be loaded.'))
        : Promise.resolve('This page does not load the CSPro engine (wasm/csentryKMP-loader.js).'))"""
)

// Calls target[method](...arguments) and resolves with { ok: true, value } or { ok: false, name, message }.
private fun jsCall(target: String, method: String, argumentsJson: String): Promise<JsString> = js(
    """(() => {
        const failure = error => JSON.stringify({
            ok: false,
            name: String((error && error.name) || 'Error'),
            message: String((error && error.message) || error),
            unsupported: !!(error && error.unsupported),
        });
        const success = value => JSON.stringify({ ok: true, value: value === undefined ? null : value });
        return new Promise(resolve => {
            try {
                const cs = window.CSEntry;
                const object = { engine: cs.engine, module: cs.Module, storage: cs.storage, dialogs: cs.host.dialogs, host: cs.host, credentials: cs.host.credentials }[target];
                const result = object[method](...JSON.parse(argumentsJson));
                if (result && typeof result.then === 'function') {
                    result.then(value => resolve(success(value)), error => resolve(failure(error)));
                } else {
                    resolve(success(result));
                }
            } catch (error) {
                resolve(failure(error));
            }
        });
    })()"""
)

// The same for a function that answers at once.
private fun jsCallNow(target: String, method: String, argumentsJson: String): String = js(
    """(() => {
        try {
            const cs = window.CSEntry;
            const object = { engine: cs.engine, module: cs.Module, storage: cs.storage, credentials: cs.host.credentials }[target];
            const result = object[method](...JSON.parse(argumentsJson));
            return JSON.stringify({ ok: true, value: result === undefined ? null : result });
        } catch (error) {
            return JSON.stringify({
                ok: false,
                name: String((error && error.name) || 'Error'),
                message: String((error && error.message) || error),
                unsupported: !!(error && error.unsupported),
            });
        }
    })()"""
)

private fun jsOnHostEvent(type: String, handler: (String) -> Unit): Unit = js(
    """{
        window.CSEntry.host.addEventListener(type, event => {
            handler(JSON.stringify(event.detail === undefined ? null : event.detail));
        });
    }"""
)

private fun jsSetBeforePageMessage(handler: (Int) -> Unit): Unit = js(
    "{ window.CSEntry.host.beforePageMessage = webViewId => { handler(webViewId); }; }"
)

private fun jsSetExecPffHandler(handler: (String) -> Boolean): Unit = js(
    "{ window.CSEntry.host.onExecPff = path => handler(String(path)); }"
)

private fun jsPagesAvailable(): Boolean = js("!!(window.CSEntry && window.CSEntry.host.pages.available)")

private fun jsShowInFrame(frame: HTMLIFrameElement, url: String, fitHeight: Boolean): Int = js(
    "window.CSEntry.host.pages.showInFrame(frame, url, { fitHeight: fitHeight })"
)

private fun jsReleaseFrame(frame: HTMLIFrameElement): Unit = js(
    "{ if (window.CSEntry) window.CSEntry.host.pages.releaseFrame(frame); }"
)

private fun jsStorageState(): String = js(
    """(() => {
        const storage = window.CSEntry && window.CSEntry.storage;
        return JSON.stringify(storage
            ? { available: !!storage.available, exclusive: !!storage.exclusive, restored: !!storage.restored }
            : { available: false, exclusive: false, restored: false });
    })()"""
)

private fun jsUserbar(): String = js("JSON.stringify((window.CSEntry && window.CSEntry.host.userbar) || null)")

private fun jsDismissTopDialog(): Boolean = js("!!(window.CSEntry && window.CSEntry.host.dialogs.dismissTop())")

/** How the browser keeps the engine's files between visits. */
data class StorageState(
    /** False when the browser keeps no files for the page: data lasts until the page is closed. */
    val available: Boolean,
    /** False when another tab of this site writes the storage: this tab keeps its changes in memory only. */
    val exclusive: Boolean,
) {
    val keepsData: Boolean get() = available && exclusive
}

object CSEntryRuntime {

    /** Reads what the engine gives: unknown keys are fields that this version of the page does not use. */
    val json = Json { ignoreUnknownKeys = true }

    /** The second argument of a service of the host ([EngineTarget.Host]): the caller can wait for the user. */
    val HOST_CAN_WAIT: JsonObject = JsonObject(mapOf("canWait" to JsonPrimitive(true)))

    private var ready = false
    private val eventHandlers = mutableMapOf<String, MutableList<(JsonElement) -> Unit>>()

    val isReady: Boolean get() = ready

    /**
     * Waits until the engine is loaded, its files are restored from the browser's storage, and the page can
     * serve the engine's own pages. Throws [EngineException] with the reason when the engine cannot be used
     * (a browser without WebAssembly JavaScript Promise Integration, for example).
     */
    suspend fun awaitReady() {
        if (ready) return

        val reason = jsWhenReady().await<JsString>().toString()
        if (reason.isNotEmpty()) throw EngineException(reason)

        ready = true
    }

    /**
     * Calls a function that may have to wait (for the user, a position, a server) and gives its result.
     * The calls of the engine take turns: one that is made while another is waiting starts when that one
     * has finished.
     */
    suspend fun call(target: EngineTarget, method: String, vararg arguments: Any?): JsonElement {
        awaitReady()
        return unwrap(method, jsCall(target.key, method, encodeArguments(arguments)).await<JsString>().toString())
    }

    /** Calls a function that answers at once. The engine has to be ready ([awaitReady]). */
    fun callNow(target: EngineTarget, method: String, vararg arguments: Any?): JsonElement {
        if (!ready) throw EngineException("The CSPro engine is not loaded yet.")
        return unwrap(method, jsCallNow(target.key, method, encodeArguments(arguments)))
    }

    /**
     * Listens for an event of the host: "refresh" (the engine changed what the entry form shows), "userbar"
     * (the buttons of the application changed) or "property" (logic set a property of the page). The handler
     * gets the detail of the event. The engine has to be ready.
     */
    fun onHostEvent(type: String, handler: (JsonElement) -> Unit) {
        val handlers = eventHandlers.getOrPut(type) {
            val list = mutableListOf<(JsonElement) -> Unit>()
            jsOnHostEvent(type) { detail ->
                val element = runCatching { json.parseToJsonElement(detail) }.getOrDefault(JsonNull)
                // a handler may add or remove handlers
                list.toList().forEach { it(element) }
            }
            list
        }

        handlers.add(handler)
    }

    /**
     * Sets what runs before a page in the entry form (question text) has the engine run something, so that
     * logic sees what is typed in the fields. The handler gets the ID of the web view and must not wait.
     */
    fun setBeforePageMessage(handler: (webViewId: Int) -> Unit) = jsSetBeforePageMessage(handler)

    /**
     * Sets what is told when logic asks for another application to run next (execpff). The handler gets the
     * path of the PFF and answers whether the page will run it.
     */
    fun setExecPffHandler(handler: (pffPath: String) -> Boolean) = jsSetExecPffHandler(handler)

    /** False when the page has no service worker (it needs https or localhost): the engine's pages cannot be shown. */
    val pagesAvailable: Boolean get() = ready && jsPagesAvailable()

    /**
     * Shows a page of the engine (question text, help text) in a frame of this page and connects it to the
     * engine: its scripts get the Action Invoker and the CSPro object. Returns the ID of the web view.
     */
    fun showInFrame(frame: HTMLIFrameElement, url: String, fitHeight: Boolean = true): Int = jsShowInFrame(frame, url, fitHeight)

    /** Tells the engine that the page in a frame is gone. Frames that leave the document are released without this. */
    fun releaseFrame(frame: HTMLIFrameElement) = jsReleaseFrame(frame)

    val storageState: StorageState
        get() {
            val state = json.parseToJsonElement(jsStorageState()).jsonObject
            return StorageState(available = state.boolean("available"), exclusive = state.boolean("exclusive"))
        }

    /**
     * Dismisses the dialog of the engine that lies on top, as Escape does. True when a dialog was open, also
     * one that has to stay open: the Back button of the browser belongs to the dialog then.
     */
    fun dismissTopDialog(): Boolean = jsDismissTopDialog()

    /** The buttons that the application shows at present: null, or { shown, items: [{ index, id, text, hasFunction }] }. */
    val userbar: JsonObject? get() = if (ready) json.parseToJsonElement(jsUserbar()) as? JsonObject else null

    private fun unwrap(method: String, envelope: String): JsonElement {
        val answer = json.parseToJsonElement(envelope).jsonObject

        if (answer.boolean("ok")) return answer["value"] ?: JsonNull

        throw EngineException(
            message = answer.string("message").ifEmpty { "'$method' failed." },
            errorName = answer.string("name").ifEmpty { "Error" },
            unsupported = answer.boolean("unsupported"),
        )
    }

    private fun encodeArguments(arguments: Array<out Any?>): String =
        buildJsonArray { arguments.forEach { add(it.toJsonElement()) } }.toString()

    private fun Any?.toJsonElement(): JsonElement = when (this) {
        null -> JsonNull
        is JsonElement -> this
        is String -> JsonPrimitive(this)
        is Boolean -> JsonPrimitive(this)
        is Number -> JsonPrimitive(this)
        is IntArray -> JsonArray(map { JsonPrimitive(it) })
        is Iterable<*> -> JsonArray(map { it.toJsonElement() })
        else -> throw IllegalArgumentException("A value of type ${this::class.simpleName} cannot be passed to the engine.")
    }
}

// ---- reading what the engine gives --------------------------------------------------------------------

fun JsonElement?.asObjectOrNull(): JsonObject? = this as? JsonObject

fun JsonElement?.asArrayOrEmpty(): JsonArray = this as? JsonArray ?: JsonArray(emptyList())

fun JsonElement?.asStringOrNull(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

fun JsonElement?.asBoolean(default: Boolean = false): Boolean = (this as? JsonPrimitive)?.booleanOrNull ?: default

fun JsonElement?.asInt(default: Int = 0): Int =
    (this as? JsonPrimitive)?.let { it.intOrNull ?: it.doubleOrNull?.toInt() } ?: default

fun JsonElement?.asDoubleOrNull(): Double? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

fun JsonObject.string(key: String, default: String = ""): String = this[key].asStringOrNull() ?: default

fun JsonObject.stringOrNull(key: String): String? = this[key].asStringOrNull()

fun JsonObject.boolean(key: String, default: Boolean = false): Boolean = this[key].asBoolean(default)

fun JsonObject.int(key: String, default: Int = 0): Int = this[key].asInt(default)

fun JsonObject.double(key: String, default: Double = 0.0): Double = this[key].asDoubleOrNull() ?: default

fun JsonObject.doubleOrNull(key: String): Double? = this[key].asDoubleOrNull()

fun JsonObject.array(key: String): JsonArray = this[key].asArrayOrEmpty()

fun JsonObject.objects(key: String): List<JsonObject> = array(key).mapNotNull { it as? JsonObject }
