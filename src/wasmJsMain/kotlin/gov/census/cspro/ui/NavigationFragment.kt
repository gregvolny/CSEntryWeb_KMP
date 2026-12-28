package gov.census.cspro.ui

import gov.census.cspro.data.CaseTreeNode
import kotlinx.browser.document
import org.w3c.dom.HTMLDivElement
import org.w3c.dom.HTMLElement

/**
 * The case tree: the case that is being entered as its levels, groups, occurrences and fields, with the
 * value of each field. A click on a field asks the engine to go there.
 *
 * This is the counterpart of the Android CSEntry's NavigationFragment, and has its two options: the items
 * are shown by their labels or by their names, and in a system controlled application the fields that
 * were skipped are left out unless the user asks for them. The browser keeps both choices.
 */
class NavigationFragment : BaseFragment() {

    private var root: HTMLDivElement? = null
    private var tree: HTMLElement? = null
    private var caseTree: CaseTreeNode? = null
    private var filter = ""

    private var showLabels = Preferences.caseTreeShowsLabels
    private var showSkippedFields = Preferences.caseTreeShowsSkippedFields

    /**
     * Whether the application that is open is system controlled. Only then can skipped fields be left out:
     * an operator controlled application colors its fields differently, and fields would disappear from the
     * tree as the user moves back.
     */
    var systemControlled = true
        set(value) {
            field = value
            render()
        }

    private val hidesSkippedFields: Boolean get() = systemControlled && !showSkippedFields

    // the groups that the user opened or closed, by the ID of the node; the others follow the current field
    private val expandedByUser = mutableMapOf<Int, Boolean>()

    /** The user chose a field of the tree. */
    var onFieldChosen: ((CaseTreeNode) -> Unit)? = null

    /** The user closed the tree. */
    var onCloseRequested: (() -> Unit)? = null

    override fun onCreateView(): Any? {
        val host = document.getElementById("navigation-fragment") as? HTMLElement ?: return null
        val list = div("case-tree") { setAttribute("role", "tree") }

        val element = div("navigation-fragment") {
            id = "navigation-root"
            add(
                div("navigation-header") {
                    add(
                        div("nav-header-row") {
                            add(
                                heading(3, "Case Navigation"),
                                menuButton("Options of the case tree", ::optionItems, buttonClass = "btn-close-nav"),
                                iconButton("btn-close-nav", Icons.CLOSE, "Close", size = 20) { onCloseRequested?.invoke() },
                            )
                        },
                        div("navigation-search") {
                            add(textInput("search") {
                                placeholder = "Search items..."
                                setAttribute("aria-label", "Search the case tree")
                                on("input") {
                                    filter = value.trim()
                                    render()
                                }
                            })
                        },
                    )
                },
                list,
            )
        }

        host.clear()
        host.appendChild(element)

        tree = list
        root = element
        return element
    }

    override fun onDestroyView() {
        root = null
        tree = null
        caseTree = null
        super.onDestroyView()
    }

    /** Shows the tree that the engine gives; nothing when no case is being entered. */
    fun showCaseTree(node: CaseTreeNode?) {
        caseTree = node
        render()
    }

    private fun optionItems(): List<MenuItem> = buildList {
        add(MenuItem(if (showLabels) "Show Names" else "Show Labels") {
            showLabels = !showLabels
            Preferences.caseTreeShowsLabels = showLabels
            render()
        })

        if (systemControlled) {
            add(MenuItem(if (showSkippedFields) "Hide Skipped Fields" else "Show Skipped Fields") {
                showSkippedFields = !showSkippedFields
                Preferences.caseTreeShowsSkippedFields = showSkippedFields
                render()
            })
        }
    }

    /** While the engine works, the tree cannot be used. */
    fun setEnabled(enabled: Boolean) {
        root?.setInert(!enabled)
    }

    private fun render() {
        val list = tree ?: return
        list.clear()

        val top = caseTree ?: return
        var current: HTMLElement? = null

        fun addNode(node: CaseTreeNode, depth: Int) {
            if (!isShown(node) || !matchesFilter(node)) return

            val isField = node.type == CaseTreeNode.ITEM_FIELD
            val hasChildren = node.children.any(::isShown)
            val open = filter.isNotEmpty() || isExpanded(node)
            val text = textOf(node)

            val row = div(nodeClasses(node)) {
                style.paddingLeft = "${depth * 16 + 12}px"
                setAttribute("role", "treeitem")
                setAttribute("aria-level", (depth + 1).toString())

                if (isField) {
                    add(span("node-label", text))
                    if (node.value.isNotEmpty()) add(span("node-value", node.value))
                } else {
                    if (hasChildren) {
                        add(span("expand-icon", if (open) "\u25BC" else "\u25B6"))
                        setAttribute("aria-expanded", open.toString())
                    }

                    add(span("node-label", text))

                    // the number of occurrences of a group that repeats
                    val occurrences = node.children.count { it.type == CaseTreeNode.ITEM_GROUP_OCCURRENCE }
                    if (occurrences > 0) add(span("occurrence-badge", occurrences.toString()))
                }
            }

            row.actsAsButton("treeitem")
            row.onClick {
                if (isField) {
                    onFieldChosen?.invoke(node)
                } else if (hasChildren) {
                    expandedByUser[node.id] = !open
                    render()
                }
            }

            if (node.color == CaseTreeNode.FRM_FIELDCOLOR_CURRENT) current = row

            list.add(row)

            if (open) {
                for (child in node.children) addNode(child, depth + 1)
            }
        }

        addNode(top, 0)

        current?.scrollIntoViewIfNeeded()
    }

    // a group is open when the user opened it, or when it holds the field that the engine is on;
    // the levels are open from the start
    private fun isExpanded(node: CaseTreeNode): Boolean =
        expandedByUser[node.id] ?: (node.type == CaseTreeNode.ITEM_LEVEL || node.isCurrentGroup)

    // the label of an item, or its name when the user asked for names
    private fun textOf(node: CaseTreeNode): String = if (showLabels || node.name.isEmpty()) node.label else node.name

    // a field that was skipped is left out, with what is under it, unless the user asked for skipped fields
    private fun isShown(node: CaseTreeNode): Boolean =
        node.visible && !(hidesSkippedFields && node.color == CaseTreeNode.FRM_FIELDCOLOR_SKIPPED)

    // with a search text, a node is shown when its text or value has the text, or when a node under it does
    private fun matchesFilter(node: CaseTreeNode): Boolean {
        if (filter.isEmpty()) return true

        return textOf(node).contains(filter, ignoreCase = true) ||
            node.value.contains(filter, ignoreCase = true) ||
            node.children.any { isShown(it) && matchesFilter(it) }
    }

    private fun nodeClasses(node: CaseTreeNode): String = buildString {
        append("tree-node")
        append(if (node.type == CaseTreeNode.ITEM_FIELD) " field-node" else " group-node")

        when (node.color) {
            CaseTreeNode.FRM_FIELDCOLOR_CURRENT -> append(" current-node field-color-current")
            CaseTreeNode.FRM_FIELDCOLOR_VISITED -> append(" field-color-visited")
            CaseTreeNode.FRM_FIELDCOLOR_SKIPPED -> append(" field-color-skipped")
            CaseTreeNode.FRM_FIELDCOLOR_NEVERVISITED -> append(" field-color-nevervisited")
            CaseTreeNode.FRM_FIELDCOLOR_PROTECTED -> append(" field-color-protected")
            CaseTreeNode.FRM_FIELDCOLOR_PARENT -> append(" field-color-parent")
        }
    }
}
