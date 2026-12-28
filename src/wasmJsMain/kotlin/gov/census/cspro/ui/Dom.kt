package gov.census.cspro.ui

import kotlinx.browser.document
import org.w3c.dom.Element
import org.w3c.dom.HTMLButtonElement
import org.w3c.dom.HTMLDivElement
import org.w3c.dom.HTMLElement
import org.w3c.dom.HTMLIFrameElement
import org.w3c.dom.HTMLImageElement
import org.w3c.dom.HTMLInputElement
import org.w3c.dom.HTMLOptionElement
import org.w3c.dom.HTMLSelectElement
import org.w3c.dom.HTMLSpanElement
import org.w3c.dom.HTMLTextAreaElement
import org.w3c.dom.events.Event
import org.w3c.dom.events.KeyboardEvent

// Small helpers for building the screens.
//
// The screens are built from elements, not from HTML text: what an application or a data file names (labels,
// codes, case keys, notes) is put on the page as text, so it can hold any character and never becomes markup.

internal fun div(className: String = "", build: HTMLDivElement.() -> Unit = {}): HTMLDivElement =
    (document.createElement("div") as HTMLDivElement).styled(className).apply(build)

internal fun span(className: String = "", text: String = "", build: HTMLSpanElement.() -> Unit = {}): HTMLSpanElement =
    (document.createElement("span") as HTMLSpanElement).styled(className).apply {
        if (text.isNotEmpty()) textContent = text
        build()
    }

internal fun heading(level: Int, text: String, className: String = ""): HTMLElement =
    (document.createElement("h$level") as HTMLElement).styled(className).apply { textContent = text }

internal fun paragraph(text: String, className: String = ""): HTMLElement =
    (document.createElement("p") as HTMLElement).styled(className).apply { textContent = text }

internal fun button(className: String, text: String, title: String = "", onClick: (Event) -> Unit = {}): HTMLButtonElement =
    (document.createElement("button") as HTMLButtonElement).styled(className).apply {
        type = "button"
        textContent = text
        if (title.isNotEmpty()) {
            this.title = title
            setAttribute("aria-label", title)
        }
        addEventListener("click", { event -> onClick(event) })
    }

internal fun textInput(type: String, className: String = "", build: HTMLInputElement.() -> Unit = {}): HTMLInputElement =
    (document.createElement("input") as HTMLInputElement).styled(className).apply {
        this.type = type
        build()
    }

internal fun textArea(className: String = "", build: HTMLTextAreaElement.() -> Unit = {}): HTMLTextAreaElement =
    (document.createElement("textarea") as HTMLTextAreaElement).styled(className).apply(build)

internal fun select(className: String = "", build: HTMLSelectElement.() -> Unit = {}): HTMLSelectElement =
    (document.createElement("select") as HTMLSelectElement).styled(className).apply(build)

internal fun option(value: String, text: String, selected: Boolean = false): HTMLOptionElement =
    (document.createElement("option") as HTMLOptionElement).apply {
        this.value = value
        textContent = text
        this.selected = selected
    }

internal fun image(className: String, source: String, description: String = ""): HTMLImageElement =
    (document.createElement("img") as HTMLImageElement).styled(className).apply {
        src = source
        alt = description
    }

internal fun frame(className: String, title: String): HTMLIFrameElement =
    (document.createElement("iframe") as HTMLIFrameElement).styled(className).apply {
        this.title = title
    }

internal fun <T : HTMLElement> T.styled(className: String): T {
    if (className.isNotEmpty()) this.className = className
    return this
}

/** Adds the elements that are not null, in order. */
internal fun <T : Element> T.add(vararg children: Element?): T {
    for (child in children) {
        if (child != null) appendChild(child)
    }
    return this
}

internal fun Element.clear() {
    while (true) {
        removeChild(firstChild ?: break)
    }
}

internal fun HTMLElement.setVisible(visible: Boolean) {
    hidden = !visible
}

internal fun Element.onClick(handler: (Event) -> Unit) = addEventListener("click", { event -> handler(event) })

private fun jsIsSame(first: JsAny?, second: JsAny?): Boolean = js("first === second")

/** True when the event happened on the element itself, not on something inside it. */
internal fun Event.isOn(element: Element): Boolean = jsIsSame(target, element)

internal fun Element.on(type: String, handler: (Event) -> Unit) = addEventListener(type, { event -> handler(event) })

/** Calls the handler with the name of the key that was pressed: "Enter", " ", "Escape", "ArrowDown". */
internal fun Element.onKeyDown(handler: (KeyboardEvent) -> Unit) =
    addEventListener("keydown", { event -> (event as? KeyboardEvent)?.let(handler) })

/** Makes a row that is not a button behave as one: it takes the focus, and Enter and the space bar click it. */
internal fun HTMLElement.actsAsButton(role: String = "button") {
    tabIndex = 0
    setAttribute("role", role)
    onKeyDown { event ->
        if (event.key == "Enter" || event.key == " ") {
            event.preventDefault()
            click()
        }
    }
}

/** Stops everything inside from being used (clicked, typed in, focused) while it is set. */
internal fun HTMLElement.setInert(inert: Boolean) {
    if (inert) setAttribute("inert", "") else removeAttribute("inert")
}

private fun jsScrollIntoView(element: Element): Unit = js("{ element.scrollIntoView({ block: 'nearest' }); }")

internal fun Element.scrollIntoViewIfNeeded() = jsScrollIntoView(this)

/** The color of a response as CSS; null for black, which is the color that a response has when none was given. */
internal fun cssColorOrNull(argb: Int): String? {
    val rgb = argb and 0xFFFFFF
    return if (rgb == 0) null else "#" + rgb.toString(16).padStart(6, '0')
}

// ---- icons ---------------------------------------------------------------------------------------------

/** The outlines of the icons of the toolbars (Material icons, 24 by 24). */
internal object Icons {
    const val MENU = "M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z"
    const val BACK = "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"
    const val CLOSE = "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
    const val MORE = "M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"
    const val NOTE = "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
    const val SAVE = "M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"
    const val SYNC = "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"
    const val ADD = "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"
    const val DELETE = "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"
    const val VIEW = "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
    const val FOLDER = "M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"
    const val FILE = "M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z"
}

// the icons are fixed texts of this file, so they can be set as markup
private fun svgIcon(path: String, size: Int): String =
    """<svg width="$size" height="$size" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="$path"/></svg>"""

/** A button that shows an icon; the title says what it does, also to a screen reader. */
internal fun iconButton(className: String, iconPath: String, title: String, size: Int = 24, onClick: (Event) -> Unit = {}): HTMLButtonElement =
    button(className, "", title, onClick).apply { innerHTML = svgIcon(iconPath, size) }

internal fun icon(className: String, iconPath: String, size: Int = 24): HTMLSpanElement =
    span(className).apply { innerHTML = svgIcon(iconPath, size) }

// ---- leaving the page ----------------------------------------------------------------------------------

private fun jsWarnBeforeLeaving(warn: Boolean): Unit =
    js("{ window.onbeforeunload = warn ? (event => { event.preventDefault(); event.returnValue = ''; }) : null; }")

/**
 * Has the browser ask before the page is left (closed, loaded again, or gone back from), for the time in
 * which leaving would lose something: a case that is being entered. The browser words the question itself.
 */
internal fun warnBeforeLeavingPage(warn: Boolean) = jsWarnBeforeLeaving(warn)

// ---- menus ---------------------------------------------------------------------------------------------

/** A line of a menu. A line with an empty text is a divider. */
internal class MenuItem(val text: String, val action: () -> Unit = {}) {
    companion object {
        val DIVIDER = MenuItem("")
    }
}

private var menusCloseOnOutsideClick = false

private fun closeOpenMenus() {
    val open = document.querySelectorAll(".dropdown-menu:not(.hidden)")
    for (i in 0 until open.length) (open.item(i) as? HTMLElement)?.classList?.add("hidden")
}

/**
 * A button with three dots that opens a menu. The lines are asked for each time the menu opens, so that
 * they follow what the application allows at that moment.
 */
internal fun menuButton(
    title: String,
    items: () -> List<MenuItem>,
    buttonClass: String = "toolbar-action-btn toolbar-menu-btn",
): HTMLElement {
    // one listener for all the menus of the page
    if (!menusCloseOnOutsideClick) {
        menusCloseOnOutsideClick = true
        document.addEventListener("click", { closeOpenMenus() })
        document.addEventListener("keydown", { event -> if ((event as? KeyboardEvent)?.key == "Escape") closeOpenMenus() })
    }

    val menu = div("dropdown-menu hidden") { setAttribute("role", "menu") }

    val opener = iconButton(buttonClass, Icons.MORE, title) { event ->
        event.stopPropagation()

        val wasOpen = !menu.classList.contains("hidden")
        closeOpenMenus()
        if (wasOpen) return@iconButton

        menu.clear()

        // a divider is shown between lines only
        var dividerWaiting = false

        for (item in items()) {
            if (item.text.isEmpty()) {
                dividerWaiting = menu.firstChild != null
                continue
            }

            if (dividerWaiting) {
                menu.add(div("dropdown-divider"))
                dividerWaiting = false
            }

            menu.add(button("dropdown-item", item.text) { click ->
                click.stopPropagation()
                menu.classList.add("hidden")
                item.action()
            }.apply { setAttribute("role", "menuitem") })
        }

        if (menu.firstChild != null) menu.classList.remove("hidden")
    }

    opener.setAttribute("aria-haspopup", "menu")

    return div("dropdown-menu-container") { add(opener, menu) }
}
