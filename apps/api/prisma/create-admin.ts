import { PrismaPg } from "@prisma/adapter-pg";
import argon2 from "argon2";
import { config } from "dotenv";
import { parseArgs } from "node:util";
import { PrismaClient } from "../src/generated/prisma/client.js";

config({ path: "../../.env", quiet: true });

// Usage: npm run admin:create -w @boon/api -- --username owner --name "Asha" [--email a@b.in]
//   [--role DEVELOPER|OWNER|STORE_STAFF|STAFF] (default OWNER)
// Password comes from ADMIN_PASSWORD so it never lands in shell history. Re-running resets that user's password.
const { values } = parseArgs({
  options: {
    username: { type: "string" },
    name: { type: "string" },
    email: { type: "string" },
    role: { type: "string", default: "OWNER" },
  },
});
const username = (values.username ?? process.env.ADMIN_USERNAME ?? "").trim().toLowerCase();
const name = (values.name ?? process.env.ADMIN_NAME ?? "").trim();
const email = values.email?.trim().toLowerCase() || null;
const password = process.env.ADMIN_PASSWORD ?? "";
const ROLES = ["DEVELOPER", "OWNER", "STORE_STAFF", "STAFF"] as const;
const role = ROLES.find((r) => r === values.role?.trim().toUpperCase());

if (!/^[a-z0-9._@-]{3,64}$/.test(username) || !name || password.length < 6 || !role) {
  console.error(
    "Need --username (3-64 letters, digits or . _ - @), --name, ADMIN_PASSWORD (min 6 characters) and --role DEVELOPER|OWNER|STORE_STAFF|STAFF.",
  );
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const passwordHash = await argon2.hash(password);
const user = await prisma.user.upsert({
  where: { username },
  create: { username, email, name, passwordHash, role },
  // Bumping tokenVersion signs out every existing session of this user after a password reset.
  update: { name, passwordHash, role, tokenVersion: { increment: 1 }, ...(email ? { email } : {}) },
});
console.info(`Staff user "${user.username}" (${user.role}) is ready.`);
await prisma.$disconnect();
