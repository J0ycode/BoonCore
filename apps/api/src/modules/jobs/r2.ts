import { isTestMode } from "../../lib/prisma.js";
import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { setting } from "../../lib/serviceSettings.js";

/** Cloudflare R2 over its S3 API, signed with AWS Signature V4 (region "auto"). Only the calls the backups need. */
export type R2Config = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string };

/** All four settings, or null: backups stay off until every one is filled in. */
export function r2Config(): R2Config | null {
  // Off-site backups are never read or written from a test login.
  if (isTestMode()) return null;
  const accountId = setting("r2.accountId")?.trim();
  const accessKeyId = setting("r2.accessKeyId")?.trim();
  const secretAccessKey = setting("r2.secretAccessKey")?.trim();
  const bucket = setting("r2.bucket")?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();
const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
/** RFC 3986 encoding, as SigV4 wants (encodeURIComponent leaves !'()* alone). */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export class R2Error extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type SignedRequest = { url: string; headers: Record<string, string> };

/** Signs one request. The payload is never hashed (UNSIGNED-PAYLOAD, which R2 accepts over https) so files can stream. */
export function signRequest(cfg: R2Config, method: string, key: string, query: Record<string, string> = {}, now = new Date()): SignedRequest {
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const path = `/${enc(cfg.bucket)}${key ? `/${key.split("/").map(enc).join("/")}` : ""}`;
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/auto/s3/aws4_request`;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k])}`)
    .join("&");
  const headers: Record<string, string> = { host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": amzDate };
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonical = [
    method,
    path,
    canonicalQuery,
    ...Object.keys(headers)
      .sort()
      .map((h) => `${h}:${headers[h]}`),
    "",
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, day);
  const kSigning = hmac(hmac(hmac(kDate, "auto"), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { url: `https://${host}${path}${canonicalQuery ? `?${canonicalQuery}` : ""}`, headers };
}

async function check(res: Response, what: string) {
  if (res.ok) return;
  // R2 error bodies hold only an error code; the code is kept, nothing that could carry a secret.
  const body = await res.text().catch(() => "");
  const code = /<Code>([^<]{1,80})<\/Code>/.exec(body)?.[1] ?? "error";
  throw new R2Error(res.status, `R2 ${what} failed (${res.status} ${code})`);
}

export type R2Object = { key: string; size: number };

/** The HTTP calls are grouped on one object so tests can replace them with vi.spyOn. */
export const r2Api = {
  /** Streams a local file to the bucket. */
  async putFile(cfg: R2Config, key: string, file: string, contentType: string): Promise<number> {
    const { size } = await stat(file);
    const { url, headers } = signRequest(cfg, "PUT", key);
    const res = await fetch(url, {
      method: "PUT",
      headers: { ...headers, "content-length": String(size), "content-type": contentType },
      body: Readable.toWeb(createReadStream(file)) as ReadableStream,
      duplex: "half",
      signal: AbortSignal.timeout(60 * 60_000),
    } as RequestInit);
    await check(res, "upload");
    return size;
  },

  /** Every object under the prefix (ListObjectsV2, following continuation tokens). */
  async list(cfg: R2Config, prefix: string): Promise<R2Object[]> {
    const out: R2Object[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix, ...(token && { "continuation-token": token }) };
      const { url, headers } = signRequest(cfg, "GET", "", query);
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      await check(res, "list");
      const xml = await res.text();
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = /<Key>([^<]*)<\/Key>/.exec(m[1])?.[1];
        const size = Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] ?? 0);
        if (key) out.push({ key: key.replace(/&amp;/g, "&"), size });
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
    } while (token);
    return out;
  },

  async remove(cfg: R2Config, key: string): Promise<void> {
    const { url, headers } = signRequest(cfg, "DELETE", key);
    const res = await fetch(url, { method: "DELETE", headers, signal: AbortSignal.timeout(60_000) });
    await check(res, "delete");
  },
};
