import { Router } from "express";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { ONLINE_LOCATION_CODE } from "../../lib/stock.js";

/** Mounted at /api/admin/dashboard behind requireStaff (see app.ts). Contract: docs/contracts/phase4-5.md. */
export const adminDashboardRouter = Router();

adminDashboardRouter.get("/summary", async (_req, res) => {
  const now = new Date();
  const [toPack, toShip, today, lowStock, pendingOtp] = await prisma.$transaction([
    prisma.order.count({ where: { status: "PAID" } }),
    prisma.order.count({ where: { status: "PACKED" } }),
    // Paid today (IST) and not cancelled since.
    prisma.order.aggregate({
      where: { paidAt: { gte: istDayStart(now) }, status: { in: ["PAID", "PACKED", "SHIPPED", "DELIVERED"] } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.inventoryLevel.count({
      // The website admin dashboard counts website stock only; the store system handles the other locations.
      where: { quantity: { lte: prisma.inventoryLevel.fields.lowStockThreshold }, location: { code: ONLINE_LOCATION_CODE } },
    }),
    prisma.otpRequest.count({ where: { expiresAt: { gt: now }, sentAt: null } }),
  ]);
  res.json({
    summary: {
      toPack,
      toShip,
      todayPaidCount: today._count._all,
      todayPaidRevenue: today._sum.total ?? 0,
      lowStock,
      pendingOtp,
    },
  });
});
