package gov.census.cspro.data

import kotlin.test.Test
import kotlin.test.assertEquals

class StartModeTest {

    @Test
    fun startModesMapToThePffActionsTheEngineExpects() {
        assertEquals(PffStartModeParameter.ADD_NEW_CASE, StartMode.Add.toPffAction())
        assertEquals(PffStartModeParameter.MODIFY_CASE, StartMode.Modify.toPffAction())
        assertEquals(PffStartModeParameter.NO_ACTION, StartMode.CaseListing.toPffAction())
    }

    @Test
    fun verifyOpensTheCaseTheSameWayAsModify() {
        assertEquals(PffStartModeParameter.MODIFY_CASE, StartMode.Verify.toPffAction())
    }

    @Test
    fun pffActionsMapBackToStartModes() {
        assertEquals(StartMode.Add, StartMode.fromPffAction(PffStartModeParameter.ADD_NEW_CASE))
        assertEquals(StartMode.Modify, StartMode.fromPffAction(PffStartModeParameter.MODIFY_CASE))
    }

    @Test
    fun aModifyErrorStillOpensInModifyMode() {
        assertEquals(StartMode.Modify, StartMode.fromPffAction(PffStartModeParameter.MODIFY_ERROR))
    }

    @Test
    fun noActionAndUnknownActionsFallBackToTheCaseListing() {
        assertEquals(StartMode.CaseListing, StartMode.fromPffAction(PffStartModeParameter.NO_ACTION))
        assertEquals(StartMode.CaseListing, StartMode.fromPffAction(99))
    }
}
