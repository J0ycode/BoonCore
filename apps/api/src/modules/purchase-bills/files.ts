import { isTestMode } from "../../lib/prisma.js";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { uploadDir } from "../../lib/config.js";
import { MAX_INPUT_PIXELS, sniffImage } from "../../lib/images.js";
import { HttpError } from "../../middleware/error.js";
import { hasBinary, runBinary } from "./bin.js";

/** Per-file upload cap, and how many pages (files) one bill may have. */
export const MAX_BILL_BYTES = 15 * 1024 * 1024;
export const MAX_BILL_FILES = 8;
/** Stored bill photos are capped to this long side: enough for re-reading small print, far smaller than a phone photo. */
export const BILL_IMAGE_MAX = 2400;
const BILL_WEBP_QUALITY = 80;

export type BillFileKind = "jpg" | "png" | "webp" | "heic" | "pdf";
export type StoredBillFile = { key: string; mime: "image/webp" | "application/pdf"; bytes: number; name: string };

/**
 * Bills live in a dot-directory under the uploads volume. The public /uploads static handler denies dotfiles, and
 * app.ts also refuses /uploads/.bills explicitly; the files are read only through the owner/developer endpoint.
 */
export const billDir = () => path.join(uploadDir(), ".bills");
const KEY_RE = /^[0-9a-f-]{36}\.(webp|pdf)$/;

/** Detects the real file type from its first bytes; the client-sent MIME type is not trusted. */
export function sniffBill(buf: Buffer): BillFileKind | null {
  const image = sniffImage(buf);
  if (image) return image;
  if (buf.length >= 5 && buf.toString("latin1", 0, 5) === "%PDF-") return "pdf";
  // ISO-BMFF "ftyp" box with a HEIF brand (iPhone photos).
  if (buf.length >= 12 && buf.toString("latin1", 4, 8) === "ftyp") {
    const brand = buf.toString("latin1", 8, 12);
    if (["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
  }
  return null;
}

/** HEIC needs a decoder sharp's prebuilt libvips lacks: the image's libheif tool converts it to JPEG first. */
async function heicToJpeg(buf: Buffer): Promise<Buffer> {
  try {
    return await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS }).jpeg({ quality: 95 }).toBuffer();
  } catch {
    // Fall through to the command-line decoder.
  }
  const tool = (await hasBinary("heif-dec")) ? "heif-dec" : (await hasBinary("heif-convert")) ? "heif-convert" : null;
  if (!tool) throw new HttpError(415, "HEIC photos cannot be read on this server. Take the photo as JPEG or upload a PDF");
  const base = path.join(tmpdir(), `bill-${randomUUID()}`);
  try {
    await writeFile(`${base}.heic`, buf);
    await runBinary(tool, [`${base}.heic`, `${base}.jpg`], 60_000);
    return await readFile(`${base}.jpg`);
  } catch {
    throw new HttpError(400, "This HEIC photo could not be read");
  } finally {
    await Promise.all([unlink(`${base}.heic`).catch(() => undefined), unlink(`${base}.jpg`).catch(() => undefined)]);
  }
}

/** EXIF-rotates, strips metadata, caps the long side and re-encodes as WebP. Only this compressed copy is kept. */
export async function compressBillImage(buf: Buffer, kind: Exclude<BillFileKind, "pdf">): Promise<Buffer> {
  const input = kind === "heic" ? await heicToJpeg(buf) : buf;
  try {
    const meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).metadata();
    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_INPUT_PIXELS) throw new HttpError(400, "This image has too many pixels");
    return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: BILL_IMAGE_MAX, height: BILL_IMAGE_MAX, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .webp({ quality: BILL_WEBP_QUALITY, effort: 4 })
      .toBuffer();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "This image could not be read");
  }
}

/** Archive thumbnails fit inside this box: sharp enough for a 2x-density grid tile, a few KB each. */
export const BILL_THUMB_BOX = { width: 360, height: 480 } as const;

/** Rasterises a PDF's first page at low DPI with poppler's pdftoppm. Null when pdftoppm is missing or fails. */
async function pdfFirstPage(pdf: Buffer): Promise<Buffer | null> {
  if (!(await hasBinary("pdftoppm", "-v"))) return null;
  const base = path.join(tmpdir(), `bill-thumb-${randomUUID()}`);
  try {
    await writeFile(`${base}.pdf`, pdf);
    // No output root with -singlefile writes the PNG to stdout.
    return await runBinary("pdftoppm", ["-r", "60", "-png", "-f", "1", "-l", "1", "-singlefile", `${base}.pdf`], 30_000);
  } catch {
    return null;
  } finally {
    await unlink(`${base}.pdf`).catch(() => undefined);
  }
}

/** Small WebP of a stored page for the archive grid; null when the page cannot be pictured (a PDF without pdftoppm). */
export async function billThumbnail(buf: Buffer, mime: StoredBillFile["mime"]): Promise<Buffer | null> {
  const source = mime === "application/pdf" ? await pdfFirstPage(buf) : buf;
  if (!source) return null;
  try {
    return await sharp(source, { limitInputPixels: MAX_INPUT_PIXELS })
      .resize({ ...BILL_THUMB_BOX, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .webp({ quality: 70, effort: 4 })
      .toBuffer();
  } catch {
    return null;
  }
}

/** Writes the first page's thumbnail and returns its key, or null when there is none to make. */
export async function storeBillThumbnail(first: StoredBillFile | undefined): Promise<string | null> {
  if (!first) return null;
  const thumb = await billThumbnail(await readBillFile(first.key), first.mime);
  if (!thumb) return null;
  const key = `${randomUUID()}.webp`;
  await mkdir(billDir(), { recursive: true });
  await writeFile(path.join(billDir(), key), thumb, { flag: "wx" });
  return key;
}

/** Validates and stores the uploaded pages. Returns the stored file list; nothing is written when any file is bad. */
export async function storeBillFiles(files: { buffer: Buffer; originalname: string }[]): Promise<StoredBillFile[]> {
  const prepared: { buf: Buffer; ext: "webp" | "pdf"; name: string }[] = [];
  for (const f of files) {
    const kind = sniffBill(f.buffer);
    if (!kind) throw new HttpError(415, "Upload JPG, PNG, WebP or HEIC photos, or a PDF");
    const name = path.basename(f.originalname || "bill").slice(0, 120);
    // PDFs are kept as uploaded: digital bills are already small, and the text layer must stay intact for extraction.
    if (kind === "pdf") prepared.push({ buf: f.buffer, ext: "pdf", name });
    else prepared.push({ buf: await compressBillImage(f.buffer, kind), ext: "webp", name });
  }
  await mkdir(billDir(), { recursive: true });
  const stored: StoredBillFile[] = [];
  try {
    for (const p of prepared) {
      const key = `${randomUUID()}.${p.ext}`;
      await writeFile(path.join(billDir(), key), p.buf, { flag: "wx" });
      stored.push({ key, mime: p.ext === "pdf" ? "application/pdf" : "image/webp", bytes: p.buf.length, name: p.name });
    }
  } catch (err) {
    await removeBillFiles(stored);
    throw err;
  }
  return stored;
}

/** Absolute path of a stored bill file; rejects anything that is not one of our generated keys. */
export function billFilePath(key: string): string {
  if (!KEY_RE.test(key)) throw new HttpError(404, "File not found");
  return path.join(billDir(), key);
}

export const readBillFile = (key: string) => readFile(billFilePath(key));

export async function removeBillFiles(files: { key: string }[]) {
  // The test sandbox shares the live bill folder: a test delete must not remove real bill files.
  if (isTestMode()) return;
  await Promise.all(files.map((f) => unlink(billFilePath(f.key)).catch(() => undefined)));
}

/** The JSON column, checked back into its shape. */
export function filesOf(json: unknown): StoredBillFile[] {
  if (!Array.isArray(json)) return [];
  return json.filter(
    (f): f is StoredBillFile =>
      typeof f === "object" && f !== null && typeof (f as StoredBillFile).key === "string" && KEY_RE.test((f as StoredBillFile).key),
  );
}
