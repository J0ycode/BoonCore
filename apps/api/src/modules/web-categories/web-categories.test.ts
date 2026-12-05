import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

const app = createApp();
const PREFIX = "webcat-test-";
const users = { owner: "webcat_owner", staff: "webcat_staff" };
const agents = {} as Record<keyof typeof users, ReturnType<typeof request.agent>>;
let mainId = 0;

async function cleanup() {
  await prisma.webCategory.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  const ids = (await prisma.user.findMany({ where: { username: { in: Object.values(users) } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.activityLog.deleteMany({ where: { actorType: "STAFF", actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: { in: Object.values(users) } } });
}

beforeAll(async () => {
  await cleanup();
  const password = "webcat-pass-123";
  const roles = { owner: "OWNER", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    await prisma.user.create({ data: { username: users[key], name: `Webcat ${key}`, role: roles[key], passwordHash: await argon2.hash(password) } });
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  mainId = (await prisma.webCategory.findUniqueOrThrow({ where: { slug: "daily-essentials" } })).id;
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("website categories admin", () => {
  it("has exactly the 4 seeded main categories, which cannot be deleted", async () => {
    const tree = (await agents.owner.get("/api/admin/web-categories").expect(200)).body.categories;
    expect(tree.map((c: { slug: string }) => c.slug)).toEqual(["baby-clothing", "baby-accessories", "maternity-wear-and-accessories", "daily-essentials"]);
    await agents.owner.delete(`/api/admin/web-categories/${mainId}`).expect(409);
    const shop = (await request(app).get("/api/categories").expect(200)).body;
    expect(shop.map((c: { slug: string }) => c.slug)).toEqual(tree.map((c: { slug: string }) => c.slug));
  });

  it("adds, renames, reorders and deletes subcategories, one level only", async () => {
    const a = (await agents.owner.post("/api/admin/web-categories").send({ name: `${PREFIX}Alpha`, parentId: mainId }).expect(201)).body.category;
    const b = (await agents.owner.post("/api/admin/web-categories").send({ name: `${PREFIX}Beta`, parentId: mainId }).expect(201)).body.category;
    await agents.owner.post("/api/admin/web-categories").send({ name: `${PREFIX}Alpha`, parentId: mainId }).expect(409);
    await agents.owner.post("/api/admin/web-categories").send({ name: `${PREFIX}Third`, parentId: a.id }).expect(400);
    await agents.owner.post("/api/admin/web-categories").send({ name: "x", parentId: mainId }).expect(400);

    await agents.owner.patch(`/api/admin/web-categories/${a.id}`).send({ name: `${PREFIX}Alpha Two` }).expect(200);
    expect((await prisma.webCategory.findUniqueOrThrow({ where: { id: a.id } })).slug).toBe(a.slug);

    const subs = (await prisma.webCategory.findMany({ where: { parentId: mainId }, orderBy: { sortOrder: "asc" } })).map((s) => s.id);
    const reordered = [b.id, ...subs.filter((id) => id !== b.id)];
    await agents.owner.post("/api/admin/web-categories/reorder").send({ parentId: mainId, ids: reordered }).expect(200);
    await agents.owner.post("/api/admin/web-categories/reorder").send({ parentId: mainId, ids: [b.id] }).expect(subs.length > 1 ? 400 : 200);
    const tree = (await agents.owner.get("/api/admin/web-categories").expect(200)).body.categories;
    expect(tree.find((c: { id: number }) => c.id === mainId).children[0].id).toBe(b.id);

    await agents.owner.delete(`/api/admin/web-categories/${a.id}`).expect(204);
    expect(await prisma.webCategory.findUnique({ where: { id: a.id } })).toBeNull();
  });

  it("is limited to the roles that manage products", async () => {
    await agents.staff.get("/api/admin/web-categories").expect(403);
    await agents.staff.post("/api/admin/web-categories").send({ name: `${PREFIX}Nope`, parentId: mainId }).expect(403);
    await request(app).get("/api/admin/web-categories").expect(401);
  });

  it("maps a store category and rejects unknown targets", async () => {
    const store = (await agents.owner.get("/api/admin/web-categories/mapping").expect(200)).body.storeCategories;
    expect(store.length).toBeGreaterThan(0);
    const { id, webCategoryId } = store[0];
    await agents.owner.put(`/api/admin/web-categories/mapping/${id}`).send({ webCategoryId: 999_999 }).expect(400);
    await agents.owner.put(`/api/admin/web-categories/mapping/${id}`).send({ webCategoryId }).expect(200);
  });
});
