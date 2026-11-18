import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const makeClient = (connectionString: string | undefined) => new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** The live database. Use it directly only where a write must never go to the test sandbox (auth, settings cache, logs). */
export const mainPrisma = makeClient(process.env.DATABASE_URL);

/**
 * Test mode: a TEST login's requests run inside this context, and every `prisma` call in them goes to the sandbox
 * database (a copy of the live one, see lib/testSandbox.ts), so nothing they do touches real data.
 */
type DbContext = { client: PrismaClient; testRole: string };
const dbContext = new AsyncLocalStorage<DbContext>();

export const runWithClient = <T>(ctx: DbContext, fn: () => T): T => dbContext.run(ctx, fn);
/** True inside a TEST login's request. Side effects (email, push, payments, file deletes, backups) check this. */
export const isTestMode = () => dbContext.getStore() !== undefined;

/**
 * Wraps a callback that a library calls from its own event (multer/busboy call `next` from stream events) so it runs in
 * the context it was created in. Without it a test-mode upload would continue on the live database.
 */
export const keepDbContext = <A extends unknown[]>(fn: (...args: A) => void): ((...args: A) => void) => AsyncResource.bind(fn);

/**
 * Fail-closed check for code that resumes from a callback: a test-mode request (res.locals.testMode, set by requireStaff)
 * that is no longer inside its sandbox context must stop rather than touch the live database.
 */
export const lostTestContext = (locals: Record<string, unknown>) => locals.testMode === true && !isTestMode();

/** The database client for the current request: the sandbox in test mode, otherwise the live database. */
export const prisma: PrismaClient = new Proxy(mainPrisma, {
  get(target, prop) {
    const client = dbContext.getStore()?.client ?? target;
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
