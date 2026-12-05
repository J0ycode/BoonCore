import { Router } from "express";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { WEBSITE_LOW_STOCK } from "../admin-products/service.js";

/** Mounted at /api/admin/dashboard behind requireStaff (see app.ts). Contract: docs/contracts/phase4-5.md. */
export const adminDashboardRouter = Router();

adminDashboardRouter.get("/summary", async (_req, res) => {
  const now = new Date();
  const [toPack, toShip, today, lowStock, pendingOtp] = await prisma.$transaction([
    prisma.order.count({ where: { status: "PAID" } }),
    prisma.order.count({ where: { status: "PACKED" } }),
    // Website orders paid today (IST) and not cancelled since; POS bills are excluded.
    prisma.order.aggregate({
      where: { channel: "ONLINE", paidAt: { gte: istDayStart(now) }, status: { in: ["PAID", "PACKED", "SHIPPED", "DELIVERED"] } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    // Sizes of live products whose pooled website stock is low.
    prisma.productVariant.count({
      where: { isActive: true, stock: { lte: WEBSITE_LOW_STOCK }, product: { isActive: true, websiteStatus: "LIVE" } },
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
