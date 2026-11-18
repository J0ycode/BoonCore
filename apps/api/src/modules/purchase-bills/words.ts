/** A word with its box on the page, from a PDF text layer or OCR. conf is 0-100 (100 for a text layer). */
export type Word = { text: string; x0: number; y0: number; x1: number; y1: number; conf: number; page: number; line?: string };

/** Words close together on one line: one table cell or one label ("Taxable Value"). */
export type Cell = { text: string; x0: number; x1: number; conf: number };

export type Line = { page: number; y0: number; y1: number; words: Word[]; text: string; cells: Cell[] };

const height = (w: { y0: number; y1: number }) => Math.max(1, w.y1 - w.y0);

/** Table rules that OCR reads as characters: a ruled bill's column lines come out as | [ ] { } ¦. */
const RULE_ONLY = /^[|¦{}[\]]+$/;
const RULE_EDGES = /^[|¦{}[\]]+|[|¦{}[\]]+$/g;

/**
 * A word without the rule glyphs OCR glued to it ("2{|" → "2", "1,500.00}" → "1,500.00", "Gst%|" → "Gst%"), and a
 * closing bracket OCR added after an amount or percent ("270.00)" → "270.00"). Null when the word was only a rule.
 */
export function cleanWord(text: string): string | null {
  if (RULE_ONLY.test(text)) return null;
  // Only after an amount with decimals or a percent: "(Pack of 3)" keeps its bracket.
  const t = text.replace(RULE_EDGES, "").replace(/^(-?\d[\d,]*\.\d+|\d+(?:\.\d+)?%)\)+$/, "$1");
  return t || null;
}

/**
 * Splits a line's words into cells: a gap wider than 0.8 of the line height starts a new cell, and so does a column
 * rule that OCR read as "|" (dropped from the text).
 */
export function cellsOf(words: Word[], lineHeight = Math.max(...words.map(height))): Cell[] {
  const cells: Cell[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    cells.push({
      text: cur.map((w) => w.text).join(" "),
      x0: cur[0].x0,
      x1: cur[cur.length - 1].x1,
      conf: Math.min(...cur.map((w) => w.conf)),
    });
    cur = [];
  };
  for (const w of words) {
    const text = cleanWord(w.text);
    if (text === null) {
      flush();
      continue;
    }
    // A rule glued to the front or back of a word ("|item", "Rate|") is a column line too.
    const ruleBefore = /^[|¦{}[\]]/.test(w.text);
    const ruleAfter = /[|¦{}[\]]$/.test(w.text);
    const prev = cur[cur.length - 1];
    if (prev && (ruleBefore || w.x0 - prev.x1 > 0.8 * lineHeight)) flush();
    cur.push(text === w.text ? w : { ...w, text });
    if (ruleAfter) flush();
  }
  flush();
  return cells;
}

/**
 * Groups words into visual lines: sorted top to bottom, a word joins the current line when it overlaps the line
 * vertically by at least half its height. Tolerates the slight slope of a photographed page.
 */
export function groupLines(words: Word[]): Line[] {
  const sorted = words
    .filter((w) => w.text.trim())
    .sort((a, b) => a.page - b.page || (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const lines: { page: number; y0: number; y1: number; words: Word[] }[] = [];
  for (const w of sorted) {
    const line = lines[lines.length - 1];
    const overlap = line && line.page === w.page ? Math.min(line.y1, w.y1) - Math.max(line.y0, w.y0) : -1;
    if (line && overlap >= 0.5 * Math.min(height(w), line.y1 - line.y0 || 1)) {
      line.words.push(w);
      line.y0 = Math.min(line.y0, w.y0);
      line.y1 = Math.max(line.y1, w.y1);
    } else {
      lines.push({ page: w.page, y0: w.y0, y1: w.y1, words: [w] });
    }
  }
  return lines.flatMap(splitStacked).map((l) => {
    const ws = l.words.sort((a, b) => a.x0 - b.x0);
    // The line's span (ascender to descender), capped at twice the typical word height so leftover slope cannot merge columns.
    const hs = ws.map(height).sort((a, b) => a - b);
    const lineHeight = Math.min(l.y1 - l.y0, 2 * hs[Math.floor(hs.length / 2)]);
    return { ...l, words: ws, text: ws.map((w) => w.text).join(" "), cells: cellsOf(ws, lineHeight) };
  });
}

const vOverlap = (a: Word, b: Word) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);

/**
 * On a rotated photo of a tight table the line's growing span can swallow the next row, so each column holds two
 * values stacked one above the other. When a line has a word sitting below another word in the same column, it is
 * re-split left to right: each word follows the track whose last word it overlaps vertically by half a height, so
 * neighbours on one row stay together despite the slope while the stacked row starts its own track.
 */
function splitStacked(line: { page: number; y0: number; y1: number; words: Word[] }) {
  const ws = line.words;
  const half = (a: Word, b: Word) => 0.5 * Math.min(height(a), height(b));
  const stacked = ws.some((a) => ws.some((b) => a !== b && Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && vOverlap(a, b) < half(a, b)));
  if (!stacked) return [line];
  const tracks: Word[][] = [];
  for (const w of [...ws].sort((a, b) => a.x0 - b.x0)) {
    let best: Word[] | undefined;
    for (const t of tracks) {
      const o = vOverlap(t[t.length - 1], w);
      if (o >= half(t[t.length - 1], w) && (!best || o > vOverlap(best[best.length - 1], w))) best = t;
    }
    if (best) best.push(w);
    else tracks.push([w]);
  }
  const mid = (t: Word[]) => t.reduce((s, w) => s + w.y0 + w.y1, 0) / t.length;
  return tracks
    .sort((a, b) => mid(a) - mid(b))
    .map((t) => ({ page: line.page, y0: Math.min(...t.map((w) => w.y0)), y1: Math.max(...t.map((w) => w.y1)), words: t }));
}

/**
 * Builds word boxes from plain text laid out in a fixed-width font (one character = 10 units wide, one line = 20 high).
 * Used for test fixtures and for text without positions, so the same table logic applies.
 */
export function wordsFromText(text: string, conf = 100): Word[] {
  const words: Word[] = [];
  text.split(/\r?\n/).forEach((row, i) => {
    for (const m of row.matchAll(/\S+/g)) {
      const col = m.index ?? 0;
      words.push({ text: m[0], x0: col * 10, x1: (col + m[0].length) * 10, y0: i * 20, y1: i * 20 + 14, conf, page: 1 });
    }
  });
  return words;
}

/**
 * Straightens a photographed page: estimates the skew from neighbouring words on the same OCR line (median angle)
 * and rotates every box back, so rows line up horizontally and columns vertically. Words without OCR line ids
 * (PDF text layers) are returned unchanged.
 */
export function deskewWords(words: Word[]): { words: Word[]; angle: number } {
  const byLine = new Map<string, Word[]>();
  for (const w of words) if (w.line) byLine.set(`${w.page}:${w.line}`, [...(byLine.get(`${w.page}:${w.line}`) ?? []), w]);
  const angles: number[] = [];
  for (const ws of byLine.values()) {
    ws.sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < ws.length; i++) {
      const dx = (ws[i].x0 + ws[i].x1) / 2 - (ws[i - 1].x0 + ws[i - 1].x1) / 2;
      const dy = (ws[i].y0 + ws[i].y1) / 2 - (ws[i - 1].y0 + ws[i - 1].y1) / 2;
      if (dx > 0) angles.push(Math.atan2(dy, dx));
    }
  }
  if (angles.length < 5) return { words, angle: 0 };
  angles.sort((a, b) => a - b);
  const angle = angles[Math.floor(angles.length / 2)];
  // Under ~0.2 degrees is noise; beyond 15 the page is turned, not skewed.
  if (Math.abs(angle) < 0.0035 || Math.abs(angle) > 0.26) return { words, angle: 0 };
  const [cos, sin] = [Math.cos(-angle), Math.sin(-angle)];
  return {
    angle,
    words: words.map((w) => {
      const [cx, cy] = [(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2];
      const [nx, ny] = [cx * cos - cy * sin, cx * sin + cy * cos];
      const [hw, hh] = [(w.x1 - w.x0) / 2, (w.y1 - w.y0) / 2];
      return { ...w, x0: nx - hw, x1: nx + hw, y0: ny - hh, y1: ny + hh };
    }),
  };
}

/** Plain text of the lines, one per row (stored as the bill's raw text). */
export const linesToText = (lines: Line[]) => lines.map((l) => l.cells.map((c) => c.text).join("   ")).join("\n");
