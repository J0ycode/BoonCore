package `in`.boonbaby.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.time.Duration
import java.time.Instant

/** The home-screen widget: today's net sales per shop, the website and the total. Same design as the iPhone widget. */
class SalesWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val store = Store(context)
        Refresh.schedule(context)
        ids.forEach { render(context, manager, it, store) }
        // onUpdate also runs when WorkManager toggles its own components; the throttle stops that becoming a loop.
        if (System.currentTimeMillis() - store.lastAttemptAt > 60_000) Refresh.now(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        render(context, manager, id, Store(context))
    }

    override fun onEnabled(context: Context) = Refresh.schedule(context)

    override fun onDisabled(context: Context) = Refresh.cancel(context)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REFRESH) Refresh.now(context) else super.onReceive(context, intent)
    }

    /** What the widget shows, read once per update. */
    private class State(
        val theme: Theme,
        val showWebsite: Boolean,
        val needsSetup: Boolean,
        val message: String?,
        val sales: Sales?,
        val yesterday: Sales?,
        val stale: Boolean,
    )

    /** Colour roles, light and dark (widgets/scriptable/boonbaby-sales.js). */
    private enum class Role(val light: Int, val dark: Int) {
        TEXT(0xFF16152B.toInt(), 0xFFFFFFFF.toInt()),
        MUTED(0xFF6E6C80.toInt(), 0xFFA9A8C2.toInt()),
        FAINT(0xFFB9B7C6.toInt(), 0xFF5C5B7A.toInt()),
        ERROR(0xFFB42318.toInt(), 0xFFF97066.toInt()),
    }

    /** Sets a colour for the chosen theme. "Auto" follows the phone's dark mode (live on Android 12+). */
    private class Painter(private val theme: Theme, private val systemDark: Boolean) {
        fun role(v: RemoteViews, id: Int, method: String, role: Role) = pair(v, id, method, role.light, role.dark)

        fun fixed(v: RemoteViews, id: Int, method: String, color: Int) = v.setInt(id, method, color)

        private fun pair(v: RemoteViews, id: Int, method: String, light: Int, dark: Int) {
            when {
                theme == Theme.LIGHT -> v.setInt(id, method, light)
                theme == Theme.DARK -> v.setInt(id, method, dark)
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> v.setColorInt(id, method, light, dark)
                else -> v.setInt(id, method, if (systemDark) dark else light)
            }
        }
    }

    companion object {
        const val ACTION_REFRESH = "in.boonbaby.widget.REFRESH"

        private const val SKY = 0xFF00AEEF.toInt()
        private const val BERRY = 0xFFE6197E.toInt()
        private const val TANGERINE = 0xFFF26522.toInt()
        private const val GREEN = 0xFF8CC63F.toInt()
        /** Dot colour per shop, in the API's shop order (oldest shop first). */
        private val SHOP_DOTS = intArrayOf(SKY, BERRY, GREEN)

        /** Heights (dp) from which the large layout is used; widths below NARROW drop the "n bills" labels. */
        private const val LARGE_HEIGHT = 250f
        private const val NARROW_WIDTH = 200f
        /** Figures older than this are shown as offline even if no fetch has failed (e.g. no network at all). */
        private val STALE_AFTER: Duration = Duration.ofMinutes(40)

        fun updateAll(context: Context, store: Store = Store(context)) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, SalesWidget::class.java))
            ids.forEach { render(context, manager, it, store) }
        }

        private fun render(context: Context, manager: AppWidgetManager, id: Int, store: Store) {
            val state = load(store)
            val views = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                RemoteViews(
                    mapOf(
                        SizeF(100f, 100f) to build(context, state, large = false, narrow = true),
                        SizeF(NARROW_WIDTH, 100f) to build(context, state, large = false, narrow = false),
                        SizeF(NARROW_WIDTH, LARGE_HEIGHT) to build(context, state, large = true, narrow = false),
                    ),
                )
            } else {
                val options = manager.getAppWidgetOptions(id)
                val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
                val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
                build(context, state, large = height >= LARGE_HEIGHT, narrow = width in 1 until NARROW_WIDTH.toInt())
            }
            manager.updateAppWidget(id, views)
        }

        private fun load(store: Store): State {
            val theme = store.theme
            val showWebsite = store.showWebsite
            if (store.key == null) {
                return State(theme, showWebsite, true, "Open Boon Baby Sales and paste your widget key.", null, null, false)
            }
            if (store.keyRejected) {
                return State(theme, showWebsite, true, "Widget key revoked or wrong. Open the app and add a new key.", null, null, false)
            }
            val sales = store.today()
                ?: return State(theme, showWebsite, false, store.lastError ?: "Loading…", null, null, false)
            val old = Duration.between(sales.updatedAt, Instant.now()) > STALE_AFTER
            return State(theme, showWebsite, false, null, sales, store.yesterdayFor(sales.date), store.offline || old)
        }

        private fun build(context: Context, s: State, large: Boolean, narrow: Boolean): RemoteViews {
            val v = RemoteViews(context.packageName, R.layout.widget)
            val systemDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
            val p = Painter(s.theme, systemDark)
            val background = when (s.theme) {
                Theme.LIGHT -> R.drawable.bg_widget_light
                Theme.DARK -> R.drawable.bg_widget_dark
                Theme.AUTO -> R.drawable.bg_widget_auto
            }
            v.setInt(R.id.widget_root, "setBackgroundResource", background)
            v.setOnClickPendingIntent(R.id.widget_root, if (s.needsSetup) openSetup(context) else openOps(context))
            v.setOnClickPendingIntent(R.id.refresh, refresh(context))
            p.role(v, R.id.title, "setTextColor", Role.TEXT)
            p.role(v, R.id.header_right, "setTextColor", Role.MUTED)
            p.role(v, R.id.refresh, "setColorFilter", Role.MUTED)
            v.removeAllViews(R.id.rows)

            val sales = s.sales
            if (sales == null) {
                bars(v, p, faded = true)
                v.setTextViewText(R.id.header_right, "")
                v.setViewVisibility(R.id.note, View.VISIBLE)
                v.setTextViewText(R.id.note, s.message)
                p.role(v, R.id.note, "setTextColor", if (s.message == "Loading…") Role.MUTED else Role.ERROR)
                v.setViewVisibility(R.id.total_row, View.GONE)
                v.setViewVisibility(R.id.yesterday_row, View.GONE)
                return v
            }

            val stale = s.stale
            val updated = Format.time(sales.updatedAt)
            val day = if (sales.date == Format.todayIst()) "Today" else Format.shortDate(sales.date)
            bars(v, p, faded = stale)
            v.setTextViewText(R.id.header_right, if (narrow) day else "$day · $updated")
            if (stale) {
                v.setViewVisibility(R.id.note, View.VISIBLE)
                v.setTextViewText(R.id.note, "offline · updated $updated")
                p.role(v, R.id.note, "setTextColor", Role.ERROR)
            } else {
                v.setViewVisibility(R.id.note, View.GONE)
            }

            val maxShops = if (large) 5 else if (stale) 2 else 3
            sales.shops.take(maxShops).forEachIndexed { i, shop ->
                val returns = if (shop.returns > 0) " · returns ${Format.inr(shop.returns)}" else " · no returns"
                v.addView(
                    R.id.rows,
                    row(
                        context, p, SHOP_DOTS[i % SHOP_DOTS.size], shop.name,
                        sub = if (large || narrow) null else Format.plural(shop.bills, "bill"),
                        value = Format.inr(shop.net),
                        detail = if (large) "${Format.plural(shop.bills, "bill")} · sales ${Format.inr(shop.sales)}$returns" else null,
                        stale = stale,
                    ),
                )
            }
            if (s.showWebsite) {
                v.addView(
                    R.id.rows,
                    row(
                        context, p, TANGERINE, "Website",
                        sub = if (narrow) null else Format.plural(sales.websiteOrders, "order"),
                        value = Format.inr(sales.websiteSales),
                        detail = null,
                        stale = stale,
                    ),
                )
            }

            v.setViewVisibility(R.id.total_row, View.VISIBLE)
            v.setTextViewText(R.id.total, Format.inr(sales.totalNet))
            v.setTextViewTextSize(R.id.total, TypedValue.COMPLEX_UNIT_SP, if (large) 24f else 20f)
            p.role(v, R.id.total_label, "setTextColor", if (stale) Role.MUTED else Role.TEXT)
            if (stale) p.role(v, R.id.total, "setTextColor", Role.MUTED) else p.fixed(v, R.id.total, "setTextColor", BERRY)

            val yesterday = s.yesterday
            if (large && yesterday != null) {
                v.setViewVisibility(R.id.yesterday_row, View.VISIBLE)
                v.setTextViewText(R.id.yesterday, "Yesterday ${Format.inr(yesterday.totalNet)}")
                p.role(v, R.id.yesterday, "setTextColor", Role.MUTED)
                val pct = Format.deltaPercent(sales.totalNet, yesterday.totalNet)
                if (pct == null) {
                    v.setTextViewText(R.id.delta, "")
                } else {
                    val up = pct >= 0
                    v.setTextViewText(R.id.delta, "${if (up) "▲" else "▼"} ${kotlin.math.abs(pct)}% vs yesterday")
                    p.fixed(v, R.id.delta, "setTextColor", if (up) SKY else TANGERINE)
                }
            } else {
                v.setViewVisibility(R.id.yesterday_row, View.GONE)
            }
            return v
        }

        private fun row(
            context: Context,
            p: Painter,
            dot: Int,
            label: String,
            sub: String?,
            value: String,
            detail: String?,
            stale: Boolean,
        ): RemoteViews {
            val r = RemoteViews(context.packageName, R.layout.widget_row)
            if (stale) p.role(r, R.id.dot, "setColorFilter", Role.FAINT) else p.fixed(r, R.id.dot, "setColorFilter", dot)
            r.setTextViewText(R.id.label, label)
            r.setTextViewText(R.id.value, value)
            p.role(r, R.id.label, "setTextColor", if (stale) Role.MUTED else Role.TEXT)
            p.role(r, R.id.value, "setTextColor", if (stale) Role.MUTED else Role.TEXT)
            if (sub == null) {
                r.setViewVisibility(R.id.sub, View.GONE)
            } else {
                r.setTextViewText(R.id.sub, sub)
                p.role(r, R.id.sub, "setTextColor", Role.MUTED)
            }
            if (detail != null) {
                r.setViewVisibility(R.id.detail, View.VISIBLE)
                r.setTextViewText(R.id.detail, detail)
                p.role(r, R.id.detail, "setTextColor", Role.MUTED)
            }
            return r
        }

        /** Three short bars in the logo colours, grey when the figures are not fresh. */
        private fun bars(v: RemoteViews, p: Painter, faded: Boolean) {
            listOf(R.id.bar1 to SKY, R.id.bar2 to BERRY, R.id.bar3 to TANGERINE).forEach { (id, color) ->
                if (faded) p.role(v, id, "setColorFilter", Role.FAINT) else p.fixed(v, id, "setColorFilter", color)
            }
        }

        private fun openOps(context: Context): PendingIntent =
            PendingIntent.getActivity(
                context, 1,
                Intent(Intent.ACTION_VIEW, Uri.parse(SalesApi.OPS_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )

        private fun openSetup(context: Context): PendingIntent =
            PendingIntent.getActivity(
                context, 2,
                Intent(context, SetupActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )

        private fun refresh(context: Context): PendingIntent =
            PendingIntent.getBroadcast(
                context, 3,
                Intent(context, SalesWidget::class.java).setAction(ACTION_REFRESH),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
    }
}
