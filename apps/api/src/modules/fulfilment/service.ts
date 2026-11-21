import PDFDocument from "pdfkit";
import type { OrderStatus } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { setting } from "../../lib/serviceSettings.js";
import { getShopSettings } from "../admin-settings/service.js";

/** Website orders the store packs and ships: PAID (to pack) and PACKED (to ship). */
export const TO_FULFIL: OrderStatus[] = ["PAID", "PACKED"];

const istDate = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

export async function listToFulfil(status?: "PAID" | "PACKED") {
  const rows = await prisma.order.findMany({
    where: { channel: "ONLINE", status: status ?? { in: TO_FULFIL } },
    // Oldest paid first: work the queue in the order customers paid.
    orderBy: [{ paidAt: "asc" }, { id: "asc" }],
    take: 200,
    select: {
      orderNo: true,
      status: true,
      paidAt: true,
      createdAt: true,
      shipName: true,
      shipCity: true,
      shipPincode: true,
      giftWrap: true,
      items: { select: { qty: true } },
    },
  });
  return {
    items: rows.map(({ items, ...o }) => ({ ...o, units: items.reduce((n, i) => n + i.qty, 0), lines: items.length })),
  };
}

type PickFrom = { locationId: number; name: string; qty: number }[];

/** Everything the packer needs: lines with SKU, barcode and where the stock was taken from, plus the address and gift note. */
export async function pickList(orderNo: string) {
  const order = await prisma.order.findFirst({
    where: { orderNo, channel: "ONLINE" },
    select: {
      orderNo: true,
      status: true,
      paidAt: true,
      createdAt: true,
      shipName: true,
      shipPhone: true,
      shipLine1: true,
      shipLine2: true,
      shipLandmark: true,
      shipCity: true,
      shipState: true,
      shipPincode: true,
      giftWrap: true,
      giftNote: true,
      shipment: { select: { courier: true, trackingNo: true, trackingUrl: true, shippedAt: true } },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          productName: true,
          variantLabel: true,
          sku: true,
          qty: true,
          pickFrom: true,
          variant: { select: { barcode: true, product: { select: { images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } } } } } },
        },
      },
    },
  });
  if (!order) throw new HttpError(404, "Order not found");
  const { items, ...rest } = order;
  return {
    ...rest,
    items: items.map(({ variant, pickFrom, ...i }) => ({
      ...i,
      barcode: variant?.barcode ?? null,
      image: variant?.product.images[0]?.url ?? null,
      // Where checkout took the stock from (MAIN first, then shops), so the packer knows where to look.
      locations: Array.isArray(pickFrom) ? (pickFrom as PickFrom).map((p) => ({ name: p.name, qty: p.qty })) : [],
    })),
  };
}

/** A4 packing slip: address, items with SKU and quantity, gift note. No prices, so it can go in the parcel. */
export async function packingSlipPdf(orderNo: string): Promise<Buffer> {
  const order = await pickList(orderNo);
  const shop = await getShopSettings();
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Packing slip ${order.orderNo}`, Author: shop.shopName } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = 50;
  const right = doc.page.width - 50;
  doc.font("Helvetica-Bold").fontSize(20).text(shop.shopName, left, 50);
  // Our return address, so the courier can send an undelivered parcel back.
  const from = setting("brand.address")?.trim();
  doc.font("Helvetica").fontSize(10);
  if (from) doc.text(from, left, doc.y, { width: 280 });
  if (shop.phone) doc.text(`Phone: ${shop.phone}`);
  doc.font("Helvetica-Bold").fontSize(14).text("PACKING SLIP", left, 50, { align: "right" });
  doc.font("Helvetica").fontSize(10);
  doc.text(`Order no: ${order.orderNo}`, { align: "right" });
  doc.text(`Order date: ${istDate(order.paidAt ?? order.createdAt)}`, { align: "right" });

  doc.moveDown(2);
  doc.font("Helvetica-Bold").fontSize(11).text("Ship to", left);
  doc.font("Helvetica").fontSize(11);
  const address = [
    order.shipName,
    order.shipLine1,
    order.shipLine2,
    order.shipLandmark,
    `${order.shipCity}, ${order.shipState} ${order.shipPincode}`,
    `Phone: ${order.shipPhone}`,
  ].filter(Boolean);
  for (const line of address) doc.text(line as string);

  const cols = { item: left, sku: 320, qty: 470 };
  const header = (y: number) => {
    doc.font("Helvetica-Bold").fontSize(10);
    doc.text("Item", cols.item, y);
    doc.text("SKU", cols.sku, y);
    doc.text("Qty", cols.qty, y, { width: right - cols.qty, align: "right" });
    doc.moveTo(left, y + 14).lineTo(right, y + 14).stroke();
    doc.font("Helvetica");
    return y + 20;
  };
  let y = header(doc.y + 20);
  for (const item of order.items) {
    const label = `${item.productName} (${item.variantLabel})`;
    const height = doc.heightOfString(label, { width: cols.sku - cols.item - 10 });
    if (y + height > doc.page.height - 120) {
      doc.addPage();
      y = header(50);
    }
    doc.text(label, cols.item, y, { width: cols.sku - cols.item - 10 });
    doc.text(item.sku, cols.sku, y, { width: cols.qty - cols.sku - 10 });
    doc.text(String(item.qty), cols.qty, y, { width: right - cols.qty, align: "right" });
    y += height + 8;
  }
  doc.moveTo(left, y).lineTo(right, y).stroke();
  y += 16;
  const units = order.items.reduce((n, i) => n + i.qty, 0);
  doc.font("Helvetica-Bold").text(`${units} item${units === 1 ? "" : "s"}`, left, y);
  doc.font("Helvetica");
  if (order.giftWrap) {
    doc.moveDown(1.5);
    doc.font("Helvetica-Bold").text("Gift wrap this order", left);
    doc.font("Helvetica");
    if (order.giftNote) doc.text(`Gift note: ${order.giftNote}`, left, doc.y, { width: right - left });
  }
  doc.moveDown(2);
  doc.fontSize(9).fillColor("#555555").text("Thank you for shopping with us.", left);
  doc.end();
  return done;
}
