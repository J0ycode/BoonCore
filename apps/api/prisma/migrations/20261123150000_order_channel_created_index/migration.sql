-- The ops Bills page lists POS bills across every shop by IST day range, newest first (Order.createdAt). Order had
-- no index on createdAt, so every page scanned all orders; this one serves the channel + date range filter and order.
CREATE INDEX "Order_channel_createdAt_idx" ON "Order"("channel", "createdAt");
