import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import type { StaffRole } from "../generated/prisma/enums.js";
import { HttpError } from "../middleware/error.js";
import { mainPrisma } from "./prisma.js";

/**
 * The test sandbox: a second database on the same server, made as a copy of the live one. TEST logins work in it (see
 * requireStaff), so a test sale, import or delete never reaches real data. It is rebuilt from live on "Reset test copy"
 * and automatically when its schema is behind the live one (after a deploy with new migrations).
 */

/** Roles a TEST login can act as, in the order the login screen lists them. */
export const TEST_ROLES = ["OWNER", "DEVELOPER", "STORE_STAFF", "STAFF"] as const satisfies readonly StaffRole[];
export type TestRole = (typeof TEST_ROLES)[number];

/**
 * The sandbox database URL: TEST_SANDBOX_DATABASE_URL, else the live URL with "_sandbox" added to the database name.
 * It must be on the live server (the drop and create run through the live connection) and fit Postgres's 63-byte name
 * limit (a longer name is silently cut, which could name the live database).
 */
export function sandboxUrl(): string {
  const live = new URL(process.env.DATABASE_URL ?? "");
  let url: URL;
  if (process.env.TEST_SANDBOX_DATABASE_URL) {
    url = new URL(process.env.TEST_SANDBOX_DATABASE_URL);
    if (url.hostname !== live.hostname || (url.port || "5432") !== (live.port || "5432")) {
      throw new Error("TEST_SANDBOX_DATABASE_URL must be on the same database server as DATABASE_URL");
    }
  } else {
    url = new URL(live.toString());
    url.pathname = `/${decodeURIComponent(live.pathname.slice(1))}_sandbox`;
  }
  if (Buffer.byteLength(decodeURIComponent(url.pathname.slice(1))) > 63) throw new Error("The test sandbox database name is longer than 63 bytes");
  return url.toString();
}
const dbName = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

/** Runs a command; stderr (last 500 characters) goes into the error. */
function pgEnv(url: URL): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, PGPASSWORD: decodeURIComponent(url.password) };
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}
const connArgs = (url: URL) => ["-h", url.hostname, "-p", url.port || "5432", "-U", decodeURIComponent(url.username), "-d", decodeURIComponent(url.pathname.slice(1))];

/** The copy command, on an object so tests can replace it (the test machine has no pg_dump). */
export const sandboxTools = {
  /** pg_dump of the live database piped into psql on the (empty) sandbox. Passwords go in PGPASSWORD, never argv. */
  async copyDatabase(fromUrl: string, toUrl: string) {
    const from = new URL(fromUrl);
    const to = new URL(toUrl);
    const dump = spawn("pg_dump", ["--no-owner", "--no-privileges", ...connArgs(from)], { env: pgEnv(from), stdio: ["ignore", "pipe", "pipe"] });
    const load = spawn("psql", ["-q", "-v", "ON_ERROR_STOP=1", ...connArgs(to)], { env: pgEnv(to), stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    const keep = (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-500);
    };
    dump.stderr.on("data", keep);
    load.stderr.on("data", keep);
    dump.stdout.pipe(load.stdin);
    const exit = (p: ReturnType<typeof spawn>, name: string) =>
      new Promise<void>((resolve, reject) => {
        p.on("error", reject);
        p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed (exit ${code}): ${stderr.trim() || "no output"}`))));
      });
    await Promise.all([exit(dump, "pg_dump"), exit(load, "psql")]);
  },
};

let client: PrismaClient | null = null;
const sandboxClient = () => (client ??= new PrismaClient({ adapter: new PrismaPg({ connectionString: sandboxUrl() }) }));

/** Sandbox user id per role, filled after each reset. */
let roleUsers: Map<TestRole, number> | null = null;
let ready: Promise<void> | null = null;
let resetting: Promise<void> | null = null;
let lastResetAt: Date | null = null;

const latestMigration = async (db: PrismaClient) =>
  (await db.$queryRaw<{ name: string }[]>`SELECT migration_name AS name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1`)[0]?.name ?? null;

const ROLE_LABEL: Record<TestRole, string> = { OWNER: "Owner", DEVELOPER: "Developer", STORE_STAFF: "Store staff", STAFF: "Shop staff" };
export const sandboxUsername = (role: TestRole) => `test-sandbox-${role.toLowerCase().replace("_", "-")}`;

/**
 * Removes what the sandbox must not hold or use (encrypted keys and vault, push devices, live login codes), then adds
 * one sandbox user per role, assigned to every shop, for TEST logins to act as.
 */
async function prepare(db: PrismaClient) {
  await db.$transaction([
    db.serviceSetting.deleteMany(),
    db.vaultEntry.deleteMany(),
    db.vaultMeta.deleteMany(),
    db.pushSubscription.deleteMany(),
    db.otpRequest.deleteMany(),
    db.emailOtp.deleteMany(),
  ]);
  const locations = await db.location.findMany({ select: { id: true } });
  const ids = new Map<TestRole, number>();
  for (const role of TEST_ROLES) {
    const username = sandboxUsername(role);
    // Never used to sign in (logins are checked on the live database); random so it matches no password.
    const passwordHash = `!sandbox-${randomBytes(16).toString("hex")}`;
    const user = await db.user.upsert({
      where: { username },
      create: { username, name: `Test · ${ROLE_LABEL[role]}`, role, passwordHash, canSendOtp: true },
      update: { role, active: true, canSendOtp: true },
      select: { id: true },
    });
    ids.set(role, user.id);
    if (role === "STAFF" || role === "STORE_STAFF") {
      await db.staffLocation.createMany({ data: locations.map((l) => ({ userId: user.id, locationId: l.id })), skipDuplicates: true });
    }
  }
  roleUsers = ids;
}

/** Rebuilds the sandbox from the live database. Test sessions keep working afterwards (they re-resolve their user). */
export function resetSandbox(): Promise<void> {
  if (resetting) return resetting;
  resetting = (async () => {
    roleUsers = null;
    if (client) {
      await client.$disconnect().catch(() => undefined);
      client = null;
    }
    const name = dbName(sandboxUrl());
    if (name === dbName(process.env.DATABASE_URL ?? "")) throw new Error("The test sandbox must not be the live database");
    const quoted = `"${name.replace(/"/g, '""')}"`;
    await mainPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
    await mainPrisma.$executeRawUnsafe(`CREATE DATABASE ${quoted}`);
    await sandboxTools.copyDatabase(process.env.DATABASE_URL ?? "", sandboxUrl());
    await prepare(sandboxClient());
    lastResetAt = new Date();
  })().finally(() => {
    resetting = null;
  });
  ready = resetting.catch(() => {
    ready = null;
  }) as Promise<void>;
  return resetting;
}

/** Makes sure the sandbox exists and matches the live schema; done once per API start (and after each reset). */
export function ensureSandbox(): Promise<void> {
  ready ??= (async () => {
    const name = dbName(sandboxUrl());
    const exists = await mainPrisma.$queryRaw<{ n: number }[]>`SELECT 1 AS n FROM pg_database WHERE datname = ${name}`;
    const behind = exists.length === 0 || (await latestMigration(sandboxClient()).catch(() => "unreadable")) !== (await latestMigration(mainPrisma));
    if (behind) await resetSandbox();
    else await prepare(sandboxClient());
  })().catch((err: unknown) => {
    ready = null;
    console.error("[test-sandbox] not ready:", err instanceof Error ? err.message : err);
    throw new HttpError(503, "The test copy is not available right now. Try again in a minute.");
  });
  return ready;
}

/** The sandbox client and the sandbox user a TEST login acts as for `role`. */
export async function sandboxFor(role: TestRole): Promise<{ client: PrismaClient; userId: number }> {
  await ensureSandbox();
  if (resetting) await resetting;
  const userId = roleUsers?.get(role);
  if (!userId) throw new HttpError(503, "The test copy is not available right now. Try again in a minute.");
  return { client: sandboxClient(), userId };
}

export const sandboxStatus = () => ({ lastResetAt, resetting: resetting !== null });

export const isTestRole = (v: unknown): v is TestRole => typeof v === "string" && (TEST_ROLES as readonly string[]).includes(v);
