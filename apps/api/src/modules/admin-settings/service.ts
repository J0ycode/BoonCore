import type { MessageTemplateKey } from "../../generated/prisma/client.js";
import { commerce } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS } from "./templates.js";

export const DEFAULT_SHOP_NAME = "Boon Baby";

/** Store name and phone live in Setting. Delivery pricing comes from env config (checkout reads it there), so it is read-only here. */
export async function getShopSettings() {
  const rows = await prisma.setting.findMany({ where: { key: { in: ["shopName", "phone"] } } });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const { deliveryFeePaise, freeDeliveryThresholdPaise } = commerce();
  return {
    shopName: value("shopName") || DEFAULT_SHOP_NAME,
    phone: value("phone") ?? "",
    deliveryFee: deliveryFeePaise,
    freeDeliveryThreshold: freeDeliveryThresholdPaise,
  };
}

export async function updateShopSettings(input: { shopName: string; phone: string }) {
  await prisma.$transaction(
    (["shopName", "phone"] as const).map((key) =>
      prisma.setting.upsert({ where: { key }, create: { key, value: input[key] }, update: { value: input[key] } }),
    ),
  );
  return getShopSettings();
}

/** Every key is returned; keys staff have not edited fall back to the defaults. */
export async function getTemplates() {
  const rows = await prisma.messageTemplate.findMany({ include: { updatedBy: { select: { name: true } } } });
  return TEMPLATE_KEYS.map((key) => {
    const row = rows.find((r) => r.key === key);
    return {
      key,
      body: row?.body ?? DEFAULT_TEMPLATES[key],
      defaultBody: DEFAULT_TEMPLATES[key],
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy?.name ?? null,
    };
  });
}

export async function templateBody(key: MessageTemplateKey) {
  const row = await prisma.messageTemplate.findUnique({ where: { key }, select: { body: true } });
  return row?.body ?? DEFAULT_TEMPLATES[key];
}

export async function updateTemplate(key: MessageTemplateKey, body: string, userId: number) {
  await prisma.messageTemplate.upsert({
    where: { key },
    create: { key, body, updatedById: userId },
    update: { body, updatedById: userId },
  });
  return (await getTemplates()).find((t) => t.key === key)!;
}
