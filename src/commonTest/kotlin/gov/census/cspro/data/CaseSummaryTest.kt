package gov.census.cspro.data

import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals

class CaseSummaryTest {

    @Test
    fun displayKeyIsTheTrimmedLabelOrTheTrimmedQuestionnaireId() {
        val summary = CaseSummary(label = "  Household 12  ", questionnaireId = " 0112 ")

        assertEquals("Household 12", summary.getTrimmedKeyForDisplay(useCaseLabel = true))
        assertEquals("0112", summary.getTrimmedKeyForDisplay(useCaseLabel = false))
    }

    @Test
    fun caseSummarySurvivesAJsonRoundTrip() {
        val summary = CaseSummary(
            label = "Household 12",
            questionnaireId = "0112",
            caseIds = listOf("01", "12"),
            partialSave = true,
            hasNotes = true,
            positionInRepository = 3.0,
            caseNote = "revisit \"tomorrow\""
        )

        val json = Json.encodeToString(CaseSummary.serializer(), summary)

        assertEquals(summary, Json.decodeFromString(CaseSummary.serializer(), json))
    }

    @Test
    fun fieldsMissingFromJsonTakeTheirDefaults() {
        val summary = Json.decodeFromString(CaseSummary.serializer(), """{"label":"Household 12"}""")

        assertEquals(CaseSummary(label = "Household 12"), summary)
        assertEquals(-1.0, summary.positionInRepository)
        assertEquals(emptyList(), summary.caseIds)
    }

    @Test
    fun caseStatusPrefersCompleteOverPartial() {
        assertEquals(CaseStatus.NotStarted, CaseInfo(id = "1").status)
        assertEquals(CaseStatus.Partial, CaseInfo(id = "1", isPartial = true).status)
        assertEquals(CaseStatus.Complete, CaseInfo(id = "1", isComplete = true).status)
        assertEquals(CaseStatus.Complete, CaseInfo(id = "1", isComplete = true, isPartial = true).status)
    }
}
