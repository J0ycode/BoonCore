import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";

/** The browser derives the key with PBKDF2-SHA256; fewer iterations than this are refused. */
export const MIN_VAULT_ITERATIONS = 600_000;

const base64 = (min: number, max: number) =>
  z.string().min(min).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/, "Expected base64");
/** 12-byte AES-GCM IV. */
const iv = base64(16, 16);
const ciphertext = base64(24, 87_400);
/** 16-byte PBKDF2 salt. */
const salt = base64(24, 24);

// .strict(): plaintext fields such as title or password are rejected, so the server can never store them.
export const vaultBlob = z.object({ ciphertext, iv }).strict();
export const vaultKeyBody = z
  .object({ salt, iterations: z.number().int().min(MIN_VAULT_ITERATIONS).max(10_000_000), verifier: vaultBlob })
  .strict();
export const vaultRekeyBody = vaultKeyBody
  .extend({ entries: z.array(vaultBlob.extend({ id: z.number().int().positive() }).strict()).max(1000) })
  .strict();

type KeyInput = z.infer<typeof vaultKeyBody>;

const metaOut = (m: { salt: string; iterations: number; verifierCiphertext: string; verifierIv: string; updatedAt: Date }) => ({
  salt: m.salt,
  iterations: m.iterations,
  verifier: { ciphertext: m.verifierCiphertext, iv: m.verifierIv },
  updatedAt: m.updatedAt,
});

const entrySelect = { id: true, ciphertext: true, iv: true, createdAt: true, updatedAt: true } as const;

export async function getVault() {
  const meta = await prisma.vaultMeta.findUnique({ where: { id: 1 } });
  const entries = meta ? await prisma.vaultEntry.findMany({ select: entrySelect, orderBy: { id: "asc" } }) : [];
  return { vault: meta ? metaOut(meta) : null, entries };
}

const keyData = (input: KeyInput, userId: number) => ({
  salt: input.salt,
  iterations: input.iterations,
  verifierCiphertext: input.verifier.ciphertext,
  verifierIv: input.verifier.iv,
  updatedById: userId,
});

export async function setupVault(input: KeyInput, userId: number) {
  const exists = await prisma.vaultMeta.count();
  if (exists) throw new HttpError(409, "The vault is already set up");
  await prisma.vaultMeta.create({ data: { id: 1, ...keyData(input, userId) } });
}

async function assertVault() {
  if (!(await prisma.vaultMeta.count())) throw new HttpError(409, "Set up the vault first");
}

export async function createEntry(blob: z.infer<typeof vaultBlob>, userId: number) {
  await assertVault();
  return prisma.vaultEntry.create({ data: { ...blob, updatedById: userId }, select: entrySelect });
}

export async function updateEntry(id: number, blob: z.infer<typeof vaultBlob>, userId: number) {
  const updated = await prisma.vaultEntry.updateMany({ where: { id }, data: { ...blob, updatedById: userId } });
  if (updated.count === 0) throw new HttpError(404, "Vault entry not found");
  return prisma.vaultEntry.findUniqueOrThrow({ where: { id }, select: entrySelect });
}

export async function deleteEntry(id: number) {
  const deleted = await prisma.vaultEntry.deleteMany({ where: { id } });
  if (deleted.count === 0) throw new HttpError(404, "Vault entry not found");
}

/** New passphrase: every entry re-encrypted in the browser. All entries must be included, in one transaction. */
export async function rekeyVault(input: z.infer<typeof vaultRekeyBody>, userId: number) {
  await prisma.$transaction(async (tx) => {
    const meta = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "VaultMeta" WHERE "id" = 1 FOR UPDATE`;
    if (meta.length === 0) throw new HttpError(409, "Set up the vault first");
    const current = (await tx.vaultEntry.findMany({ select: { id: true } })).map((e) => e.id).sort((a, b) => a - b);
    const given = input.entries.map((e) => e.id).sort((a, b) => a - b);
    if (current.length !== given.length || current.some((id, i) => id !== given[i])) {
      throw new HttpError(409, "The vault changed while you were working. Unlock it again and retry.");
    }
    for (const e of input.entries) {
      await tx.vaultEntry.update({ where: { id: e.id }, data: { ciphertext: e.ciphertext, iv: e.iv, updatedById: userId } });
    }
    await tx.vaultMeta.update({ where: { id: 1 }, data: keyData(input, userId) });
  });
}
