package gov.census.cspro.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class CaseTreeNodeTest {

    private fun field(id: Int, color: Int) =
        CaseTreeNode(id = id, type = CaseTreeNode.ITEM_FIELD, color = color)

    @Test
    fun aGroupIsCurrentWhenAFieldAnywhereBelowItIsCurrent() {
        val occurrence = CaseTreeNode(id = 2, type = CaseTreeNode.ITEM_GROUP_OCCURRENCE)
        occurrence.addChild(field(3, CaseTreeNode.FRM_FIELDCOLOR_VISITED))
        occurrence.addChild(field(4, CaseTreeNode.FRM_FIELDCOLOR_CURRENT))
        val group = CaseTreeNode(id = 1, type = CaseTreeNode.ITEM_GROUP)
        group.addChild(occurrence)

        assertTrue(occurrence.isCurrentGroup)
        assertTrue(group.isCurrentGroup)
    }

    @Test
    fun aGroupWithoutACurrentFieldIsNotCurrent() {
        val group = CaseTreeNode(id = 1, type = CaseTreeNode.ITEM_GROUP)
        group.addChild(field(2, CaseTreeNode.FRM_FIELDCOLOR_VISITED))
        group.addChild(field(3, CaseTreeNode.FRM_FIELDCOLOR_SKIPPED))

        assertFalse(group.isCurrentGroup)
        assertFalse(CaseTreeNode(id = 9, type = CaseTreeNode.ITEM_GROUP).isCurrentGroup)
    }

    @Test
    fun fieldColourDecidesCurrentSkippedAndHasValue() {
        assertTrue(field(1, CaseTreeNode.FRM_FIELDCOLOR_CURRENT).isCurrentItem)
        assertTrue(field(1, CaseTreeNode.FRM_FIELDCOLOR_CURRENT).hasValue)
        assertTrue(field(1, CaseTreeNode.FRM_FIELDCOLOR_VISITED).hasValue)
        assertTrue(field(1, CaseTreeNode.FRM_FIELDCOLOR_SKIPPED).isSkipped)
        assertFalse(field(1, CaseTreeNode.FRM_FIELDCOLOR_SKIPPED).hasValue)
        assertFalse(field(1, CaseTreeNode.FRM_FIELDCOLOR_NEVERVISITED).hasValue)
        assertFalse(field(1, CaseTreeNode.FRM_FIELDCOLOR_PROTECTED).hasValue)
    }

    @Test
    fun occurrenceNumberIsOneBasedForGroupOccurrencesAndOneOtherwise() {
        val thirdOccurrence = CaseTreeNode(
            id = 1,
            type = CaseTreeNode.ITEM_GROUP_OCCURRENCE,
            fieldIndex = intArrayOf(2, 0, 0)
        )
        val fieldInThirdOccurrence = CaseTreeNode(id = 2, type = CaseTreeNode.ITEM_FIELD, fieldIndex = intArrayOf(2, 0, 0))

        assertEquals(3, thirdOccurrence.occurrenceNumber)
        assertEquals(1, fieldInThirdOccurrence.occurrenceNumber)
    }

    @Test
    fun nodesAreIdentifiedByIdOnly() {
        val before = CaseTreeNode(id = 5, label = "Age", value = "")
        val after = CaseTreeNode(id = 5, label = "Age", value = "42", color = CaseTreeNode.FRM_FIELDCOLOR_VISITED)

        assertEquals(before, after)
        assertEquals(before.hashCode(), after.hashCode())
        assertNotEquals(before, CaseTreeNode(id = 6, label = "Age", value = ""))
    }

    @Test
    fun copyContentTakesOverTheFieldStateExpandsTheNodeAndKeepsItsChildren() {
        val child = field(11, CaseTreeNode.FRM_FIELDCOLOR_NEVERVISITED)
        val target = CaseTreeNode(id = 10, name = "OLD", expanded = false)
        target.addChild(child)
        val update = CaseTreeNode(
            id = 20,
            name = "SEX",
            label = "Sex",
            value = "Female",
            type = CaseTreeNode.ITEM_FIELD,
            color = CaseTreeNode.FRM_FIELDCOLOR_VISITED,
            fieldSymbol = 77,
            fieldIndex = intArrayOf(1, 0, 0),
            visible = false,
            expanded = false
        )

        target.copyContent(update)

        assertEquals(20, target.id)
        assertEquals("SEX", target.name)
        assertEquals("Sex", target.label)
        assertEquals("Female", target.value)
        assertEquals(CaseTreeNode.FRM_FIELDCOLOR_VISITED, target.color)
        assertEquals(77, target.fieldSymbol)
        assertEquals(listOf(1, 0, 0), target.fieldIndex.toList())
        assertFalse(target.visible)
        assertTrue(target.expanded)
        assertEquals(listOf(child), target.children)
    }

    @Test
    fun childrenCanBeInsertedAndRemovedByPosition() {
        val parent = CaseTreeNode(id = 1, type = CaseTreeNode.ITEM_GROUP)
        parent.addChild(CaseTreeNode(id = 2))
        parent.addChild(CaseTreeNode(id = 4))

        parent.insertChild(1, CaseTreeNode(id = 3))
        assertEquals(listOf(2, 3, 4), parent.children.map { it.id })

        parent.removeChild(0)
        assertEquals(listOf(3, 4), parent.children.map { it.id })
    }
}
