package gov.census.cspro.ui

import gov.census.cspro.data.CDEField
import gov.census.cspro.data.CaptureDateFormat
import gov.census.cspro.data.CaptureType
import gov.census.cspro.data.DateParts
import gov.census.cspro.data.ValueSetEntry
import gov.census.cspro.engine.CSProEngineService
import gov.census.cspro.platform.CSEntryRuntime
import gov.census.cspro.platform.EngineTarget
import gov.census.cspro.platform.asStringOrNull
import kotlinx.browser.document
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.w3c.dom.HTMLElement
import org.w3c.dom.HTMLInputElement
import org.w3c.dom.HTMLSelectElement
import org.w3c.dom.HTMLTextAreaElement
import org.w3c.dom.Node
import org.w3c.dom.events.Event
import org.w3c.dom.events.FocusEvent

// The inputs of the entry form: one kind for each capture type of CSPro.
//
// An input shows the value that the engine gives for a field and, when the engine is about to move, hands
// the answer back in the form that the capture type has, as the widgets of the Android CSEntry do:
//
//   text box, combo box, barcode   the text that is typed (nothing is a blank field)
//   radio buttons, drop down       the place of the chosen response in the list of responses
//   check boxes                    the places of the checked responses
//   toggle button                  the first response, or a blank field
//   date                           the date in the format of the field (yyyyMMdd, ddMMyy, ...)
//   slider                         the number, or a blank field while the slider was never moved
//
// The engine checks the values when it moves (ranges, value sets, the logic of the application); an input
// only refuses what cannot be a value at all, such as "-" in a number, and a box for a number takes no more
// digits than the field has places for, as on Android. What the engine does not take is not a value either:
// apply() gives the answer of the engine.

/** What the inputs of a page share. */
internal class FieldInputContext(
    /** Show the code of a response next to its label. */
    val showCodes: Boolean,
    /** The application moves on as soon as a response is chosen in the last field of the page. */
    val autoAdvance: Boolean,
    /** For reading years of two digits. */
    val currentYear: Int,
    /** Enter was pressed in an input: go to the next input, or leave the page from the last one. */
    val onEnter: (FieldInput) -> Unit,
    /** A response was chosen and the application moves on at once ([autoAdvance]). */
    val onAdvance: () -> Unit,
)

internal abstract class FieldInput(val field: CDEField, protected val context: FieldInputContext) {

    /** True for the last field of the page: its answer can complete the page. */
    var isLast = false

    /** Builds the elements with which the field is answered. */
    abstract fun build(): HTMLElement

    /**
     * Hands the answer to the engine. Answers false, and stores nothing, when what is entered cannot be a
     * value of the field (an unfinished number or date), or when the engine does not take it.
     */
    abstract fun apply(engine: CSProEngineService): Boolean

    abstract fun focus()

    /** True when [filterResponses] narrows a list of responses. */
    open val supportsResponseFilter: Boolean get() = false

    /** Shows only the responses whose label contains the text; all of them for an empty text. */
    open fun filterResponses(text: String) {}

    protected val readOnly: Boolean get() = this.field.isReadOnly

    companion object {
        /** The input for a field, by its capture type. */
        fun create(field: CDEField, context: FieldInputContext): FieldInput {
            val hasResponses = field.valueSet.isNotEmpty()

            return when (field.captureTypeInt) {
                CaptureType.DATA_CAPTURE_RADIO_BUTTON -> if (hasResponses) RadioButtonsInput(field, context) else TextBoxInput(field, context)
                CaptureType.DATA_CAPTURE_CHECK_BOX -> if (hasResponses) CheckBoxesInput(field, context) else TextBoxInput(field, context)
                CaptureType.DATA_CAPTURE_DROP_DOWN -> if (hasResponses) DropDownInput(field, context) else TextBoxInput(field, context)
                CaptureType.DATA_CAPTURE_COMBO_BOX -> if (hasResponses) ComboBoxInput(field, context) else TextBoxInput(field, context)
                CaptureType.DATA_CAPTURE_TOGGLE_BUTTON -> if (hasResponses) ToggleButtonInput(field, context) else TextBoxInput(field, context)
                CaptureType.DATA_CAPTURE_SLIDER -> if (field.isNumeric) SliderInput(field, context) else TextBoxInput(field, context)

                CaptureType.DATA_CAPTURE_DATE -> {
                    val format = CaptureDateFormat.of(field.captureDateFormat)
                    if (format != null) DateInput(field, context, format) else TextBoxInput(field, context)
                }

                // a barcode that cannot be changed is a text box, as on Android
                CaptureType.DATA_CAPTURE_BARCODE -> TextBoxInput(field, context, withBarcodeScanner = !field.isReadOnly)

                CaptureType.DATA_CAPTURE_PHOTO -> CapturedByLogicInput(field, context, "a photo")
                CaptureType.DATA_CAPTURE_SIGNATURE -> CapturedByLogicInput(field, context, "a signature")
                CaptureType.DATA_CAPTURE_AUDIO -> CapturedByLogicInput(field, context, "a recording")

                else -> TextBoxInput(field, context)
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------------------------------------

private val NUMBER = Regex("""[+-]?(\d+\.?\d*|\.\d+)""")

// what can be part of a number: digits, a sign in front, and one decimal point when the field has decimals
internal fun keepNumberCharacters(text: String, allowDecimals: Boolean): String {
    val kept = StringBuilder()
    var hasPoint = false

    for (character in text) {
        when {
            character in '0'..'9' -> kept.append(character)
            character == '-' && kept.isEmpty() -> kept.append(character)
            (character == '.' || character == ',') && allowDecimals && !hasPoint -> {
                kept.append('.')
                hasPoint = true
            }
        }
    }

    return kept.toString()
}

// a number without the ".0" that whole numbers get when they are written as text
internal fun plainNumber(value: Double): String =
    if (value == value.toLong().toDouble()) value.toLong().toString() else value.toString()

/**
 * Whether a number, as it is typed, has no more characters than a numeric field has places for them. The rule
 * is the one of the Android CSEntry: what stands before the decimal point, a sign included, is no longer than
 * the whole part of the field, and what stands after it is no longer than the field has decimals.
 */
internal fun numberTextFits(text: String, integerPartLength: Int, fractionalPartLength: Int): Boolean {
    val point = text.indexOf('.')
    val wholePart = if (point < 0) text.length else point
    val decimals = if (point < 0) 0 else text.length - point - 1

    return wholePart <= integerPartLength && decimals <= fractionalPartLength
}

/** The start of each part of a typed number, as far as [numberTextFits] accepts it. */
internal fun cutNumberText(text: String, integerPartLength: Int, fractionalPartLength: Int): String {
    val point = text.indexOf('.')
    val wholePart = (if (point < 0) text else text.substring(0, point)).take(integerPartLength.coerceAtLeast(0))

    return if (point < 0 || fractionalPartLength <= 0) wholePart else wholePart + "." + text.substring(point + 1).take(fractionalPartLength)
}

// the length of what can be typed in a numeric field: its digits and its decimal point; a sign takes the
// place of a digit
private fun numericTextLength(field: CDEField): Int =
    field.integerPartLength + (if (field.fractionalPartLength > 0) field.fractionalPartLength + 1 else 0)

// the text that a change of a box is about to put in it; null for a change that puts no text in (a deletion)
// and for one that the browser does not describe
private fun insertedText(event: Event): String? = js("(typeof event.data === 'string') ? event.data : null")

private fun HTMLInputElement.acceptNumbersOnly(field: CDEField) {
    val allowDecimals = field.fractionalPartLength > 0
    fun fits(text: String) = numberTextFits(text, field.integerPartLength, field.fractionalPartLength)

    inputMode = if (allowDecimals) "decimal" else "numeric"
    maxLength = numericTextLength(field)

    // As in the Android CSEntry, a change that gives the number more digits than the field has places for is
    // not made: the engine would have no room for the number. The browser says what it is about to do.
    on("beforeinput") { event ->
        val inserted = insertedText(event) ?: return@on
        val start = (selectionStart ?: value.length).coerceIn(0, value.length)
        val end = (selectionEnd ?: start).coerceIn(start, value.length)

        if (!fits(keepNumberCharacters(value.substring(0, start) + inserted + value.substring(end), allowDecimals))) event.preventDefault()
    }

    // what could not be refused beforehand is cut to the field
    on("input") {
        val typed = keepNumberCharacters(value, allowDecimals)
        val shown = if (fits(typed)) typed else cutNumberText(typed, field.integerPartLength, field.fractionalPartLength)
        if (shown != value) value = shown
    }
}

// stores the text of a text box; false when it is not a value that the field can have
private fun storeText(engine: CSProEngineService, field: CDEField, typed: String): Boolean {
    if (field.isNumeric) {
        val text = typed.trim()
        if (text.isNotEmpty() && !NUMBER.matches(text)) return false

        // the engine refuses a number that the field has no room for
        return engine.setFieldValueByName(field.name, text)
    }

    return engine.setFieldValueByName(field.name, if (field.isUpperCase) typed.uppercase() else typed)
}

/** A box to type in: a number, a line of text, or several lines. With a button to scan for the barcode type. */
private class TextBoxInput(field: CDEField, context: FieldInputContext, private val withBarcodeScanner: Boolean = false) :
    FieldInput(field, context) {

    private var line: HTMLInputElement? = null
    private var lines: HTMLTextAreaElement? = null

    override fun build(): HTMLElement {
        val box = div("text-box-input")

        if (!field.isNumeric && field.isMultiline) {
            lines = textArea("field-input-text android-style field-input-multiline") {
                value = field.value
                readOnly = this@TextBoxInput.readOnly
                rows = 4
                if (field.alphaLength > 0) maxLength = field.alphaLength
                if (field.isUpperCase) style.textTransform = "uppercase"

                // Enter starts a new line; Ctrl+Enter is the Enter of a single line
                onKeyDown { event ->
                    if (event.key == "Enter" && (event.ctrlKey || event.metaKey)) {
                        event.preventDefault()
                        context.onEnter(this@TextBoxInput)
                    }
                }
            }

            box.add(lines)
        } else {
            line = textInput("text", "field-input-text android-style") {
                value = field.value
                readOnly = this@TextBoxInput.readOnly
                autocomplete = "off"
                setAttribute("aria-label", field.label)

                if (field.isNumeric) {
                    acceptNumbersOnly(field)
                } else {
                    if (field.alphaLength > 0) maxLength = field.alphaLength
                    if (field.isUpperCase) style.textTransform = "uppercase"
                }

                onKeyDown { event ->
                    if (event.key == "Enter") {
                        event.preventDefault()
                        context.onEnter(this@TextBoxInput)
                    }
                }
            }

            box.add(line)

            if (withBarcodeScanner) {
                box.add(button("btn btn-secondary barcode-scan-button", "Scan", "Scan a barcode") { scanBarcode() })
            }
        }

        return box
    }

    private fun scanBarcode() {
        MainScope().launch {
            val text = runCatching {
                CSEntryRuntime.call(
                    EngineTarget.Host, "ui.barcodeRead",
                    buildJsonObject { put("message", field.label) },
                    CSEntryRuntime.HOST_CAN_WAIT,
                ).asStringOrNull()
            }.getOrNull()

            if (!text.isNullOrEmpty()) {
                if (field.isNumeric) {
                    val number = keepNumberCharacters(text, field.fractionalPartLength > 0)

                    if (!numberTextFits(number, field.integerPartLength, field.fractionalPartLength)) {
                        DialogHelper.showAlert(field.label, "The barcode has more digits than the field has places for: $text")
                        return@launch
                    }

                    line?.value = number
                } else {
                    line?.value = text
                }

                if (context.autoAdvance && isLast) context.onAdvance()
            }
        }
    }

    private val typed: String get() = line?.value ?: lines?.value ?: ""

    override fun apply(engine: CSProEngineService): Boolean = storeText(engine, field, typed)

    override fun focus() {
        line?.let {
            it.focus()
            it.select()
        }
        lines?.focus()
    }
}

// ---------------------------------------------------------------------------------------------------------
// responses to choose from
// ---------------------------------------------------------------------------------------------------------

// A row for one response, with a radio button or a check box in front of it. Gives the row and the mark.
private class ResponseRow(val index: Int, val entry: ValueSetEntry, markClass: String, showCodes: Boolean) {
    val mark = span(markClass)

    val row = div("value-row highlighted") {
        add(
            div("value-indicator") { add(mark) },
            div("value-content") {
                if (showCodes && entry.code.isNotEmpty()) add(span("value-code", entry.code))
                entry.imagePath?.takeIf { it.isNotEmpty() }?.let { add(image("value-image", it)) }
                add(span("value-label", entry.label) { cssColorOrNull(entry.textColor)?.let { style.color = it } })
            },
        )
    }

    var checked: Boolean = false
        set(value) {
            field = value
            if (value) mark.classList.add("checked") else mark.classList.remove("checked")
            row.setAttribute("aria-checked", value.toString())
        }

    fun matches(filter: String): Boolean = filter.isEmpty() || entry.label.contains(filter, ignoreCase = true)
}

private abstract class ResponsesInput(field: CDEField, context: FieldInputContext) : FieldInput(field, context) {

    protected lateinit var rows: List<ResponseRow>

    protected fun buildRows(markClass: String, rowRole: String, listRole: String, onChoose: (ResponseRow) -> Unit): HTMLElement {
        rows = field.valueSet.mapIndexed { index, entry -> ResponseRow(index, entry, markClass, context.showCodes) }

        return div("value-set") {
            setAttribute("role", listRole)
            setAttribute("aria-label", field.label)

            for (row in rows) {
                // a response that stands for a range of values is shown, and cannot be chosen
                val canChoose = !readOnly && row.entry.isSelectable

                if (canChoose) {
                    row.row.actsAsButton(rowRole)
                    row.row.onClick { onChoose(row) }
                } else {
                    row.row.setAttribute("role", rowRole)
                    row.row.setAttribute("aria-disabled", "true")
                    row.row.classList.add("disabled")
                }

                add(row.row)
            }
        }
    }

    override val supportsResponseFilter: Boolean get() = true

    override fun filterResponses(text: String) {
        val filter = text.trim()
        for (row in rows) row.row.setVisible(row.matches(filter))
    }

    override fun focus() {
        val row = rows.firstOrNull { it.checked } ?: rows.firstOrNull { it.row.tabIndex == 0 } ?: return
        if (row.row.tabIndex == 0) row.row.focus() else row.row.scrollIntoViewIfNeeded()
    }
}

private class RadioButtonsInput(field: CDEField, context: FieldInputContext) : ResponsesInput(field, context) {

    private var selected = field.selectedIndex

    override fun build(): HTMLElement {
        val list = buildRows("ct-radio-button", "radio", "radiogroup") { row ->
            if (selected != row.index) {
                choose(row.index)
                if (context.autoAdvance && isLast) context.onAdvance()
            }
        }

        choose(selected)
        return list
    }

    private fun choose(index: Int) {
        selected = index
        for (row in rows) row.checked = row.index == index
    }

    // as on Android, a field in which nothing is chosen keeps the value that it has
    override fun apply(engine: CSProEngineService): Boolean =
        selected !in rows.indices || engine.setFieldSelectedIndex(field.name, selected)
}

private class CheckBoxesInput(field: CDEField, context: FieldInputContext) : ResponsesInput(field, context) {

    private val checked = field.checkedIndices.toMutableSet()
    private val limit = field.maxCheckboxSelections.takeIf { it in 1 until Int.MAX_VALUE }
    private var limitNotice: HTMLElement? = null

    override fun build(): HTMLElement {
        val list = buildRows("ct-check-box", "checkbox", "group") { row -> toggle(row) }

        for (row in rows) row.checked = row.index in checked

        if (limit == null) return list

        limitNotice = paragraph(if (limit == 1) "Choose one response at most." else "Choose $limit responses at most.", "field-hint").apply { setVisible(false) }
        return div { add(list, limitNotice) }
    }

    private fun toggle(row: ResponseRow) {
        if (row.index in checked) {
            checked.remove(row.index)
        } else {
            if (limit != null && checked.size >= limit) {
                limitNotice?.setVisible(true)
                return
            }

            checked.add(row.index)
        }

        row.checked = row.index in checked
        limitNotice?.setVisible(false)
    }

    override fun apply(engine: CSProEngineService): Boolean =
        engine.setFieldCheckedIndices(field.name, checked.filter { it in rows.indices }.sorted())
}

/** A list that opens: the choice of the browser, which works with the keyboard and on a telephone. */
private class DropDownInput(field: CDEField, context: FieldInputContext) : FieldInput(field, context) {

    private var list: HTMLSelectElement? = null

    override fun build(): HTMLElement {
        val control = select("field-select field-drop-down") {
            setAttribute("aria-label", field.label)
            disabled = readOnly

            // the first line stands for "nothing chosen"
            appendChild(option("", "", selected = field.selectedIndex < 0))

            field.valueSet.forEachIndexed { index, entry ->
                val text = if (context.showCodes && entry.code.isNotEmpty()) "${entry.code} - ${entry.label}" else entry.label
                appendChild(option(index.toString(), text, selected = index == field.selectedIndex).apply { disabled = !entry.isSelectable })
            }

            on("change") {
                if (value.isNotEmpty() && context.autoAdvance && isLast) context.onAdvance()
            }
        }

        list = control
        return control
    }

    override fun apply(engine: CSProEngineService): Boolean {
        val index = list?.value?.toIntOrNull()
        return index == null || index !in field.valueSet.indices || engine.setFieldSelectedIndex(field.name, index)
    }

    override fun focus() {
        list?.focus()
    }
}

/** A text box with the responses under it: a value can be typed, or taken from the list. */
private class ComboBoxInput(field: CDEField, context: FieldInputContext) : FieldInput(field, context) {

    private var text: HTMLInputElement? = null
    private var panel: HTMLElement? = null
    private val lines = mutableListOf<Pair<ValueSetEntry, HTMLElement>>()

    override fun build(): HTMLElement {
        val input = textInput("text", "combobox-text-input field-input-text") {
            value = field.value
            readOnly = this@ComboBoxInput.readOnly
            autocomplete = "off"
            setAttribute("aria-label", field.label)

            if (field.isNumeric) {
                acceptNumbersOnly(field)
            } else {
                if (field.alphaLength > 0) maxLength = field.alphaLength
                if (field.isUpperCase) style.textTransform = "uppercase"
            }

            on("input") { markChosenLine() }

            onKeyDown { event ->
                when (event.key) {
                    "Enter" -> {
                        event.preventDefault()
                        showPanel(false)
                        context.onEnter(this@ComboBoxInput)
                    }
                    "ArrowDown" -> if (!this@ComboBoxInput.readOnly) showPanel(true)
                    "Escape" -> showPanel(false)
                }
            }
        }

        val table = (document.createElement("table") as HTMLElement).styled("select-table")
        val body = document.createElement("tbody") as HTMLElement
        table.add(body)

        // the code of a response is shown when the application asks for codes, and for a response without a label
        fun shownCode(entry: ValueSetEntry): String = if (context.showCodes || entry.label.isEmpty()) entry.code else ""

        val withCodes = field.valueSet.any { shownCode(it).isNotEmpty() }

        for (entry in field.valueSet) {
            val line = (document.createElement("tr") as HTMLElement).styled("tab-row")
            val label = (document.createElement("td") as HTMLElement).styled("value-label")

            if (withCodes) {
                line.add((document.createElement("td") as HTMLElement).styled("value-code").apply { textContent = shownCode(entry) })
            }

            entry.imagePath?.takeIf { it.isNotEmpty() }?.let { label.add(image("value-image value-image-small", it)) }
            label.add(span("value-text", entry.label))
            cssColorOrNull(entry.textColor)?.let { label.style.color = it }
            line.add(label)

            // a response that stands for a range of values is only shown: the value is typed
            if (!readOnly && entry.isSelectable) {
                line.actsAsButton("option")
                line.onClick {
                    input.value = entry.code.trim()
                    markChosenLine()
                    showPanel(false)
                    if (context.autoAdvance && isLast) context.onAdvance() else input.focus()
                }
            } else {
                line.classList.add("disabled")
            }

            lines.add(entry to line)
            body.add(line)
        }

        val list = div("combobox-dropdown-panel") { add(table) }

        text = input
        panel = list
        markChosenLine()

        return div("cspro-combobox-widget") {
            add(
                div("combobox-input-row") {
                    add(
                        input,
                        button("combobox-dropdown-toggle", "\u25BC", "Show the responses") {
                            showPanel(panel?.classList?.contains("show") != true)
                        }.apply { disabled = this@ComboBoxInput.readOnly },
                    )
                },
                list,
            )

            // the list closes when the focus leaves the box
            on("focusout") { event ->
                val goesTo = (event as? FocusEvent)?.relatedTarget as? Node
                if (goesTo == null || !contains(goesTo)) showPanel(false)
            }
        }
    }

    private fun showPanel(show: Boolean) {
        val list = panel ?: return
        if (show) list.classList.add("show") else list.classList.remove("show")
    }

    private fun markChosenLine() {
        val typed = text?.value?.trim() ?: ""

        for ((entry, line) in lines) {
            val chosen = typed.isNotEmpty() && entry.isSelectable && sameValue(entry.code.trim(), typed)
            if (chosen) line.classList.add("active") else line.classList.remove("active")
        }
    }

    // 1 and 01 are the same code of a numeric field
    private fun sameValue(code: String, typed: String): Boolean =
        if (field.isNumeric) code.toDoubleOrNull() != null && code.toDoubleOrNull() == typed.toDoubleOrNull() else code == typed

    override fun apply(engine: CSProEngineService): Boolean = storeText(engine, field, text?.value ?: "")

    override fun focus() {
        text?.let {
            it.focus()
            it.select()
        }
    }
}

/** A switch for a field with one response: on stores the response, off leaves the field blank. */
private class ToggleButtonInput(field: CDEField, context: FieldInputContext) : FieldInput(field, context) {

    private var isOn = field.selectedIndex == 0
    private var switch: HTMLElement? = null

    override fun build(): HTMLElement {
        val response = field.valueSet.first()

        val control = button("toggle-switch", "", response.label) {
            isOn = !isOn
            show()
        }.apply {
            setAttribute("role", "switch")
            disabled = readOnly
            add(span("toggle-switch-thumb"))
        }

        switch = control
        show()

        return div("toggle-input") {
            add(control, span("value-label", response.label) { cssColorOrNull(response.textColor)?.let { style.color = it } })
        }
    }

    private fun show() {
        val control = switch ?: return
        if (isOn) control.classList.add("on") else control.classList.remove("on")
        control.setAttribute("aria-checked", isOn.toString())
    }

    override fun apply(engine: CSProEngineService): Boolean =
        if (isOn) engine.setFieldSelectedIndex(field.name, 0) else engine.setFieldBlank(field.name)

    override fun focus() {
        switch?.focus()
    }
}

// ---------------------------------------------------------------------------------------------------------
// dates and sliders
// ---------------------------------------------------------------------------------------------------------

/**
 * A date. A format with day, month and year gets the date picker of the browser; the others (month and
 * year, day and month, and so on) get one box for each part that the format has, in its order.
 */
private class DateInput(field: CDEField, context: FieldInputContext, private val format: CaptureDateFormat) : FieldInput(field, context) {

    private var picker: HTMLInputElement? = null
    private val partBoxes = mutableListOf<Pair<CaptureDateFormat.Kind, HTMLInputElement>>()

    override fun build(): HTMLElement {
        val stored = format.parse(field.value, context.currentYear)

        if (format.isFullDate) {
            val control = textInput("date", "field-input-text android-style field-input-date") {
                value = stored?.let(CaptureDateFormat::toIsoDate) ?: ""
                readOnly = this@DateInput.readOnly
                setAttribute("aria-label", field.label)
                min = "0001-01-01"
                max = "9999-12-31"

                onKeyDown { event ->
                    if (event.key == "Enter") {
                        event.preventDefault()
                        context.onEnter(this@DateInput)
                    }
                }
            }

            picker = control
            return control
        }

        return div("date-parts") {
            for (kind in format.kinds) {
                val (name, number, digits, highest) = when (kind) {
                    CaptureDateFormat.Kind.Day -> PartBox("Day", stored?.day, 2, 31)
                    CaptureDateFormat.Kind.Month -> PartBox("Month", stored?.month, 2, 12)
                    CaptureDateFormat.Kind.Year -> PartBox("Year", stored?.year, 4, 9999)
                }

                val box = textInput("text", "field-input-text android-style date-part") {
                    value = number?.toString() ?: ""
                    readOnly = this@DateInput.readOnly
                    inputMode = "numeric"
                    maxLength = digits
                    placeholder = name
                    setAttribute("aria-label", "${field.label}: $name")
                    setAttribute("data-highest", highest.toString())

                    on("input") {
                        val kept = value.filter { it in '0'..'9' }
                        if (kept != value) value = kept
                    }

                    onKeyDown { event ->
                        if (event.key == "Enter") {
                            event.preventDefault()
                            context.onEnter(this@DateInput)
                        }
                    }
                }

                partBoxes.add(kind to box)
                add(div("date-part-box") { add(span("date-part-label", name), box) })
            }
        }
    }

    private data class PartBox(val name: String, val number: Int?, val digits: Int, val highest: Int)

    override fun apply(engine: CSProEngineService): Boolean {
        val date: DateParts? = if (format.isFullDate) {
            val text = picker?.value ?: ""
            if (text.isEmpty()) null else (CaptureDateFormat.fromIsoDate(text) ?: return false)
        } else {
            val typed = partBoxes.associate { (kind, box) -> kind to box.value.trim() }

            if (typed.values.all { it.isEmpty() }) {
                null
            } else {
                // a year of two digits is typed as it is stored
                val year = typed[CaptureDateFormat.Kind.Year]?.toIntOrNull()?.let {
                    if (it < 100 && format.yearDigits == 2) CaptureDateFormat.expandYear(it, context.currentYear) else it
                }

                DateParts(
                    year = year,
                    month = typed[CaptureDateFormat.Kind.Month]?.toIntOrNull(),
                    day = typed[CaptureDateFormat.Kind.Day]?.toIntOrNull(),
                )
            }
        }

        // no date is a blank field
        val text = if (date == null) "" else (format.format(date) ?: return false)

        return engine.setFieldValueByName(field.name, text)
    }

    override fun focus() {
        (picker ?: partBoxes.firstOrNull()?.second)?.focus()
    }
}

/** A slider between the least and the greatest value of the field. It has no value until it is moved. */
private class SliderInput(field: CDEField, context: FieldInputContext) : FieldInput(field, context) {

    private var slider: HTMLInputElement? = null
    private var shown: HTMLElement? = null
    private var hasValue = field.numericValue != null

    override fun build(): HTMLElement {
        val least = field.sliderMin
        val greatest = if (field.sliderMax > least) field.sliderMax else least + 100

        val control = textInput("range", "field-input-slider") {
            min = plainNumber(least)
            max = plainNumber(greatest)
            step = if (field.sliderStep > 0) plainNumber(field.sliderStep) else "1"
            value = plainNumber(field.numericValue ?: least)
            disabled = this@SliderInput.readOnly
            setAttribute("aria-label", field.label)

            on("input") {
                hasValue = true
                show()
            }

            // a click on the place where the slider already is also gives the value
            on("pointerdown") {
                hasValue = true
                show()
            }
        }

        slider = control
        shown = span("slider-value")
        show()

        return div("slider-container") { add(span("slider-limit", plainNumber(least)), control, span("slider-limit", plainNumber(greatest)), shown) }
    }

    private fun show() {
        shown?.textContent = if (hasValue) slider?.value ?: "" else "\u2014"
    }

    override fun apply(engine: CSProEngineService): Boolean {
        val value = slider?.value
        return if (hasValue && value != null) engine.setFieldValueByName(field.name, value) else engine.setFieldBlank(field.name)
    }

    override fun focus() {
        slider?.focus()
    }
}

/**
 * A field whose capture type is a photo, a signature or a recording. The form has no control for these:
 * an application takes them with logic (Image.takePhoto, Image.captureSignature, Audio.record), which this
 * engine runs.
 */
private class CapturedByLogicInput(field: CDEField, context: FieldInputContext, private val what: String) : FieldInput(field, context) {

    override fun build(): HTMLElement =
        paragraph("This field holds $what. The entry form has no control for it: the application takes it with its logic.", "field-hint")

    override fun apply(engine: CSProEngineService): Boolean = true

    override fun focus() {}
}
