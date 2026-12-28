package gov.census.cspro.data

/**
 * PFF start mode parameters
 * Ported from Android PffStartModeParameter.java
 */
data class PffStartModeParameter(
    val action: Int,
    val modifyCasePosition: Double = 0.0,
    // The level of the case to add (0 is the first), from the StartLevel of the PFF
    val levelIndex: Int = 0,
    // What is wrong with the StartLevel of the PFF, for START_LEVEL_ERROR
    val errorMessage: String = ""
) {
    companion object {
        const val NO_ACTION = 0
        const val ADD_NEW_CASE = 1
        const val MODIFY_CASE = 2
        const val MODIFY_ERROR = 3
        // The PFF names a level at which no case can start
        const val START_LEVEL_ERROR = 4
    }
}

/**
 * Start mode enum for higher-level abstraction
 */
enum class StartMode {
    Add,
    Modify,
    Verify,
    CaseListing;
    
    fun toPffAction(): Int = when (this) {
        Add -> PffStartModeParameter.ADD_NEW_CASE
        Modify -> PffStartModeParameter.MODIFY_CASE
        Verify -> PffStartModeParameter.MODIFY_CASE
        CaseListing -> PffStartModeParameter.NO_ACTION
    }
    
    companion object {
        fun fromPffAction(action: Int): StartMode = when (action) {
            PffStartModeParameter.ADD_NEW_CASE -> Add
            PffStartModeParameter.MODIFY_CASE -> Modify
            PffStartModeParameter.MODIFY_ERROR -> Modify
            else -> CaseListing
        }
    }
}
