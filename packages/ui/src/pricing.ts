/** Whole-percent discount of price against MRP, 0 when there is none. Shared by the admin and store size editors. */
export const discountPercent = (price: number, mrp: number) => (mrp > price && mrp > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0)
