import { Router } from "express";
import { z } from "zod";
import { indianPhone } from "../../lib/validators.js";
import { getShopSettings, getTemplates, updateShopSettings, updateTemplate } from "./service.js";
import { TEMPLATE_KEYS, TEMPLATE_MAX_LENGTH } from "./templates.js";

const keyParam = z.object({ key: z.enum(TEMPLATE_KEYS) });
const templateBody = z.object({ body: z.string().trim().min(1).max(TEMPLATE_MAX_LENGTH) });
const settingsBody = z
  .object({
    shopName: z.string().trim().min(1).max(80),
    phone: indianPhone,
    /** Paise; 0 = free gift wrap. */
    giftWrapFee: z.number().int().min(0).max(100_000).optional(),
    deliveryDaysMin: z.number().int().min(0).max(60).optional(),
    deliveryDaysMax: z.number().int().min(0).max(60).optional(),
  })
  .refine((b) => b.deliveryDaysMin === undefined || b.deliveryDaysMax === undefined || b.deliveryDaysMin <= b.deliveryDaysMax, {
    message: "The fastest delivery cannot be later than the slowest",
    path: ["deliveryDaysMax"],
  });

/** Mounted at /api/admin/settings behind requireStaff (see app.ts). Contract: docs/contracts/phase4-5.md. */
export const adminSettingsRouter = Router();

adminSettingsRouter.get("/", async (_req, res) => {
  res.json({ settings: await getShopSettings() });
});

adminSettingsRouter.put("/", async (req, res) => {
  res.json({ settings: await updateShopSettings(settingsBody.parse(req.body)) });
});

adminSettingsRouter.get("/templates", async (_req, res) => {
  res.json({ templates: await getTemplates() });
});

adminSettingsRouter.put("/templates/:key", async (req, res) => {
  const { key } = keyParam.parse(req.params);
  const { body } = templateBody.parse(req.body);
  res.json({ template: await updateTemplate(key, body, req.staff!.id) });
});
