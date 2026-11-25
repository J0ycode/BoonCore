package `in`.boonbaby.widget

import org.json.JSONObject
import java.time.Instant

/** One shop's day, as returned by GET /api/widget/today-sales. Amounts are rupees. */
data class Shop(val name: String, val bills: Int, val sales: Double, val returns: Double, val net: Double)

/** The today-sales response (apps/api/src/modules/widget/service.ts). */
data class Sales(
    val date: String,
    val updatedAt: Instant,
    val shops: List<Shop>,
    val websiteOrders: Int,
    val websiteSales: Double,
    val totalNet: Double,
) {
    companion object {
        /** Throws if the body is not the expected shape. */
        fun parse(body: String): Sales {
            val json = JSONObject(body)
            val shops = json.getJSONArray("shops")
            val website = json.getJSONObject("website")
            return Sales(
                date = json.getString("date"),
                updatedAt = Instant.parse(json.getString("updatedAt")),
                shops = (0 until shops.length()).map { i ->
                    val s = shops.getJSONObject(i)
                    Shop(
                        name = s.getString("name"),
                        bills = s.getInt("bills"),
                        sales = s.getDouble("sales"),
                        returns = s.getDouble("returns"),
                        net = s.getDouble("net"),
                    )
                },
                websiteOrders = website.getInt("orders"),
                websiteSales = website.getDouble("sales"),
                totalNet = json.getJSONObject("total").getDouble("net"),
            )
        }
    }
}
