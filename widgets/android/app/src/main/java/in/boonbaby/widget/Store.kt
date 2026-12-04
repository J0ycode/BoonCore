package `in`.boonbaby.widget

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys

enum class Theme { AUTO, LIGHT, DARK }

/**
 * Settings, the widget key (encrypted with a key held in the Android keystore) and the last good figures.
 * The key is never logged or written anywhere else.
 */
class Store(context: Context) {
    private val app = context.applicationContext
    private val settings = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val cache = app.getSharedPreferences("cache", Context.MODE_PRIVATE)

    var theme: Theme
        get() = runCatching { Theme.valueOf(settings.getString("theme", null) ?: "AUTO") }.getOrDefault(Theme.AUTO)
        set(value) = settings.edit().putString("theme", value.name).apply()

    var showWebsite: Boolean
        get() = settings.getBoolean("showWebsite", true)
        set(value) = settings.edit().putBoolean("showWebsite", value).apply()

    var key: String?
        // A broken phone keystore must not crash the widget: treat it as "no key saved".
        get() = runCatching { secure().getString("key", null) }.getOrNull()
        set(value) = secure().edit().apply { if (value == null) remove("key") else putString("key", value) }.apply()

    /** The last good today figures, or null. */
    fun today(): Sales? = cache.getString("today", null)?.let { runCatching { Sales.parse(it) }.getOrNull() }

    fun saveToday(raw: String) = cache.edit().putString("today", raw).apply()

    /** Yesterday's (final) figures, kept for the day they were fetched on. */
    fun yesterdayFor(date: String): Sales? =
        if (cache.getString("yesterdayFor", null) == date) {
            cache.getString("yesterday", null)?.let { runCatching { Sales.parse(it) }.getOrNull() }
        } else {
            null
        }

    fun saveYesterday(forDate: String, raw: String) =
        cache.edit().putString("yesterdayFor", forDate).putString("yesterday", raw).apply()

    /** The last fetch failed (network or server); the figures shown are the cached ones. */
    var offline: Boolean
        get() = cache.getBoolean("offline", false)
        set(value) = cache.edit().putBoolean("offline", value).apply()

    var lastError: String?
        get() = cache.getString("lastError", null)
        set(value) = cache.edit().putString("lastError", value).apply()

    /** The server answered 401. A revoked key must not keep showing figures. */
    var keyRejected: Boolean
        get() = cache.getBoolean("keyRejected", false)
        set(value) = cache.edit().putBoolean("keyRejected", value).apply()

    var lastAttemptAt: Long
        get() = cache.getLong("lastAttemptAt", 0L)
        set(value) = cache.edit().putLong("lastAttemptAt", value).apply()

    fun clearFigures() = cache.edit().clear().apply()

    private fun secure(): SharedPreferences = synchronized(lock) {
        securePrefs ?: openSecure().also { securePrefs = it }
    }

    private fun openSecure(): SharedPreferences {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        val create = {
            EncryptedSharedPreferences.create(
                SECURE_FILE,
                alias,
                app,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        }
        return try {
            create()
        } catch (e: Exception) {
            // The keystore key was lost (e.g. the phone's lock was reset): start again; the key must be pasted again.
            app.deleteSharedPreferences(SECURE_FILE)
            create()
        }
    }

    companion object {
        private const val SECURE_FILE = "secure"
        private val lock = Any()
        @Volatile private var securePrefs: SharedPreferences? = null
    }
}
