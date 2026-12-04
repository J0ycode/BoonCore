package `in`.boonbaby.widget

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

class RefreshWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        Refresh.run(applicationContext)
        // Failures are shown on the widget; the next periodic run tries again, so no retry storm.
        return Result.success()
    }
}

/** Fetches the figures with WorkManager: every 15 minutes, and at once on add, refresh tap and setup save. */
object Refresh {
    private const val PERIODIC = "bb-sales-periodic"
    private const val NOW = "bb-sales-now"

    private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun schedule(context: Context) {
        val request = PeriodicWorkRequest.Builder(RefreshWorker::class.java, 15, TimeUnit.MINUTES)
            .setConstraints(network)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    fun now(context: Context) {
        // No network constraint: offline, the run must still happen so the widget says "No internet" instead of waiting.
        val request = OneTimeWorkRequest.Builder(RefreshWorker::class.java).build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
    }

    fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC)
        WorkManager.getInstance(context).cancelUniqueWork(NOW)
    }

    fun run(context: Context) {
        val store = Store(context)
        val key = store.key
        if (key != null) {
            store.lastAttemptAt = System.currentTimeMillis()
            try {
                val (today, raw) = SalesApi.fetch(key, yesterday = false)
                store.saveToday(raw)
                store.offline = false
                store.lastError = null
                store.keyRejected = false
                // Yesterday's figures are final, so they are fetched once a day (for the large size).
                if (store.yesterdayFor(today.date) == null) {
                    runCatching { SalesApi.fetch(key, yesterday = true) }.getOrNull()?.let { (_, yRaw) ->
                        store.saveYesterday(today.date, yRaw)
                    }
                }
            } catch (e: SalesApi.KeyRejected) {
                store.clearFigures()
                store.keyRejected = true
            } catch (e: SalesApi.Failed) {
                store.offline = true
                store.lastError = e.message
            } catch (e: Exception) {
                store.offline = true
                store.lastError = "Refresh failed. Tap ⟳ to retry."
            }
        }
        SalesWidget.updateAll(context, store)
    }
}
