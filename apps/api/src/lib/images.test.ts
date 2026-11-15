import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeImageFiles, renditionWidths, reprocessStoredImage, srcsetOf, storeImage, uploadInfo } from "./images.js";

let dir: string;
const previous = process.env.UPLOAD_DIR;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "boon-images-"));
  process.env.UPLOAD_DIR = dir;
});
afterAll(async () => {
  process.env.UPLOAD_DIR = previous;
  await rm(dir, { recursive: true, force: true });
});

const uuid = (key: string) => key.replace(/\.[a-z]+$/, "");
const filesOf = async (key: string) => (await readdir(dir)).filter((f) => f.startsWith(uuid(key))).sort();

/** PNG chunk with a correct CRC, so decoders reach the size check instead of failing on corruption. */
function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

describe("image pipeline", () => {
  it("rotates from EXIF, strips metadata, caps the master and writes WebP renditions", async () => {
    const input = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: "#d9a7a0" } })
      .jpeg({ quality: 95 })
      .withExif({ IFD0: { Make: "PhoneCo", Copyright: "secret" }, IFD3: { GPSLatitudeRef: "N" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const out = await storeImage(input);

    expect(out.url).toMatch(/^\/uploads\/[a-f0-9-]{36}\.jpg$/);
    expect(out).toMatchObject({ width: 1500, height: 2000 });
    expect(out.variants.map((v) => v.w)).toEqual([320, 640, 960, 1280]);

    const master = await readFile(path.join(dir, out.storageKey));
    const meta = await sharp(master).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(master.includes(Buffer.from("PhoneCo"))).toBe(false);

    for (const v of out.variants) {
      const buf = await readFile(path.join(dir, path.basename(v.url)));
      expect(buf.toString("latin1", 0, 4)).toBe("RIFF");
      expect(buf.toString("latin1", 8, 12)).toBe("WEBP");
      expect((await sharp(buf).metadata()).width).toBe(v.w);
    }
    expect(await uploadInfo(out.url)).toEqual({ width: 1500, height: 2000, variants: out.variants });
    expect(srcsetOf(out.variants)).toBe(out.variants.map((v) => `${v.url} ${v.w}w`).join(", "));
  });

  it("never upscales", async () => {
    const input = await sharp({ create: { width: 500, height: 400, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const out = await storeImage(input);
    expect(out.url).toMatch(/\.jpg$/);
    expect(out).toMatchObject({ width: 500, height: 400 });
    expect(out.variants.map((v) => v.w)).toEqual([320]);
    expect(renditionWidths(200)).toEqual([]);
    expect(srcsetOf([])).toBeNull();
  });

  it("deletes the master, every rendition and the sidecar", async () => {
    const input = await sharp({ create: { width: 1700, height: 900, channels: 3, background: "#123456" } }).webp().toBuffer();
    const out = await storeImage(input);
    expect(await filesOf(out.storageKey)).toHaveLength(1 + 5 + 1);
    await removeImageFiles(out.storageKey);
    expect(await filesOf(out.storageKey)).toEqual([]);
  });

  it("rejects decompression bombs and non-images without writing files", async () => {
    const before = (await readdir(dir)).length;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(20000, 0);
    ihdr.writeUInt32BE(20000, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    const bomb = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(Buffer.alloc(60001))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    await expect(storeImage(bomb)).rejects.toMatchObject({ status: 400 });
    await expect(storeImage(Buffer.from("GIF89a"))).rejects.toMatchObject({ status: 400 });
    expect((await readdir(dir)).length).toBe(before);
  });

  it("backfills an existing upload in place, keeping its file name", async () => {
    const name = "0b0b0b0b-0000-4000-8000-000000000000.jpg";
    const original = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#abcdef" } }).jpeg({ quality: 100 }).toBuffer();
    await sharp(original).toFile(path.join(dir, name));
    const out = await reprocessStoredImage(name);
    expect(out.storageKey).toBe(name);
    expect(out).toMatchObject({ width: 2000, height: 667 });
    expect(out.variants.map((v) => v.w)).toEqual([320, 640, 960, 1280, 1600]);
    expect((await readdir(dir)).some((f) => f.endsWith(".tmp"))).toBe(false);
  });
});
