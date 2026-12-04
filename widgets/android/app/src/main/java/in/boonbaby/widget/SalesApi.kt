package `in`.boonbaby.widget

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.HttpsURLConnection

/** GET /api/widget/today-sales on ops. The key goes in the Authorization header, never in the link. */
object SalesApi {
    const val OPS_URL = "https://ops.boonbaby.in"
    private const val MAX_BYTES = 256 * 1024

    /** 401: the key was revoked, its creator lost access, or it was mistyped. */
    class KeyRejected : Exception("Widget key revoked or wrong")

    class Failed(message: String) : Exception(message)

    /** The day's sales and the raw body (kept as the offline copy). */
    fun fetch(key: String, yesterday: Boolean): Pair<Sales, String> {
        val url = URL("$OPS_URL/api/widget/today-sales" + if (yesterday) "?date=yesterday" else "")
        val conn = url.openConnection() as HttpsURLConnection
        try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.setRequestProperty("Authorization", "Bearer $key")
            conn.setRequestProperty("Accept", "application/json")
            when (val code = conn.responseCode) {
                200 -> Unit
                401 -> throw KeyRejected()
                429 -> throw Failed("Too many requests. Try again in a minute.")
                else -> throw Failed("Server error ($code)")
            }
            val body = conn.inputStream.use(::readLimited)
            val sales = try {
                Sales.parse(body)
            } catch (e: Exception) {
                throw Failed("Unexpected reply from the server")
            }
            return sales to body
        } catch (e: UnknownHostException) {
            throw Failed("No internet")
        } catch (e: IOException) {
            throw Failed("Can't reach server")
        } finally {
            conn.disconnect()
        }
    }

    private fun readLimited(input: InputStream): String {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > MAX_BYTES) throw IOException("Response too large")
        }
        return out.toString("UTF-8")
    }
}
