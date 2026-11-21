import PDFDocument from "pdfkit";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { getShopSettings } from "../admin-settings/service.js";

// The built-in Helvetica has no rupee glyph, so amounts print as "Rs. 1,234.00".
const amount = (paise: number) =>
  `Rs. ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const istDate = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

/** Plain retail invoice. The shop is not GST-registered: no GSTIN and no tax lines. */
export async function invoicePdf(orderNo: string): Promise<{ number: string; pdf: Buffer }> {
  const order = await prisma.order.findUnique({
    where: { orderNo },
    include: { items: { orderBy: { id: "asc" } }, invoice: true, payments: { where: { status: "SUCCESS" }, take: 1 } },
  });
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.invoice) throw new HttpError(404, "This order has no invoice yet");
  const { invoice } = order;
  const shop = await getShopSettings();

  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Invoice ${invoice.number}`, Author: shop.shopName } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = 50;
  const right = doc.page.width - 50;
  doc.font("Helvetica-Bold").fontSize(20).text(shop.shopName, left, 50);
  if (shop.phone) doc.font("Helvetica").fontSize(10).text(`Phone: ${shop.phone}`);
  doc.font("Helvetica-Bold").fontSize(14).text("INVOICE", left, 50, { align: "right" });
  doc.font("Helvetica").fontSize(10);
  doc.text(`Invoice no: ${invoice.number}`, { align: "right" });
  doc.text(`Invoice date: ${istDate(invoice.issuedAt)}`, { align: "right" });
  doc.text(`Order no: ${order.orderNo}`, { align: "right" });
  doc.text(`Order date: ${istDate(order.createdAt)}`, { align: "right" });

  doc.moveDown(2);
  doc.font("Helvetica-Bold").text("Bill to", left);
  doc.font("Helvetica");
  const address = [
    order.shipName,
    order.shipLine1,
    order.shipLine2,
    order.shipLandmark,
    `${order.shipCity}, ${order.shipState} ${order.shipPincode}`,
    `Phone: ${order.shipPhone}`,
  ].filter(Boolean);
  for (const line of address) doc.text(line as string);

  const cols = { item: left, qty: 330, price: 390, total: 470 };
  const header = (y: number) => {
    doc.font("Helvetica-Bold");
    doc.text("Item", cols.item, y);
    doc.text("Qty", cols.qty, y, { width: 50, align: "right" });
    doc.text("Price", cols.price, y, { width: 70, align: "right" });
    doc.text("Amount", cols.total, y, { width: right - cols.total, align: "right" });
    doc.moveTo(left, y + 14).lineTo(right, y + 14).stroke();
    doc.font("Helvetica");
    return y + 20;
  };
  let y = header(doc.y + 20);
  for (const item of order.items) {
    const label = `${item.productName} (${item.variantLabel})\nSKU ${item.sku}`;
    const height = doc.heightOfString(label, { width: cols.qty - cols.item - 10 });
    if (y + height > doc.page.height - 120) {
      doc.addPage();
      y = header(50);
    }
    doc.text(label, cols.item, y, { width: cols.qty - cols.item - 10 });
    doc.text(String(item.qty), cols.qty, y, { width: 50, align: "right" });
    doc.text(amount(item.price), cols.price, y, { width: 70, align: "right" });
    doc.text(amount(item.price * item.qty), cols.total, y, { width: right - cols.total, align: "right" });
    y += height + 8;
  }
  doc.moveTo(left, y).lineTo(right, y).stroke();
  y += 10;

  const totals: [string, string][] = [["Subtotal", amount(order.subtotal)]];
  if (order.discount > 0) totals.push([`Discount${order.couponCode ? ` (${order.couponCode})` : ""}`, `- ${amount(order.discount)}`]);
  totals.push(["Delivery", order.deliveryFee > 0 ? amount(order.deliveryFee) : "Free"]);
  if (order.giftWrap) totals.push(["Gift wrap", order.giftWrapFee > 0 ? amount(order.giftWrapFee) : "Free"]);
  if (order.creditDiscount > 0) totals.push([`Boon Credits (${order.creditsRedeemed})`, `- ${amount(order.creditDiscount)}`]);
  for (const [label, value] of totals) {
    doc.text(label, cols.price - 80, y, { width: 150 });
    doc.text(value, cols.total, y, { width: right - cols.total, align: "right" });
    y += 16;
  }
  doc.font("Helvetica-Bold");
  doc.text("Total", cols.price - 80, y, { width: 150 });
  doc.text(amount(order.total), cols.total, y, { width: right - cols.total, align: "right" });
  doc.font("Helvetica");
  y += 30;

  const payment = order.payments[0];
  doc.text(payment ? `Paid online. Payment reference: ${payment.providerPaymentId ?? payment.providerOrderId}` : "Payment received.", left, y);
  doc.moveDown(2);
  doc.fontSize(9).fillColor("#555555").text("This is a computer-generated invoice and needs no signature.", left);

  doc.end();
  return { number: invoice.number, pdf: await done };
}
