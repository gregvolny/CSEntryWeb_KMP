package gov.census.cspro.data

import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * The text of a numeric field's value as the entry form shows it: with the decimals that the field has,
 * as the Android CSEntry formats it ("%.2f" for two decimals), and empty for a field that is blank.
 *
 * A number is never written with an exponent, which the form could not read back.
 */
fun formatFieldNumber(value: Double?, decimals: Int): String {
    if (value == null || value.isNaN() || value.isInfinite()) return ""

    if (decimals <= 0) {
        // a field without decimals holds whole numbers; anything else is shown as it is
        return if (value == value.toLong().toDouble()) value.toLong().toString() else value.toString()
    }

    // a number of CSPro has 15 digits at most, so the digits fit in a Long
    var scale = 1L
    repeat(decimals) { scale *= 10 }

    val digits = (abs(value) * scale).roundToLong()
    val sign = if (value < 0 && digits != 0L) "-" else ""

    return "$sign${digits / scale}.${(digits % scale).toString().padStart(decimals, '0')}"
}
