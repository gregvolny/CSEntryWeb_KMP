package gov.census.cspro.data

/** The year, month and day of a date. A part is null when the format of the field does not have it. */
data class DateParts(val year: Int? = null, val month: Int? = null, val day: Int? = null)

/**
 * How a field with the date capture type stores a date.
 *
 * CSPro lets a date field hold two or three of day, month and year, in any order, the year with two or four
 * digits: YYYYMMDD, DDMMYY, MMYYYY, MMDD and so on (22 formats). The engine names the format as date pickers
 * do, "yyyyMMdd"; the letters are read here without regard to case, so the dictionary's "YYYYMMDD" is
 * accepted as well.
 */
class CaptureDateFormat private constructor(val pattern: String, private val parts: List<Part>) {

    enum class Kind { Year, Month, Day }

    private data class Part(val kind: Kind, val length: Int)

    /** The parts in the order in which they are stored. */
    val kinds: List<Kind> = parts.map { it.kind }

    val hasYear: Boolean = Kind.Year in kinds
    val hasMonth: Boolean = Kind.Month in kinds
    val hasDay: Boolean = Kind.Day in kinds

    /** 2 or 4; 0 when the format has no year. */
    val yearDigits: Int = parts.firstOrNull { it.kind == Kind.Year }?.length ?: 0

    /** True when the format holds a whole date, which a date picker can show. */
    val isFullDate: Boolean get() = hasYear && hasMonth && hasDay

    /** The number of characters of a stored value. */
    val length: Int = parts.sumOf { it.length }

    /**
     * Reads a stored value. A numeric field does not keep leading zeros, so a value that is shorter than the
     * format is filled with zeros on the left. A year of two digits is taken to be within 80 years before
     * and 20 years after [currentYear], as the Android CSEntry reads it.
     *
     * Gives null when the value is blank or is not a date in this format.
     */
    fun parse(value: String, currentYear: Int): DateParts? {
        val text = value.trim()
        if (text.isEmpty() || text.length > length || !text.all { it in '0'..'9' }) return null

        val digits = text.padStart(length, '0')
        var year: Int? = null
        var month: Int? = null
        var day: Int? = null
        var position = 0

        for (part in parts) {
            val number = digits.substring(position, position + part.length).toInt()
            position += part.length

            when (part.kind) {
                Kind.Year -> year = if (part.length == 2) expandYear(number, currentYear) else number
                Kind.Month -> month = number
                Kind.Day -> day = number
            }
        }

        val date = DateParts(year, month, day)
        return if (isValid(date)) date else null
    }

    /**
     * Writes a date as the field stores it. Gives null when a part that the format has is missing, or when
     * there is no such date (31 April).
     */
    fun format(date: DateParts): String? {
        if (!isValid(date)) return null

        return buildString {
            for (part in parts) {
                val number = when (part.kind) {
                    Kind.Year -> if (part.length == 2) date.year!!.mod(100) else date.year!!
                    Kind.Month -> date.month!!
                    Kind.Day -> date.day!!
                }

                append(number.toString().padStart(part.length, '0'))
            }
        }
    }

    // every part that the format has is given, and the parts make a date
    private fun isValid(date: DateParts): Boolean {
        if (hasYear && (date.year == null || date.year !in 1..9999)) return false
        if (hasMonth && (date.month == null || date.month !in 1..12)) return false
        if (hasDay && (date.day == null || date.day !in 1..daysInMonth(date.year.takeIf { hasYear }, date.month.takeIf { hasMonth }))) return false
        return true
    }

    companion object {
        /** Reads a format; null when the text is not one (a letter other than y, M and d, a year of three digits). */
        fun of(pattern: String): CaptureDateFormat? {
            val parts = mutableListOf<Part>()
            var position = 0

            while (position < pattern.length) {
                val letter = pattern[position].lowercaseChar()
                var end = position
                while (end < pattern.length && pattern[end].lowercaseChar() == letter) end++

                val kind = when (letter) {
                    'y' -> Kind.Year
                    'm' -> Kind.Month
                    'd' -> Kind.Day
                    else -> return null
                }

                val length = end - position
                val lengthIsValid = if (kind == Kind.Year) length == 2 || length == 4 else length == 2

                if (!lengthIsValid || parts.any { it.kind == kind }) return null

                parts.add(Part(kind, length))
                position = end
            }

            return if (parts.isEmpty()) null else CaptureDateFormat(pattern, parts)
        }

        /** The year that two digits stand for: the one within 80 years before and 20 years after [currentYear]. */
        fun expandYear(twoDigits: Int, currentYear: Int): Int {
            var year = currentYear - currentYear.mod(100) + twoDigits
            if (year > currentYear + 20) year -= 100
            if (year < currentYear - 80) year += 100
            return year
        }

        /** The days of a month; of the longest month, or of February in a leap year, when it is not known which. */
        fun daysInMonth(year: Int?, month: Int?): Int = when (month) {
            null -> 31
            2 -> if (year == null || isLeapYear(year)) 29 else 28
            4, 6, 9, 11 -> 30
            else -> 31
        }

        fun isLeapYear(year: Int): Boolean = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0

        /** A whole date as date pickers of browsers write it: 2026-03-09. Null when a part is missing. */
        fun toIsoDate(date: DateParts): String? {
            val year = date.year ?: return null
            val month = date.month ?: return null
            val day = date.day ?: return null

            return year.toString().padStart(4, '0') + "-" + month.toString().padStart(2, '0') + "-" + day.toString().padStart(2, '0')
        }

        /** Reads what a date picker of a browser gives; null when it is empty or is not such a date. */
        fun fromIsoDate(text: String): DateParts? {
            val numbers = text.trim().split("-")
            if (numbers.size != 3) return null

            val year = numbers[0].toIntOrNull() ?: return null
            val month = numbers[1].toIntOrNull() ?: return null
            val day = numbers[2].toIntOrNull() ?: return null

            if (year !in 1..9999 || month !in 1..12 || day !in 1..daysInMonth(year, month)) return null

            return DateParts(year, month, day)
        }
    }
}
