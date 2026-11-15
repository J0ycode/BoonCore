import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { uploadDir } from "../../lib/config.js";
import { MAX_INPUT_PIXELS } from "../../lib/images.js";
import { hasBinary, runBinary } from "./bin.js";
import type { Word } from "./words.js";

/** Long side the page is scaled to before OCR: about 300 DPI for an A4 bill, where Tesseract reads best. */
const OCR_TARGET = 3300;
const OCR_TIMEOUT_MS = 90_000;
/** Scanned PDFs: at most this many pages are rasterised and read. */
export const MAX_OCR_PAGES = 6;

/**
 * Cleans a photo or scan for OCR: EXIF rotation, grayscale, scale to ~300 DPI, divide by a blurred copy of itself to
 * flatten shadows and uneven light (adaptive contrast; colour-dodge with the negated background is a divide), then
 * stretch contrast and sharpen. Tesseract binarises the result itself (Otsu), which works far better on this.
 */
export async function preprocessForOcr(input: Buffer): Promise<Buffer> {
  const gray = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: "#ffffff" })
    .grayscale()
    .resize({ width: OCR_TARGET, height: OCR_TARGET, fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer();
  const background = await sharp(gray).blur(30).negate().png().toBuffer();
  return sharp(gray)
    .composite([{ input: background, blend: "colour-dodge" }])
    .grayscale()
    .normalise({ lower: 1, upper: 99 })
    .sharpen({ sigma: 1 })
    .png()
    .toBuffer();
}

/** Parses Tesseract's TSV output: level-5 rows are words with their box and confidence. */
export function parseTsv(tsv: string, page: number): Word[] {
  const words: Word[] = [];
  for (const row of tsv.split(/\r?\n/).slice(1)) {
    const c = row.split("\t");
    if (c.length < 12 || c[0] !== "5") continue;
    const text = c.slice(11).join("\t").trim();
    const conf = Number(c[10]);
    if (!text || conf < 0) continue;
    const [x, y, w, h] = [Number(c[6]), Number(c[7]), Number(c[8]), Number(c[9])];
    words.push({ text, x0: x, y0: y, x1: x + w, y1: y + h, conf, page, line: `${c[2]}-${c[3]}-${c[4]}` });
  }
  return words;
}

/** Native tesseract (installed in the API image): LSTM engine, "single column of variable-size text" layout. */
async function nativeOcr(png: Buffer, page: number): Promise<Word[]> {
  const file = path.join(tmpdir(), `bill-ocr-${randomUUID()}.png`);
  try {
    await writeFile(file, png);
    const out = await runBinary(
      "tesseract",
      [file, "stdout", "-l", "eng", "--oem", "1", "--psm", "4", "--dpi", "300", "-c", "preserve_interword_spaces=1", "tsv"],
      OCR_TIMEOUT_MS,
    );
    return parseTsv(out.toString("utf8"), page);
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * tesseract.js fallback (WebAssembly, runs in this process) for machines without the binary, e.g. Windows dev.
 * The English model is downloaded once and cached under the uploads directory; no image ever leaves the server.
 */
async function wasmOcr(png: Buffer, page: number): Promise<Word[]> {
  const { createWorker, PSM } = await import("tesseract.js");
  const cachePath = path.join(uploadDir(), ".ocr-cache");
  await mkdir(cachePath, { recursive: true });
  const worker = await createWorker("eng", 1, { cachePath });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(png, {}, { blocks: true });
    const words: Word[] = [];
    let lineNo = 0;
    for (const block of data.blocks ?? [])
      for (const para of block.paragraphs)
        for (const line of para.lines) {
          lineNo++;
          for (const w of line.words) {
            if (w.text.trim()) words.push({ text: w.text.trim(), ...w.bbox, conf: w.confidence, page, line: String(lineNo) });
          }
        }
    return words;
  } finally {
    await worker.terminate();
  }
}

export type OcrEngine = "tesseract" | "tesseract.js";

export async function ocrEngine(): Promise<OcrEngine> {
  return (await hasBinary("tesseract")) ? "tesseract" : "tesseract.js";
}

/** Reads one page image into word boxes. */
export async function ocrImage(input: Buffer, page: number): Promise<Word[]> {
  const png = await preprocessForOcr(input);
  return (await ocrEngine()) === "tesseract" ? nativeOcr(png, page) : wasmOcr(png, page);
}

/** Rasterises a scanned PDF's pages at 300 DPI with poppler's pdftoppm. Null when pdftoppm is not installed. */
export async function rasterisePdf(pdf: Buffer): Promise<Buffer[] | null> {
  if (!(await hasBinary("pdftoppm", "-v"))) return null;
  const dir = path.join(tmpdir(), `bill-pdf-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(path.join(dir, "in.pdf"), pdf);
    await runBinary("pdftoppm", ["-r", "300", "-gray", "-png", "-f", "1", "-l", String(MAX_OCR_PAGES), path.join(dir, "in.pdf"), path.join(dir, "p")], OCR_TIMEOUT_MS);
    const pages = (await readdir(dir)).filter((f) => f.startsWith("p") && f.endsWith(".png")).sort();
    return Promise.all(pages.map((f) => readFile(path.join(dir, f))));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
