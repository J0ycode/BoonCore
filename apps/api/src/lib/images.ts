import { isTestMode } from "./prisma.js";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata, type OutputInfo } from "sharp";
import { HttpError } from "../middleware/error.js";
import { uploadDir } from "./config.js";

/** Responsive WebP widths written next to every upload as <uuid>-<w>.webp. Never larger than the source. */
export const RENDITION_WIDTHS = [320, 640, 960, 1280, 1600] as const;
/** The stored master (the fallback `url`) is capped to this many pixels on its long side. */
export const MASTER_MAX = 2000;
/** Inputs above this pixel count are rejected before decoding (decompression bombs). 40 MP covers any phone camera. */
export const MAX_INPUT_PIXELS = 40_000_000;
const WEBP_QUALITY = 78;
const JPEG_QUALITY = 82;

export type ImageExt = "jpg" | "png" | "webp";
export type ImageVariant = { w: number; url: string };
export type ProcessedImage = { storageKey: string; url: string; width: number; height: number; variants: ImageVariant[] };

/** One libvips thread per image and one image at a time keep uploads from starving the API on a 4-vCPU box. */
sharp.concurrency(1);
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

/** Detects the real image type from its first bytes; the client-sent MIME type is not trusted. */
export function sniffImage(buf: Buffer): ImageExt | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

const uuidOf = (storageKey: string) => path.basename(storageKey).replace(/\.[a-z]+$/i, "");
export const renditionKey = (storageKey: string, w: number) => `${uuidOf(storageKey)}-${w}.webp`;
const sidecarKey = (storageKey: string) => `${uuidOf(storageKey)}.json`;

/** Widths to generate for a source this wide: every rendition width up to (and including) the source width. */
export const renditionWidths = (sourceWidth: number) => RENDITION_WIDTHS.filter((w) => w <= sourceWidth);

/** Builds the `srcset` attribute value; null when there are no renditions. */
export function srcsetOf(variants: ImageVariant[] | null | undefined): string | null {
  return variants && variants.length > 0 ? variants.map((v) => `${v.url} ${v.w}w`).join(", ") : null;
}

const open = (input: Buffer) => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });

/**
 * Re-encodes an upload: applies the EXIF orientation, strips all metadata (GPS included), caps the long side at
 * MASTER_MAX and writes WebP renditions. PNGs with transparency become a WebP master, other PNGs a JPEG master.
 * `master` (optional) reuses an existing file name so the backfill keeps already-referenced URLs.
 */
async function encode(input: Buffer, ext: ImageExt, master?: string): Promise<ProcessedImage & { files: [string, Buffer][] }> {
  let meta: Metadata;
  try {
    meta = await open(input).metadata();
  } catch {
    throw new HttpError(400, "This image could not be read");
  }
  if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_INPUT_PIXELS) throw new HttpError(400, "This image has too many pixels");

  const outExt: ImageExt = master ? (path.extname(master).slice(1) as ImageExt) : ext === "png" ? (meta.hasAlpha ? "webp" : "jpg") : ext;
  const storageKey = master ? path.basename(master) : `${randomUUID()}.${outExt}`;
  const base = () => open(input).rotate().resize({ width: MASTER_MAX, height: MASTER_MAX, fit: "inside", withoutEnlargement: true });

  let mainBuf: Buffer;
  let info: OutputInfo;
  try {
    const pipeline = base();
    if (outExt === "jpg") pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: JPEG_QUALITY, mozjpeg: true });
    else if (outExt === "png") pipeline.png({ compressionLevel: 9 });
    else pipeline.webp({ quality: WEBP_QUALITY, effort: 4 });
    ({ data: mainBuf, info } = await pipeline.toBuffer({ resolveWithObject: true }));
  } catch {
    throw new HttpError(400, "This image could not be read");
  }

  const files: [string, Buffer][] = [[storageKey, mainBuf]];
  const variants: ImageVariant[] = [];
  for (const w of renditionWidths(info.width)) {
    const buf = await sharp(mainBuf).resize({ width: w, withoutEnlargement: true }).webp({ quality: WEBP_QUALITY, effort: 4 }).toBuffer();
    const key = renditionKey(storageKey, w);
    files.push([key, buf]);
    variants.push({ w, url: `/uploads/${key}` });
  }
  const processed = { storageKey, url: `/uploads/${storageKey}`, width: info.width, height: info.height, variants };
  files.push([sidecarKey(storageKey), Buffer.from(JSON.stringify({ width: info.width, height: info.height, variants }))]);
  return { ...processed, files };
}

/** Validates, optimises and stores a new upload with its renditions. Rejects anything that is not JPEG/PNG/WebP. */
export function storeImage(input: Buffer): Promise<ProcessedImage> {
  const ext = sniffImage(input);
  if (!ext) return Promise.reject(new HttpError(400, "Only JPEG, PNG or WebP images are allowed"));
  return serial(async () => {
    const { files, ...processed } = await encode(input, ext);
    const dir = uploadDir();
    await mkdir(dir, { recursive: true });
    try {
      for (const [key, buf] of files) await writeFile(path.join(dir, key), buf, { flag: "wx" });
    } catch (err) {
      await removeImageFiles(processed.storageKey);
      throw err;
    }
    return processed;
  });
}

/**
 * Optimises an existing upload in place (backfill). New files are written to temporary names first and only then
 * renamed over the original, so a failure never leaves the original missing.
 */
export function reprocessStoredImage(storageKey: string): Promise<ProcessedImage> {
  return serial(async () => {
    const dir = uploadDir();
    const name = path.basename(storageKey);
    const input = await readFile(path.join(dir, name));
    const ext = sniffImage(input);
    if (!ext) throw new Error(`${name} is not a JPEG, PNG or WebP image`);
    const { files, ...processed } = await encode(input, ext, name);
    const tmp = files.map(([key, buf]) => [key, `${key}.${randomUUID()}.tmp`, buf] as const);
    try {
      for (const [, t, buf] of tmp) await writeFile(path.join(dir, t), buf, { flag: "wx" });
    } catch (err) {
      await Promise.all(tmp.map(([, t]) => unlinkQuiet(path.join(dir, t))));
      throw err;
    }
    const [main, ...rest] = tmp;
    for (const [key, t] of rest) await rename(path.join(dir, t), path.join(dir, key));
    await rename(path.join(dir, main[1]), path.join(dir, main[0]));
    return processed;
  });
}

async function unlinkQuiet(file: string) {
  try {
    await unlink(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/** Deletes an upload, every rendition and its sidecar. Missing files are ignored. */
export async function removeImageFiles(storageKey: string) {
  // The test sandbox shares the live upload folder: a test delete must not remove a real product's files.
  if (isTestMode()) return;
  const dir = uploadDir();
  const name = path.basename(storageKey);
  await Promise.all([
    unlinkQuiet(path.join(dir, name)),
    unlinkQuiet(path.join(dir, sidecarKey(name))),
    ...RENDITION_WIDTHS.map((w) => unlinkQuiet(path.join(dir, renditionKey(name, w)))),
  ]);
}

type Sidecar = { width: number; height: number; variants: ImageVariant[] };
const sidecarCache = new Map<string, Sidecar>();

/**
 * Size and renditions of an upload referenced by URL ("/uploads/<uuid>.<ext>"), read from its sidecar JSON.
 * Uploads are content-addressed, so hits are cached for the life of the process. Null for non-upload URLs or
 * uploads that have not been optimised yet.
 */
export async function uploadInfo(url: string | null | undefined): Promise<Sidecar | null> {
  const m = url ? /^\/uploads\/([a-f0-9-]{36})\.(jpg|png|webp)$/.exec(url) : null;
  if (!m) return null;
  const hit = sidecarCache.get(m[1]);
  if (hit) return hit;
  try {
    const parsed = JSON.parse(await readFile(path.join(uploadDir(), `${m[1]}.json`), "utf8")) as Sidecar;
    if (sidecarCache.size > 5000) sidecarCache.clear();
    sidecarCache.set(m[1], parsed);
    return parsed;
  } catch {
    return null;
  }
}
