import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import {
  BILL_PREFIX_RE,
  billPrefixProblem,
  ORDER_NO_RE,
  WEB_ORDER_NO_RE,
  normalizeOrderNo,
  padSeq,
  posBillKey,
  posBillNo,
  webOrderKey,
  webOrderNo,
} from "./orderNumbers.js";
import { prisma } from "./prisma.js";
import { nextNumber } from "./sequence.js";

const KEYS = ["onum-test:pos-bill:a", "onum-test:pos-bill:b", "onum-test:web-2026", "onum-test:web-2027"];

afterAll(async () => {
  await prisma.numberSequence.deleteMany({ where: { key: { in: KEYS } } });
});

describe("order number formats", () => {
  it("pads to five digits and grows past 99999 instead of failing", () => {
    expect(padSeq(1)).toBe("00001");
    expect(padSeq(99999)).toBe("99999");
    expect(padSeq(100000)).toBe("100000");
  });

  it("formats bills for both shop prefixes from one counter per shop", () => {
    expect(posBillNo("POSB1", 1)).toBe("POSB1-00001");
    expect(posBillNo("POSB2", 12)).toBe("POSB2-00012");
    expect(posBillKey(7)).toBe("pos-bill:7");
  });

  it("uses the IST year for website orders, so the counter restarts at the IST new year", () => {
    const lastIst2026 = new Date("2026-12-31T18:29:59.999Z"); // 23:59:59.999 IST on 31 Dec 2026
    const firstIst2027 = new Date("2026-12-31T18:30:00.000Z"); // 00:00 IST on 1 Jan 2027, still 2026 in UTC
    expect(webOrderKey(lastIst2026)).toBe("web-2026");
    expect(webOrderKey(firstIst2027)).toBe("web-2027");
    expect(webOrderNo(1, lastIst2026)).toBe("BBW26-00001");
    expect(webOrderNo(1, firstIst2027)).toBe("BBW27-00001");
    expect(webOrderNo(123456, firstIst2027)).toBe("BBW27-123456");
  });

  it("accepts new and old numbers, and rejects others", () => {
    for (const no of ["BBW26-00001", "BBW27-123456", "BB-2026-000123"]) expect(WEB_ORDER_NO_RE.test(no)).toBe(true);
    for (const no of ["POSB1-00001", "BBW26-0001", "BB-26-00001", "bbw26-00001", "BBW26-00001x"]) expect(WEB_ORDER_NO_RE.test(no)).toBe(false);
    for (const no of ["POSB1-00001", "POSB2-100000", "BBW26-00001", "POS-000123", "BB-2026-000123"]) expect(ORDER_NO_RE.test(no)).toBe(true);
    for (const no of ["12", "POSB1-12", "hello-world", "BB-INV-2026-000001"]) expect(ORDER_NO_RE.test(no)).toBe(false);
    expect(normalizeOrderNo(" posb1-00012 ")).toBe("POSB1-00012");
    expect(normalizeOrderNo("bb-2026-000123")).toBe("BB-2026-000123");
    expect(normalizeOrderNo(" p5ord-x ")).toBe("p5ord-x");
  });

  it("allows bill prefixes like POSB1 only", () => {
    for (const p of ["POSB1", "POSB2", "BB"]) expect(BILL_PREFIX_RE.test(p)).toBe(true);
    for (const p of ["P", "posb1", "POS-B1", "1POS", "POSB1234"]) expect(BILL_PREFIX_RE.test(p)).toBe(false);
  });

  it("refuses prefixes that would look like website orders, returns, invoices or older numbers", () => {
    for (const p of ["BBW26", "BBW27", "BBW", "BBW2", "POS", "POSR", "PO", "BB", "BBINV", "INV", "TMP"]) {
      expect(billPrefixProblem(p)).toMatch(/is reserved/);
    }
    expect(billPrefixProblem("POS-B1")).toMatch(/Use 2-8 letters/);
    for (const p of ["POSB1", "POSB2", "POSB3", "BBS1"]) expect(billPrefixProblem(p)).toBeNull();
  });
});

describe("number counters", () => {
  it("keeps separate counters per shop and per year", async () => {
    await prisma.numberSequence.deleteMany({ where: { key: { in: KEYS } } });
    const take = (key: string) => prisma.$transaction((tx) => nextNumber(tx, key));
    expect(posBillNo("POSB1", await take(KEYS[0]))).toBe("POSB1-00001");
    expect(posBillNo("POSB1", await take(KEYS[0]))).toBe("POSB1-00002");
    expect(posBillNo("POSB2", await take(KEYS[1]))).toBe("POSB2-00001");
    expect(await take(KEYS[2])).toBe(1);
    expect(await take(KEYS[2])).toBe(2);
    expect(await take(KEYS[3])).toBe(1);
  });
});

describe("bill prefix migration", () => {
  it("adds a unique nullable prefix and sets BOON to POSB1 and BB to POSB2", () => {
    const sql = readFileSync(new URL("../../prisma/migrations/20261123090000_bill_prefix/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain(`ALTER TABLE "Location" ADD COLUMN     "billPrefix" TEXT;`);
    expect(sql).toContain(`CREATE UNIQUE INDEX "Location_billPrefix_key" ON "Location"("billPrefix");`);
    expect(sql).toContain(`UPDATE "Location" SET "billPrefix" = 'POSB1' WHERE "code" = 'BOON';`);
    expect(sql).toContain(`UPDATE "Location" SET "billPrefix" = 'POSB2' WHERE "code" = 'BB';`);
  });
});
