package `in`.boonbaby.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class FormatTest {
    @Test
    fun inrUsesIndianGrouping() {
        assertEquals("₹0", Format.inr(0.0))
        assertEquals("₹999", Format.inr(999.0))
        assertEquals("₹1,000", Format.inr(1000.0))
        assertEquals("₹12,345", Format.inr(12345.0))
        assertEquals("₹1,23,456", Format.inr(123456.4))
        assertEquals("₹12,34,567", Format.inr(1234567.0))
        assertEquals("₹1,23,45,678", Format.inr(12345678.0))
        assertEquals("-₹1,500", Format.inr(-1500.0))
        assertEquals("₹2", Format.inr(1.5))
    }

    @Test
    fun timesAndDatesAreIst() {
        val instant = Instant.parse("2026-11-25T20:00:00Z")
        assertEquals("01:30", Format.time(instant))
        assertEquals("2026-11-26", Format.todayIst(instant))
        assertEquals("Wed, 25 Nov", Format.shortDate("2026-11-25"))
        assertEquals("not-a-date", Format.shortDate("not-a-date"))
    }

    @Test
    fun deltaAndPlural() {
        assertEquals(10, Format.deltaPercent(110.0, 100.0))
        assertEquals(-25, Format.deltaPercent(75.0, 100.0))
        assertNull(Format.deltaPercent(50.0, 0.0))
        assertEquals("1 bill", Format.plural(1, "bill"))
        assertEquals("3 orders", Format.plural(3, "order"))
    }

    @Test
    fun keyFormat() {
        assertTrue(SetupActivity.isValidKey("bbw_" + "A1b2_-".repeat(7)))
        assertFalse(SetupActivity.isValidKey("bbw_short"))
        assertFalse(SetupActivity.isValidKey("xyz_" + "a".repeat(43)))
        assertFalse(SetupActivity.isValidKey("bbw_" + "a".repeat(20) + " b"))
    }
}
