import { Router } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { cached, publicCacheHeaders } from "../../lib/publicCache.js";
import { describeSettings, saveServiceSettings, type SettingChanges } from "../../lib/serviceSettings.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { assertCurrentPassword } from "./reauth.js";
import { googleRedirectUri } from "../auth/google.js";
import { assertSavable, publicSettings, sendTestEmail, settingsSaveBody, testCashfree, testSmtp } from "./settings.js";
import { createEntry, deleteEntry, getVault, rekeyVault, setupVault, updateEntry, vaultBlob, vaultKeyBody, vaultRekeyBody } from "./vault.js";

/** GET /api/settings/public: what the shop needs at runtime. No secrets. */
export const publicSettingsRouter = Router();

publicSettingsRouter.get("/public", publicCacheHeaders(60, 300), async (_req, res) => {
  res.json(await cached("settings:public", async () => publicSettings()));
});

// The routers below are mounted inside opsRouter, behind requireStaff and DEVELOPER only (access.admin, see ops/routes.ts).

/** Service keys and settings. Secrets are only ever returned masked. */
export const serviceSettingsRouter = Router();

serviceSettingsRouter.get("/", (_req, res) => {
  // The redirect URI is not a setting: it is fixed by the shop domain and must be pasted into the Google console.
  res.json({ settings: describeSettings(), googleRedirectUri: googleRedirectUri() });
});

serviceSettingsRouter.put("/", async (req, res) => {
  const { currentPassword, values } = settingsSaveBody.parse(req.body);
  const changes = values as SettingChanges;
  await assertCurrentPassword(req.staff!.id, currentPassword);
  assertSavable(changes);
  await saveServiceSettings(changes, req.staff!.id);
  await audit(req, { action: "settings.update", targetType: "ServiceSetting", fields: Object.keys(changes) });
  res.json({ settings: describeSettings() });
});

const testParam = z.object({ service: z.enum(["cashfree", "smtp"]) });

serviceSettingsRouter.post("/test/:service", async (req, res) => {
  const { service } = testParam.parse(req.params);
  const result = service === "cashfree" ? await testCashfree() : await testSmtp();
  await audit(req, { action: "settings.test", targetType: "ServiceSetting", targetId: service });
  res.json(result);
});

const testEmailBody = z.object({ to: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional() }).strict();

serviceSettingsRouter.post("/test-email", async (req, res) => {
  const body = testEmailBody.parse(req.body ?? {});
  const to = body.to ?? (await prisma.user.findUnique({ where: { id: req.staff!.id }, select: { email: true } }))?.email;
  if (!to) throw new HttpError(400, "Enter an address to send the test email to");
  const result = await sendTestEmail(to);
  await audit(req, { action: "settings.test", targetType: "ServiceSetting", targetId: "smtp-send" });
  res.json(result);
});

/** Zero-knowledge vault: ciphertext and IVs only. Audited without content. */
export const vaultRouter = Router();

vaultRouter.get("/", async (_req, res) => {
  res.json(await getVault());
});

vaultRouter.post("/setup", async (req, res) => {
  await setupVault(vaultKeyBody.parse(req.body), req.staff!.id);
  await audit(req, { action: "vault.setup", targetType: "Vault" });
  res.status(201).json(await getVault());
});

vaultRouter.put("/passphrase", async (req, res) => {
  const input = vaultRekeyBody.parse(req.body);
  await rekeyVault(input, req.staff!.id);
  await audit(req, { action: "vault.passphrase", targetType: "Vault" });
  res.json(await getVault());
});

vaultRouter.post("/entries", async (req, res) => {
  const entry = await createEntry(vaultBlob.parse(req.body), req.staff!.id);
  await audit(req, { action: "vault.entry.create", targetType: "VaultEntry", targetId: entry.id });
  res.status(201).json({ entry });
});

vaultRouter.put("/entries/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const entry = await updateEntry(id, vaultBlob.parse(req.body), req.staff!.id);
  await audit(req, { action: "vault.entry.update", targetType: "VaultEntry", targetId: id });
  res.json({ entry });
});

vaultRouter.delete("/entries/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await deleteEntry(id);
  await audit(req, { action: "vault.entry.delete", targetType: "VaultEntry", targetId: id });
  res.status(204).end();
});

/** Read-only audit trail, newest first. */
export const auditRouter = Router();

const auditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

auditRouter.get("/", async (req, res) => {
  const { page, pageSize } = auditQuery.parse(req.query);
  const [total, rows] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.findMany({
      orderBy: { id: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        action: true,
        targetType: true,
        targetId: true,
        fields: true,
        ip: true,
        createdAt: true,
        actor: { select: { id: true, name: true } },
      },
    }),
  ]);
  res.json({ entries: rows, total, page, pageSize });
});
