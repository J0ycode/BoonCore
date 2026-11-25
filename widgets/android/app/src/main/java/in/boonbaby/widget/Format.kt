package `in`.boonbaby.widget

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** Formatting shared by the widget and the setup screen. Everything is in IST, whatever the phone's time zone. */
object Format {
    val IST: ZoneId = ZoneId.of("Asia/Kolkata")
    private val hhmm: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.ENGLISH).withZone(IST)
    private val dayMonth: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, d MMM", Locale.ENGLISH)

    /** Whole rupees in the Indian grouping: 123456.4 -> "₹1,23,456", -1500 -> "-₹1,500". */
    fun inr(rupees: Double): String {
        val whole = rupees.roundToLong()
        val digits = abs(whole).toString()
        val grouped = if (digits.length <= 3) {
            digits
        } else {
            val head = digits.dropLast(3).reversed().chunked(2).joinToString(",").reversed()
            "$head,${digits.takeLast(3)}"
        }
        return if (whole < 0) "-₹$grouped" else "₹$grouped"
    }

    /** "14:05" in IST. */
    fun time(instant: Instant): String = hhmm.format(instant)

    /** Today's date in IST as "yyyy-MM-dd", the API's date format. */
    fun todayIst(now: Instant = Instant.now()): String = now.atZone(IST).toLocalDate().toString()

    /** "2026-11-25" -> "Wed, 25 Nov"; the input unchanged if it is not a date. */
    fun shortDate(iso: String): String = runCatching { LocalDate.parse(iso).format(dayMonth) }.getOrDefault(iso)

    fun plural(n: Int, word: String): String = "$n $word${if (n == 1) "" else "s"}"

    /** Today against yesterday in whole percent, or null when yesterday had no sales to compare with. */
    fun deltaPercent(today: Double, yesterday: Double): Int? =
        if (yesterday > 0) (((today - yesterday) / yesterday) * 100).roundToInt() else null
}
