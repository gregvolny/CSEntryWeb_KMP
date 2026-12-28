package gov.census.cspro.ui

import gov.census.cspro.data.CaseTreeNode
import kotlinx.browser.document
import kotlinx.browser.localStorage
import org.w3c.dom.HTMLElement
import org.w3c.dom.HTMLInputElement
import org.w3c.dom.events.Event
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The case tree and its two options, in a page without an engine: the tree is given a case as the engine
 * would describe it. The tests of the application (tests/app) check the same options with a real case.
 */
class NavigationFragmentTest {

    private var host: HTMLElement? = null

    @BeforeTest
    fun aPageWithThePlaceOfTheTreeAndNoChoiceKept() {
        forgetChoices()

        host = (document.createElement("div") as HTMLElement).also {
            it.id = "navigation-fragment"
            document.body!!.appendChild(it)
        }
    }

    @AfterTest
    fun thePageAsItWas() {
        host?.remove()
        host = null
        forgetChoices()
    }

    // the names under which the browser keeps the choices: a change of them would lose what users chose
    private fun forgetChoices() {
        localStorage.removeItem("csentry.caseTree.showsNames")
        localStorage.removeItem("csentry.caseTree.showsSkippedFields")
    }

    // a household with one person: a name that was entered, a field that logic skipped, and the current field
    private fun aCase(): CaseTreeNode {
        val person = CaseTreeNode(id = 2, name = "PERSON_FORM", label = "Person", type = CaseTreeNode.ITEM_GROUP)
        person.addChild(CaseTreeNode(id = 3, name = "P_NAME", label = "First name", value = "Ada", color = CaseTreeNode.FRM_FIELDCOLOR_VISITED))
        person.addChild(CaseTreeNode(id = 4, name = "P_NICKNAME", label = "Other name", color = CaseTreeNode.FRM_FIELDCOLOR_SKIPPED))
        person.addChild(CaseTreeNode(id = 5, name = "P_AGE", label = "Age", color = CaseTreeNode.FRM_FIELDCOLOR_CURRENT))
        person.addChild(CaseTreeNode(id = 6, name = "", label = "Without a name"))

        return CaseTreeNode(id = 1, name = "HH_LEVEL", label = "Household", type = CaseTreeNode.ITEM_LEVEL).also { it.addChild(person) }
    }

    private fun aTree(): NavigationFragment = NavigationFragment().also {
        it.onCreateView()
        it.showCaseTree(aCase())
    }

    private fun elements(selector: String): List<HTMLElement> {
        val found = host!!.querySelectorAll(selector)
        return List(found.length) { found.item(it) as HTMLElement }
    }

    private fun rows(): List<String> = elements(".tree-node").map { row ->
        val label = row.querySelector(".node-label")?.textContent.orEmpty()
        val value = row.querySelector(".node-value")?.textContent

        if (value == null) label else "$label=$value"
    }

    private fun opener(): HTMLElement = elements(".dropdown-menu-container > button").single()

    // the lines of the menu of the tree; the menu is closed again
    private fun options(): List<String> {
        opener().click()
        val lines = elements(".dropdown-menu .dropdown-item").map { it.textContent.orEmpty() }
        opener().click()

        return lines
    }

    private fun choose(option: String) {
        opener().click()
        elements(".dropdown-menu .dropdown-item").single { it.textContent == option }.click()
    }

    private fun search(text: String) {
        val box = elements("input[type=search]").single() as HTMLInputElement
        box.value = text
        box.dispatchEvent(Event("input"))
    }

    @Test
    fun aSystemControlledApplicationLeavesSkippedFieldsOutUntilTheUserAsksForThem() {
        aTree()

        assertEquals(listOf("Household", "Person", "First name=Ada", "Age", "Without a name"), rows())
        assertEquals(listOf("Show Names", "Show Skipped Fields"), options())

        choose("Show Skipped Fields")

        assertEquals(listOf("Household", "Person", "First name=Ada", "Other name", "Age", "Without a name"), rows())
        assertEquals(listOf("Show Names", "Hide Skipped Fields"), options())

        choose("Hide Skipped Fields")

        assertEquals(listOf("Household", "Person", "First name=Ada", "Age", "Without a name"), rows())
    }

    @Test
    fun anOperatorControlledApplicationShowsSkippedFieldsAndDoesNotOfferToHideThem() {
        val tree = aTree()
        tree.systemControlled = false

        assertEquals(listOf("Household", "Person", "First name=Ada", "Other name", "Age", "Without a name"), rows())
        assertEquals(listOf("Show Names"), options())

        // and the choice that was made for system controlled applications is not touched
        tree.systemControlled = true

        assertEquals(listOf("Household", "Person", "First name=Ada", "Age", "Without a name"), rows())
    }

    @Test
    fun namesTakeThePlaceOfLabelsExceptWhereAnItemHasNoName() {
        aTree()
        choose("Show Names")

        assertEquals(listOf("HH_LEVEL", "PERSON_FORM", "P_NAME=Ada", "P_AGE", "Without a name"), rows())
        assertEquals(listOf("Show Labels", "Show Skipped Fields"), options())

        choose("Show Labels")

        assertEquals(listOf("Household", "Person", "First name=Ada", "Age", "Without a name"), rows())
    }

    @Test
    fun theSearchLooksAtWhatTheTreeShows() {
        aTree()

        // a label, a value, and the groups above what was found
        search("age")
        assertEquals(listOf("Household", "Person", "Age"), rows())
        search("ada")
        assertEquals(listOf("Household", "Person", "First name=Ada"), rows())

        // not a field that is left out
        search("other")
        assertEquals(emptyList(), rows())
        choose("Show Skipped Fields")
        assertEquals(listOf("Household", "Person", "Other name"), rows())

        // names, when names are shown
        choose("Show Names")
        assertEquals(emptyList(), rows())
        search("nick")
        assertEquals(listOf("HH_LEVEL", "PERSON_FORM", "P_NICKNAME"), rows())
    }

    @Test
    fun aTreeThatIsOpenedLaterStartsWithWhatTheUserChose() {
        aTree()
        choose("Show Names")
        choose("Show Skipped Fields")

        assertEquals("true", localStorage.getItem("csentry.caseTree.showsNames"))
        assertEquals("true", localStorage.getItem("csentry.caseTree.showsSkippedFields"))

        // the tree of the next case
        aTree()

        assertEquals(listOf("HH_LEVEL", "PERSON_FORM", "P_NAME=Ada", "P_NICKNAME", "P_AGE", "Without a name"), rows())
        assertEquals(listOf("Show Labels", "Hide Skipped Fields"), options())
    }
}
