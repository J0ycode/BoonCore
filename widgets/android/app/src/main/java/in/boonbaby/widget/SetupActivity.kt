package `in`.boonbaby.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** The only screen: paste the widget key, pick a look, test it and save. */
class SetupActivity : Activity() {
    private lateinit var store: Store
    private lateinit var keyField: EditText
    private lateinit var keyHelp: TextView
    private lateinit var themeGroup: RadioGroup
    private lateinit var showWebsite: Switch
    private lateinit var testButton: Button
    private lateinit var status: TextView
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The key is a password: keep it out of screenshots and the recent-apps preview.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        setContentView(R.layout.activity_setup)
        store = Store(this)
        keyField = findViewById(R.id.key)
        keyHelp = findViewById(R.id.key_help)
        themeGroup = findViewById(R.id.theme)
        showWebsite = findViewById(R.id.show_website)
        testButton = findViewById(R.id.test)
        status = findViewById(R.id.status)

        themeGroup.check(
            when (store.theme) {
                Theme.AUTO -> R.id.theme_auto
                Theme.LIGHT -> R.id.theme_light
                Theme.DARK -> R.id.theme_dark
            },
        )
        showWebsite.isChecked = store.showWebsite
        showKeyHelp()
        testButton.setOnClickListener { test() }
        findViewById<Button>(R.id.save).setOnClickListener { save() }
        findViewById<Button>(R.id.add_widget).setOnClickListener { addWidget() }
        handleLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLink(intent)
    }

    override fun onDestroy() {
        executor.shutdownNow()
        super.onDestroy()
    }

    /** boonbaby-widget://setup?key=bbw_... fills in the key; the user still taps Save. */
    private fun handleLink(intent: Intent?) {
        val data = intent?.data ?: return
        if (intent.action != Intent.ACTION_VIEW || data.scheme != "boonbaby-widget") return
        val linkKey = data.getQueryParameter("key")?.trim()
        if (linkKey != null && isValidKey(linkKey)) {
            keyField.setText(linkKey)
            show("Key filled in from the link. Tap Test, then Save.", error = false)
        } else {
            show("That link has no valid widget key. Copy the key from ops and paste it here.", error = true)
        }
    }

    private fun showKeyHelp() {
        val saved = store.key
        keyHelp.text = if (saved == null) {
            "No key saved yet."
        } else {
            "Key saved (ends …${saved.takeLast(4)}). Paste a new key only to replace it."
        }
    }

    /** The typed key, or the saved one when the field is empty. */
    private fun currentKey(): String? = keyField.text.toString().trim().ifEmpty { null } ?: store.key

    private fun test() {
        val key = currentKey()
        if (key == null) return show("Paste a widget key first.", error = true)
        if (!isValidKey(key)) return show(INVALID_KEY, error = true)
        testButton.isEnabled = false
        show("Testing…", error = false)
        executor.execute {
            val (message, error) = try {
                val (sales, _) = SalesApi.fetch(key, yesterday = false)
                "Works. Total ${Format.inr(sales.totalNet)} across ${Format.plural(sales.shops.size, "shop")}, " +
                    "updated ${Format.time(sales.updatedAt)}." to false
            } catch (e: SalesApi.KeyRejected) {
                "401: this key is revoked or wrong. Create a new key in ops > Settings & security > Widget keys." to true
            } catch (e: SalesApi.Failed) {
                (e.message ?: "Can't reach server") to true
            }
            runOnUiThread {
                if (!isDestroyed) {
                    testButton.isEnabled = true
                    show(message, error)
                }
            }
        }
    }

    private fun save() {
        val typed = keyField.text.toString().trim()
        if (typed.isNotEmpty()) {
            if (!isValidKey(typed)) return show(INVALID_KEY, error = true)
            if (typed != store.key) {
                store.key = typed
                store.clearFigures()
            }
        } else if (store.key == null) {
            return show("Paste a widget key first.", error = true)
        }
        store.theme = when (themeGroup.checkedRadioButtonId) {
            R.id.theme_light -> Theme.LIGHT
            R.id.theme_dark -> Theme.DARK
            else -> Theme.AUTO
        }
        store.showWebsite = showWebsite.isChecked
        keyField.setText("")
        showKeyHelp()
        SalesWidget.updateAll(this, store)
        Refresh.schedule(this)
        Refresh.now(this)
        show("Saved. The widget refreshes now and then every 15 minutes.", error = false)
    }

    private fun addWidget() {
        val manager = AppWidgetManager.getInstance(this)
        if (manager.isRequestPinAppWidgetSupported) {
            manager.requestPinAppWidget(ComponentName(this, SalesWidget::class.java), null, null)
        } else {
            show(getString(R.string.add_widget_manual), error = false)
        }
    }

    private fun show(message: String, error: Boolean) {
        status.text = message
        status.setTextColor(getColor(if (error) R.color.bb_error else R.color.bb_text))
    }

    companion object {
        private val KEY_PATTERN = Regex("^bbw_[A-Za-z0-9_-]{20,190}$")
        private const val INVALID_KEY = "A widget key starts with bbw_ and has no spaces. Copy it again from ops."

        fun isValidKey(key: String): Boolean = KEY_PATTERN.matches(key)
    }
}
