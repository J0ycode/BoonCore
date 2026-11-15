import type { Word } from "./words.js";

/** Below this many characters the PDF is treated as a scan with no usable text layer. */
const MIN_TEXT_CHARS = 40;
const MAX_PDF_PAGES = 20;

/**
 * Reads a digital PDF's text layer as word boxes (top-left origin, PDF points) so there is no OCR error at all.
 * Returns null when the PDF has no meaningful text (a scan), so the caller can rasterise and OCR it instead.
 */
export async function pdfWords(pdf: Buffer, firstPage = 1): Promise<{ words: Word[]; pages: number } | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(pdf),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const words: Word[] = [];
    let chars = 0;
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const { height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , d, e, f] = item.transform as number[];
        const h = Math.abs(item.height || d) || 10;
        const charW = item.width / Math.max(1, item.str.length);
        const top = height - f - h;
        // Text runs often hold several words; each gets its share of the run's width.
        for (const m of item.str.matchAll(/\S+/g)) {
          const x0 = e + (m.index ?? 0) * charW;
          words.push({ text: m[0], x0, x1: x0 + m[0].length * charW, y0: top, y1: top + h, conf: 100, page: firstPage + n - 1 });
          chars += m[0].length;
        }
      }
      page.cleanup();
    }
    return chars >= MIN_TEXT_CHARS ? { words, pages } : null;
  } finally {
    await task.destroy();
  }
}
