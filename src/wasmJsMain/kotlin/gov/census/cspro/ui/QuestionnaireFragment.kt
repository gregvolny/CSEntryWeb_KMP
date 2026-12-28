package gov.census.cspro.ui

import gov.census.cspro.data.CDEField
import gov.census.cspro.data.EntryPage
import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.util.quietly
import kotlinx.browser.document
import org.w3c.dom.HTMLDivElement
import org.w3c.dom.HTMLElement
import org.w3c.dom.HTMLIFrameElement

private fun jsCurrentYear(): Int = js("new Date().getFullYear()")

/**
 * The entry form: the fields that the engine shows together (one field, or the fields of a block), each
 * with its label, its question text and the input of its capture type.
 *
 * This is the counterpart of the Android CSEntry's QuestionnaireFragment. The form keeps what is typed until
 * the screen is about to ask the engine for something; [applyFieldValues] then hands every answer over, and
 * the engine checks them when it moves.
 *
 * Question text and help text are pages of the engine (HTML that the application's designer wrote, which
 * can run logic through the Action Invoker). They are shown in frames that the page host connects to the
 * engine ([CSEntryRuntime.showInFrame]).
 */
class QuestionnaireFragment : BaseFragment() {

    private val engine = CSProEngineService.getInstance()

    private var root: HTMLDivElement? = null
    private var scroller: HTMLElement? = null
    private var page: EntryPage? = null
    private var inputs: List<FieldInput> = emptyList()
    private val frames = mutableListOf<HTMLIFrameElement>()
    private val fieldBlocks = mutableMapOf<String, HTMLElement>()
    private val noteTexts = mutableMapOf<String, HTMLElement>()
    private val noteButtons = mutableMapOf<String, HTMLElement>()
    private var focusedFieldName: String? = null

    /**
     * The user completed the page: Enter in its last field, or a response chosen in an application that
     * moves on as soon as one is chosen.
     */
    var onAdvanceRequested: (() -> Unit)? = null

    /** The user asks for the note of a field. */
    var onEditNoteRequested: ((CDEField) -> Unit)? = null

    /** The page that is shown. */
    val currentPage: EntryPage? get() = page

    /** The field that the user is in; when none has the focus, the one that the engine is on. */
    val activeField: CDEField?
        get() {
            val shown = page ?: return null

            return shown.fields.firstOrNull { it.name == focusedFieldName }
                ?: shown.fields.getOrNull(shown.currentFieldIndex)
                ?: shown.fields.firstOrNull()
        }

    override fun onCreateView(): Any? {
        val host = document.getElementById("questionnaire-fragment") as? HTMLElement ?: return null
        val element = div("questionnaire-fragment") { id = "questionnaire-root" }

        host.clear()
        host.appendChild(element)

        scroller = host
        root = element
        return element
    }

    override fun onDestroyView() {
        releaseFrames()
        inputs = emptyList()
        page = null
        root = null
        scroller = null
        super.onDestroyView()
    }

    /** Shows a page of the case. What was typed in the page before it is gone: apply it first. */
    fun displayPage(newPage: EntryPage) {
        val container = root ?: return

        releaseFrames()
        fieldBlocks.clear()
        noteTexts.clear()
        noteButtons.clear()
        focusedFieldName = null
        page = newPage

        val context = FieldInputContext(
            showCodes = engine.getDisplayCodesAlongsideLabelsFlag(),
            autoAdvance = engine.getAutoAdvanceOnSelectionFlag(),
            currentYear = jsCurrentYear(),
            onEnter = ::enterPressed,
            onAdvance = { onAdvanceRequested?.invoke() },
        )

        inputs = newPage.fields.map { FieldInput.create(it, context) }
        inputs.lastOrNull()?.isLast = true

        // a frame starts to load when it is part of the page
        val framesToLoad = mutableListOf<Pair<HTMLIFrameElement, String>>()
        val canShowPages = CSEntryRuntime.pagesAvailable
        var hasText = false

        container.clear()

        if (newPage.occurrenceLabel.isNotEmpty()) {
            container.add(div("occurrence-label") { textContent = newPage.occurrenceLabel })
        }

        newPage.questionTextUrl?.takeIf { it.isNotEmpty() }?.let { url ->
            hasText = true
            if (canShowPages) container.add(div("block-question-text") { add(textFrame(url, "Question text", framesToLoad)) })
        }

        newPage.helpTextUrl?.takeIf { it.isNotEmpty() }?.let { url ->
            hasText = true
            if (canShowPages) container.add(helpToggle("toggle-block-help-btn", "Help"), helpPanel("block-help-text", url, container))
        }

        if (newPage.fields.any { !it.questionTextUrl.isNullOrEmpty() || !it.helpTextUrl.isNullOrEmpty() }) hasText = true

        if (hasText && !canShowPages) {
            container.add(paragraph(
                "The question text of this application cannot be shown: the page has to be opened over https, or from localhost.",
                "entry-notice",
            ))
        }

        if (newPage.occurrenceLabel.isNotEmpty() || hasText) container.add(div("block-divider"))

        // one field with many responses gets a box to search them, as on Android
        val single = inputs.singleOrNull()

        if (single != null && single.supportsResponseFilter && single.field.valueSet.size > RESPONSES_WITHOUT_SEARCH && !single.field.isReadOnly) {
            container.add(textInput("search", "response-filter") {
                placeholder = "Search the responses"
                setAttribute("aria-label", "Search the responses")
                on("input") { single.filterResponses(value) }
            })
        }

        val fields = div("fields-container")

        inputs.forEachIndexed { index, input ->
            fields.add(buildField(input, isCurrent = index == newPage.currentFieldIndex, canShowPages, framesToLoad))
        }

        container.add(fields)

        for ((frame, url) in framesToLoad) loadFrame(frame, url)

        scroller?.scrollTop = 0.0
        focusCurrentField()
    }

    /** Shows a line of text in place of the form: no case is being entered. */
    fun showMessage(text: String) {
        val container = root ?: return

        releaseFrames()
        inputs = emptyList()
        page = null
        container.clear()
        container.add(paragraph(text, "entry-notice"))
    }

    private fun buildField(
        input: FieldInput,
        isCurrent: Boolean,
        canShowPages: Boolean,
        framesToLoad: MutableList<Pair<HTMLIFrameElement, String>>,
    ): HTMLElement {
        val field = input.field
        val block = div(if (isCurrent) "field-container current-field" else "field-container") {
            setAttribute("data-field-name", field.name)
        }

        val header = div("question-label-row") { add(div("question-label") { textContent = field.label }) }

        // a field that shows the value of another one has no note of its own
        if (!field.isMirror) {
            val noteButton = button("field-note-button", "\uD83D\uDCDD", "Note") { onEditNoteRequested?.invoke(field) }
            noteButtons[field.name] = noteButton
            header.add(noteButton)
        }

        val helpUrl = field.helpTextUrl?.takeIf { it.isNotEmpty() && canShowPages }
        val help = helpUrl?.let { helpPanel("field-help-text", it, block) }

        if (help != null) header.add(helpToggle("field-help-button", "?"))

        block.add(header, help)

        field.questionTextUrl?.takeIf { it.isNotEmpty() && canShowPages }?.let { url ->
            block.add(div("question-text") { add(textFrame(url, "Question text of ${field.label}", framesToLoad)) })
        }

        block.add(div("field-input-container") { add(input.build()) })

        val note = div("field-note") { onClick { onEditNoteRequested?.invoke(field) } }
        noteTexts[field.name] = note
        block.add(note)
        showNote(field.name, field.note)

        block.on("focusin") {
            focusedFieldName = field.name
            for ((name, other) in fieldBlocks) {
                if (name == field.name) other.classList.add("current-field") else other.classList.remove("current-field")
            }
        }

        fieldBlocks[field.name] = block
        return block
    }

    private fun showNote(fieldName: String, note: String) {
        noteTexts[fieldName]?.let {
            it.textContent = if (note.isEmpty()) "" else "Note: $note"
            it.setVisible(note.isNotEmpty())
        }

        noteButtons[fieldName]?.let {
            if (note.isEmpty()) it.classList.remove("has-note") else it.classList.add("has-note")
        }
    }

    // ----- question text and help text ---------------------------------------------------------------

    private fun textFrame(url: String, title: String, framesToLoad: MutableList<Pair<HTMLIFrameElement, String>>): HTMLIFrameElement {
        val frame = frame("question-text-iframe", title).apply { setAttribute("scrolling", "no") }
        framesToLoad.add(frame to url)
        return frame
    }

    private fun loadFrame(frame: HTMLIFrameElement, url: String) {
        frames.add(frame)

        runCatching { CSEntryRuntime.showInFrame(frame, url, fitHeight = true) }
            .onFailure { println("[QuestionnaireFragment] A page of the engine could not be shown: ${it.message}") }
    }

    // The button that shows and hides the help text that follows it.
    private fun helpToggle(className: String, text: String): HTMLElement =
        button(className, text, "Help") { event ->
            val toggle = event.currentTarget as? HTMLElement
            val panel = toggle?.let { findHelpPanel(it) }

            if (panel != null) {
                val show = panel.hidden
                panel.setVisible(show)
                toggle.setAttribute("aria-expanded", show.toString())

                // the help text is loaded when it is first asked for
                val url = panel.getAttribute("data-url")
                if (show && url != null && panel.firstChild == null) {
                    val frame = frame("question-text-iframe", "Help").apply { setAttribute("scrolling", "no") }
                    panel.add(frame)
                    loadFrame(frame, url)
                }
            }
        }.apply { setAttribute("aria-expanded", "false") }

    private fun helpPanel(className: String, url: String, owner: HTMLElement): HTMLElement =
        div(className) {
            setAttribute("data-url", url)
            setAttribute("data-help-panel", "")
            setVisible(false)
        }.also { helpPanels[owner] = it }

    private val helpPanels = mutableMapOf<HTMLElement, HTMLElement>()

    // the help panel of the block or of the field that the button belongs to
    private fun findHelpPanel(toggle: HTMLElement): HTMLElement? {
        var owner: HTMLElement? = toggle.parentElement as? HTMLElement

        while (owner != null) {
            helpPanels[owner]?.let { return it }
            owner = owner.parentElement as? HTMLElement
        }

        return null
    }

    private fun releaseFrames() {
        for (frame in frames) quietly { CSEntryRuntime.releaseFrame(frame) }
        frames.clear()
        helpPanels.clear()
    }

    // ----- answers ------------------------------------------------------------------------------------

    /**
     * Hands what is entered in the fields of the page to the engine, as the Android CSEntry does before it
     * asks the engine for anything. A field that cannot be changed is left alone.
     *
     * Gives the first field whose entry cannot be a value (an unfinished number or date), or null when
     * every answer was handed over.
     */
    fun applyFieldValues(): CDEField? {
        var refused: CDEField? = null

        for (input in inputs) {
            if (input.field.isReadOnly) continue

            val stored = runCatching { input.apply(engine) }.getOrDefault(true)
            if (!stored && refused == null) refused = input.field
        }

        return refused
    }

    /** Shows the notes of a page that the engine gave again, and keeps what is typed in the fields. */
    fun updateNotes(newPage: EntryPage) {
        val shown = page ?: return

        for (field in newPage.fields) {
            shown.fields.firstOrNull { it.name == field.name }?.note = field.note
            showNote(field.name, field.note)
        }
    }

    /**
     * While the engine works, nothing in the form can be used. A part of the page that cannot be used
     * cannot hold the cursor either, so the field gets it (back) when the form can be used again.
     */
    fun setEnabled(enabled: Boolean) {
        val container = root ?: return

        container.setInert(!enabled)
        if (enabled) container.classList.remove("busy") else container.classList.add("busy")

        if (enabled) focusCurrentField()
    }

    // ----- focus --------------------------------------------------------------------------------------

    private fun enterPressed(input: FieldInput) {
        val next = inputs.drop(inputs.indexOf(input) + 1).firstOrNull { !it.field.isReadOnly }
        if (next != null) next.focus() else onAdvanceRequested?.invoke()
    }

    /**
     * Puts the cursor in the field of the page that had it last, else in the field that the engine is on,
     * else in the first one that can be changed.
     */
    fun focusCurrentField() {
        val shown = page ?: return
        val usable = inputs.filter { !it.field.isReadOnly }

        val target = usable.firstOrNull { it.field.name == focusedFieldName }
            ?: inputs.getOrNull(shown.currentFieldIndex)?.takeIf { !it.field.isReadOnly }
            ?: usable.firstOrNull()

        if (target != null) {
            quietly { target.focus() }
            fieldBlocks[target.field.name]?.scrollIntoViewIfNeeded()
        }
    }

    /** Puts the cursor in a field of the page; used to point at an answer that could not be stored. */
    fun focusField(field: CDEField) {
        inputs.firstOrNull { it.field.name == field.name }?.let { input -> quietly { input.focus() } }
        fieldBlocks[field.name]?.scrollIntoViewIfNeeded()
    }

    private companion object {
        // a list of responses that fits on a screen needs no search box
        const val RESPONSES_WITHOUT_SEARCH = 10
    }
}
