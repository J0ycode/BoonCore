-- POS sales may bill sizes the system shows no stock for (stock was just imported and is not yet trusted), so a
-- shop's InventoryLevel can go below zero. Every other path (transfers, online orders, adjustments, imports) still
-- refuses that in applyStockChange, and the website pool counts a negative level as 0.
ALTER TABLE "InventoryLevel" DROP CONSTRAINT "InventoryLevel_quantity_nonnegative";
