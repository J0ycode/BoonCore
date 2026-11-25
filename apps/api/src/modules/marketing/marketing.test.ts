import argon2 from "argon2";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { removeImageFiles } from "../../lib/images.js";
import { prisma } from "../../lib/prisma.js";

// Integration tests against the dev database. Every row here is tagged so cleanup only removes this file's data.
const app = createApp();
const password = "correct-horse-battery-staple";
const owner = "marketing-test-owner@boonbaby.test";
const store = "marketing-test-store@boonbaby.test";
const staff = "marketing-test-staff@boonbaby.test";
const TAG = "MKTEST";
let agent: ReturnType<typeof request.agent>;
let storeAgent: ReturnType<typeof request.agent>;
let staffAgent: ReturnType<typeof request.agent>;

const campaign = { name: `${TAG} launch`, startDate: "2026-11-26", endDate: "2026-12-10", goal: "Orders", status: "ACTIVE" } as const;

async function cleanup() {
  const assets = await prisma.marketingAsset.findMany({ where: { fileName: { startsWith: TAG } } });
  for (const a of assets) await removeImageFiles(a.url);
  await prisma.marketingAsset.deleteMany({ where: { fileName: { startsWith: TAG } } });
  await prisma.marketingItem.deleteMany({ where: { title: { startsWith: TAG } } });
  await prisma.marketingCampaign.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: [owner, store, staff] } } } });
  await prisma.user.deleteMany({ where: { username: { in: [owner, store, staff] } } });
}

async function login(username: string) {
  const a = request.agent(app);
  await a.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return a;
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: owner, name: "Marketing Owner", role: "OWNER", passwordHash } });
  await prisma.user.create({ data: { username: store, name: "Marketing Store", role: "STORE_STAFF", passwordHash } });
  await prisma.user.create({ data: { username: staff, name: "Marketing Staff", role: "STAFF", passwordHash } });
  agent = await login(owner);
  storeAgent = await login(store);
  staffAgent = await login(staff);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("admin marketing access", () => {
  it("needs a staff login and the owner or developer role", async () => {
    await request(app).get("/api/admin/marketing/campaigns").expect(401);
    for (const a of [storeAgent, staffAgent]) {
      await a.get("/api/admin/marketing/campaigns").expect(403);
      await a.get("/api/admin/marketing/items").expect(403);
      await a.post("/api/admin/marketing/campaigns").send(campaign).expect(403);
      await a.post("/api/admin/marketing/items").send({ type: "IDEA", title: `${TAG} no` }).expect(403);
    }
    expect(await prisma.marketingCampaign.count({ where: { name: { startsWith: TAG } } })).toBe(0);
  });
});

describe("admin marketing campaigns and items", () => {
  it("creates, reads, updates and deletes a campaign and its items, with an audit trail", async () => {
    await agent.post("/api/admin/marketing/campaigns").send({ ...campaign, endDate: "2026-11-01" }).expect(400);
    const created = await agent.post("/api/admin/marketing/campaigns").send(campaign).expect(201);
    const c = created.body.campaign;
    expect(c).toMatchObject({ startDate: "2026-11-26", endDate: "2026-12-10", status: "ACTIVE" });

    const post = await agent
      .post("/api/admin/marketing/items")
      .send({ campaignId: c.id, type: "POST", title: `${TAG} teaser`, channels: ["INSTAGRAM", "FACEBOOK", "INSTAGRAM"], scheduledFor: "2026-11-26", body: "Soft", hashtags: "#BoonBaby" })
      .expect(201);
    expect(post.body.item).toMatchObject({ channels: ["INSTAGRAM", "FACEBOOK"], scheduledFor: "2026-11-26", status: "DRAFT", campaignName: campaign.name });
    await agent.post("/api/admin/marketing/items").send({ campaignId: c.id, type: "WHATSAPP", title: `${TAG} code`, channels: ["WHATSAPP"], scheduledFor: "2026-12-09", status: "READY" }).expect(201);
    await agent.post("/api/admin/marketing/items").send({ type: "IDEA", title: `${TAG} loose idea` }).expect(201);
    await agent.post("/api/admin/marketing/items").send({ campaignId: 999_999_999, type: "IDEA", title: `${TAG} bad` }).expect(400);
    await agent.post("/api/admin/marketing/items").send({ type: "NOPE", title: `${TAG} bad` }).expect(400);

    const detail = await agent.get(`/api/admin/marketing/campaigns/${c.id}`).expect(200);
    expect(detail.body.items.map((i: { title: string }) => i.title)).toEqual([`${TAG} teaser`, `${TAG} code`]);

    const list = await agent.get("/api/admin/marketing/campaigns").expect(200);
    expect(list.body.campaigns.find((x: { id: number }) => x.id === c.id).itemCounts).toEqual({ DRAFT: 1, READY: 1, POSTED: 0 });

    const id = post.body.item.id;
    const updated = await agent
      .put(`/api/admin/marketing/items/${id}`)
      .send({ campaignId: c.id, type: "POST", title: `${TAG} teaser`, channels: ["INSTAGRAM"], scheduledFor: "2026-11-27", body: "Softer", status: "READY" })
      .expect(200);
    expect(updated.body.item).toMatchObject({ channels: ["INSTAGRAM"], scheduledFor: "2026-11-27", body: "Softer", status: "READY", postedAt: null });

    const posted = await agent.post(`/api/admin/marketing/items/${id}/posted`).expect(200);
    expect(posted.body.item.status).toBe("POSTED");
    expect(posted.body.item.postedAt).not.toBeNull();

    const actions = (await prisma.auditLog.findMany({ where: { actor: { username: owner } }, select: { action: true, fields: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["marketing.campaign_created", "marketing.item_created", "marketing.item_updated", "marketing.item_posted"]));

    await agent.put(`/api/admin/marketing/campaigns/${c.id}`).send({ ...campaign, status: "DONE" }).expect(200);
    await agent.delete(`/api/admin/marketing/campaigns/${c.id}`).expect(204);
    await agent.get(`/api/admin/marketing/campaigns/${c.id}`).expect(404);
    // Items outlive their campaign.
    const kept = await agent.get(`/api/admin/marketing/items/${id}`).expect(200);
    expect(kept.body.item.campaignId).toBeNull();
    await agent.delete(`/api/admin/marketing/items/${id}`).expect(204);
    await agent.get(`/api/admin/marketing/items/${id}`).expect(404);
  });

  it("filters items by campaign, type, channel, status and date range", async () => {
    const c = (await agent.post("/api/admin/marketing/campaigns").send({ ...campaign, name: `${TAG} filters` }).expect(201)).body.campaign;
    const add = (b: object) => agent.post("/api/admin/marketing/items").send({ campaignId: c.id, ...b }).expect(201);
    await add({ type: "POST", title: `${TAG} f-ig`, channels: ["INSTAGRAM"], scheduledFor: "2026-11-26" });
    await add({ type: "GOOGLE_POST", title: `${TAG} f-google`, channels: ["GOOGLE"], scheduledFor: "2026-12-10", status: "READY" });
    await add({ type: "PLAN", title: `${TAG} f-plan`, channels: ["ALL"] });

    const titles = async (q: string) =>
      ((await agent.get(`/api/admin/marketing/items?campaignId=${c.id}&${q}`).expect(200)).body.items as { title: string }[]).map((i) => i.title);
    expect(await titles("")).toEqual([`${TAG} f-ig`, `${TAG} f-google`, `${TAG} f-plan`]);
    expect(await titles("type=GOOGLE_POST")).toEqual([`${TAG} f-google`]);
    expect(await titles("channel=INSTAGRAM")).toEqual([`${TAG} f-ig`]);
    expect(await titles("status=READY")).toEqual([`${TAG} f-google`]);
    expect(await titles("from=2026-12-01&to=2026-12-31")).toEqual([`${TAG} f-google`]);
    expect(await titles("from=2026-11-26&to=2026-11-26")).toEqual([`${TAG} f-ig`]);
    await agent.get("/api/admin/marketing/items?from=2026-12-02&to=2026-12-01").expect(400);
    await agent.get("/api/admin/marketing/items?channel=TIKTOK").expect(400);

    const loose = (await agent.get("/api/admin/marketing/items?campaignId=none").expect(200)).body.items as { campaignId: number | null }[];
    expect(loose.every((i) => i.campaignId === null)).toBe(true);
  });
});

describe("admin marketing assets", () => {
  it("uploads an image, attaches it, downloads the original and detaches it on delete", async () => {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#f5d0c5" } }).png().toBuffer();
    await storeAgent.post("/api/admin/marketing/assets").attach("image", png, `${TAG}-x.png`).expect(403);
    const up = await agent.post("/api/admin/marketing/assets").attach("image", png, `${TAG} baby photo.png`).expect(201);
    const asset = up.body.asset;
    expect(asset).toMatchObject({ width: 40, height: 30, fileName: `${TAG}-baby-photo.jpg` });

    const item = (await agent.post("/api/admin/marketing/items").send({ type: "POST", title: `${TAG} with image`, assetIds: [asset.id] }).expect(201)).body.item;
    expect(item.assets.map((a: { id: number }) => a.id)).toEqual([asset.id]);
    await agent.post("/api/admin/marketing/items").send({ type: "POST", title: `${TAG} bad image`, assetIds: [999_999_999] }).expect(400);

    const file = await agent.get(`/api/admin/marketing/assets/${asset.id}/download`).buffer(true).expect(200);
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="?MKTEST-baby-photo\.jpg"?$/);
    expect(file.body.length).toBeGreaterThan(0);
    await storeAgent.get(`/api/admin/marketing/assets/${asset.id}/download`).expect(403);

    await agent.delete(`/api/admin/marketing/assets/${asset.id}`).expect(204);
    expect((await agent.get(`/api/admin/marketing/items/${item.id}`).expect(200)).body.item.assets).toEqual([]);
    await agent.get(`/api/admin/marketing/assets/${asset.id}/download`).expect(404);
  });
});
