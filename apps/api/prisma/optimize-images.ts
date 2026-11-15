import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";
import { access } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { uploadDir } from "../src/lib/config.js";
import { reprocessStoredImage } from "../src/lib/images.js";

config({ path: "../../.env", quiet: true });

// Usage (API container or apps/api): npx tsx prisma/optimize-images.ts
// Optimises every uploaded product image without renditions and every CMS-referenced upload without a sidecar.
// Safe to re-run: finished images are skipped. Each file keeps its name, so stored URLs stay valid.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const dir = uploadDir();
const UPLOAD_URL = /^\/uploads\/([a-f0-9-]{36}\.(?:jpg|png|webp))$/;

const exists = (file: string) =>
  access(path.join(dir, file)).then(
    () => true,
    () => false,
  );

let failed = 0;
async function run(label: string, total: number, index: number, job: () => Promise<void>) {
  try {
    await job();
    console.log(`[${index + 1}/${total}] ${label} ok`);
  } catch (err) {
    failed++;
    console.error(`[${index + 1}/${total}] ${label} failed: ${(err as Error).message}`);
  }
}

const products = (await prisma.productImage.findMany({ where: { storageKey: { not: null } }, orderBy: { id: "asc" } })).filter(
  (img) => img.variants === null,
);
console.log(`Product images to optimise: ${products.length}`);
for (const [i, img] of products.entries()) {
  const key = img.storageKey as string;
  await run(`product image #${img.id} ${key}`, products.length, i, async () => {
    if (!(await exists(path.basename(key)))) throw new Error("file missing");
    const out = await reprocessStoredImage(key);
    await prisma.productImage.update({ where: { id: img.id }, data: { width: out.width, height: out.height, variants: out.variants } });
  });
}

const [banners, posts, sections] = await Promise.all([
  prisma.cmsBanner.findMany({ select: { imageUrl: true, mobileImageUrl: true } }),
  prisma.cmsPost.findMany({ select: { coverImageUrl: true } }),
  prisma.cmsSection.findMany({ where: { type: "BANNER_STRIP" }, select: { config: true } }),
]);
const urls = [
  ...banners.flatMap((b) => [b.imageUrl, b.mobileImageUrl]),
  ...posts.map((p) => p.coverImageUrl),
  ...sections.map((s) => (s.config as { imageUrl?: unknown }).imageUrl),
];
const cmsKeys = [...new Set(urls.flatMap((u) => (typeof u === "string" ? (UPLOAD_URL.exec(u)?.[1] ?? []) : [])))];
const pending: string[] = [];
for (const key of cmsKeys) if (!(await exists(key.replace(/\.[a-z]+$/, ".json")))) pending.push(key);
console.log(`CMS uploads to optimise: ${pending.length}`);
for (const [i, key] of pending.entries()) {
  await run(`cms upload ${key}`, pending.length, i, async () => {
    if (!(await exists(key))) throw new Error("file missing");
    await reprocessStoredImage(key);
  });
}

await prisma.$disconnect();
console.log(failed ? `Done with ${failed} failure(s).` : "Done.");
process.exitCode = failed ? 1 : 0;
