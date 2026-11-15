import { unlink } from "node:fs/promises";
import path from "node:path";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { uploadDir } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { stripHtml } from "./service.js";

const app = createApp();
const username = "cms-test-admin@boonbaby.test";
const password = "correct-horse-battery-staple";
let agent: ReturnType<typeof request.agent>;
let imageUrl: string;

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000970485973000003e8000003e801b57b526b0000000d494441540899636060606000000005000187a14ed40000000049454e44ae426082",
  "hex",
);

async function cleanup() {
  await prisma.cmsBanner.deleteMany({ where: { heading: { startsWith: "cms-" } } });
  await prisma.cmsSection.deleteMany({ where: { title: { startsWith: "cms-" } } });
  await prisma.cmsPage.deleteMany({ where: { slug: { startsWith: "cms-" } } });
  await prisma.cmsPost.deleteMany({ where: { slug: { startsWith: "cms-" } } });
  await prisma.user.deleteMany({ where: { username } });
}

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({ data: { username, name: "CMS Admin", role: "OWNER", passwordHash: await argon2.hash(password) } });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  const res = await agent.post("/api/admin/cms/images").attach("image", PNG, { filename: "a.png", contentType: "image/png" });
  expect(res.status).toBe(201);
  imageUrl = res.body.url;
});
afterAll(async () => {
  await cleanup();
  if (imageUrl) await unlink(path.join(uploadDir(), path.basename(imageUrl)));
  await prisma.$disconnect();
});

describe("cms admin", () => {
  it("returns 401 without a staff cookie", async () => {
    for (const path of ["banners", "sections", "pages", "posts"]) {
      expect((await request(app).get(`/api/admin/cms/${path}`)).status).toBe(401);
    }
    expect((await request(app).post("/api/admin/cms/pages").send({ title: "x" })).status).toBe(401);
  });

  it("checks the real image signature, not the declared type", async () => {
    expect(imageUrl).toMatch(/^\/uploads\/[a-f0-9-]+\.webp$/);
    const fake = await agent
      .post("/api/admin/cms/images")
      .attach("image", Buffer.from("<script>alert(1)</script>"), { filename: "x.png", contentType: "image/png" });
    expect(fake.status).toBe(400);
  });

  it("rejects image URLs that were not uploaded", async () => {
    const res = await agent.post("/api/admin/cms/banners").send({ heading: "cms-bad", imageUrl: "https://evil.test/x.png" });
    expect(res.status).toBe(400);
    const js = await agent
      .post("/api/admin/cms/banners")
      .send({ heading: "cms-bad", imageUrl, buttonLabel: "Go", buttonLink: "javascript:alert(1)" });
    expect(js.status).toBe(400);
  });

  it("creates, updates, reorders and deletes banners", async () => {
    const a = await agent.post("/api/admin/cms/banners").send({ heading: "cms-A", imageUrl, buttonLabel: "Shop", buttonLink: "/collections/sale" });
    const b = await agent.post("/api/admin/cms/banners").send({ heading: "cms-B", imageUrl, mobileImageUrl: imageUrl });
    expect(a.status).toBe(201);
    expect(b.body.banner.sortOrder).toBeGreaterThan(a.body.banner.sortOrder);

    const upd = await agent.put(`/api/admin/cms/banners/${a.body.banner.id}`).send({ heading: "cms-A2", imageUrl, subtext: "Soft" });
    expect(upd.body.banner).toMatchObject({ heading: "cms-A2", subtext: "Soft", buttonLink: "" });

    const ids = (await agent.get("/api/admin/cms/banners")).body.banners.map((x: { id: number }) => x.id).reverse();
    const re = await agent.patch("/api/admin/cms/banners/order").send({ ids });
    expect(re.body.banners.map((x: { id: number }) => x.id)).toEqual(ids);
    expect((await agent.patch("/api/admin/cms/banners/order").send({ ids: ids.slice(1) })).status).toBe(400);

    expect((await agent.delete(`/api/admin/cms/banners/${b.body.banner.id}`)).status).toBe(204);
    expect((await agent.get(`/api/admin/cms/banners/${b.body.banner.id}`)).status).toBe(404);
  });

  it("shows banners only inside their date window", async () => {
    await agent.post("/api/admin/cms/banners").send({ heading: "cms-live", imageUrl, startsAt: hoursFromNow(-1), endsAt: hoursFromNow(1) });
    await agent.post("/api/admin/cms/banners").send({ heading: "cms-future", imageUrl, startsAt: hoursFromNow(2) });
    await agent.post("/api/admin/cms/banners").send({ heading: "cms-ended", imageUrl, endsAt: hoursFromNow(-1) });
    await agent.post("/api/admin/cms/banners").send({ heading: "cms-off", imageUrl, isActive: false });
    const bad = await agent.post("/api/admin/cms/banners").send({ heading: "cms-x", imageUrl, startsAt: hoursFromNow(2), endsAt: hoursFromNow(1) });
    expect(bad.status).toBe(400);

    const res = await request(app).get("/api/cms/home");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("public");
    const headings = res.body.banners.map((x: { heading: string }) => x.heading);
    expect(headings).toContain("cms-live");
    expect(headings).not.toContain("cms-future");
    expect(headings).not.toContain("cms-ended");
    expect(headings).not.toContain("cms-off");
  });

  it("validates and resolves homepage sections", async () => {
    const collection = await prisma.collection.findFirstOrThrow({ select: { id: true, slug: true } });
    const category = await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true, slug: true } });
    expect((await agent.post("/api/admin/cms/sections").send({ type: "CATEGORY_TILES", title: "cms-empty", config: { categoryIds: [] } })).status).toBe(400);

    const col = await agent.post("/api/admin/cms/sections").send({ type: "COLLECTION_PRODUCTS", title: "cms-col", config: { collectionId: collection.id, limit: 8 } });
    expect(col.status).toBe(201);
    await agent.post("/api/admin/cms/sections").send({ type: "CATEGORY_TILES", title: "cms-cat", config: { categoryIds: [category.id] } });
    await agent.post("/api/admin/cms/sections").send({ type: "RICH_TEXT", title: "cms-rich", config: { body: "Hi <script>alert(1)</script>**there**" } });
    await agent.post("/api/admin/cms/sections").send({ type: "COLLECTION_PRODUCTS", title: "cms-gone", config: { collectionId: 999_999_999 } });

    const { sections } = (await request(app).get("/api/cms/home")).body;
    const byTitle = Object.fromEntries(sections.map((s: { title: string }) => [s.title, s]));
    expect(byTitle["cms-col"]).toMatchObject({ collection: { slug: collection.slug }, limit: 8 });
    expect(byTitle["cms-cat"].categories[0].slug).toBe(category.slug);
    expect(byTitle["cms-rich"].body).not.toContain("<script");
    expect(byTitle["cms-gone"]).toBeUndefined();
  });

  it("does CRUD on pages with unique slugs and hides drafts from the public API", async () => {
    const page = await agent.post("/api/admin/cms/pages").send({ title: "cms-Size Guide", body: "Hello" });
    expect(page.status).toBe(201);
    expect(page.body.page).toMatchObject({ slug: "cms-size-guide", isPublished: false });
    expect((await request(app).get("/api/cms/pages/cms-size-guide")).status).toBe(404);

    const dup = await agent.post("/api/admin/cms/pages").send({ title: "Other", slug: "cms-size-guide" });
    expect(dup.status).toBe(409);
    expect((await agent.post("/api/admin/cms/pages").send({ title: "Bad", slug: "Bad Slug!" })).status).toBe(400);

    const id = page.body.page.id;
    const upd = await agent.put(`/api/admin/cms/pages/${id}`).send({ title: "cms-Size Guide", slug: "cms-size-guide", body: "Sizes", isPublished: true });
    expect(upd.status).toBe(200);
    const pub = await request(app).get("/api/cms/pages/cms-size-guide");
    expect(pub.body.page).toMatchObject({ title: "cms-Size Guide", body: "Sizes" });
    expect((await request(app).get("/api/cms/pages")).body.pages.map((p: { slug: string }) => p.slug)).toContain("cms-size-guide");

    expect((await agent.delete(`/api/admin/cms/pages/${id}`)).status).toBe(204);
    expect((await request(app).get("/api/cms/pages/cms-size-guide")).status).toBe(404);
  });

  it("publishes posts, hides drafts and scheduled posts, and strips HTML", async () => {
    const live = await agent.post("/api/admin/cms/posts").send({
      title: "cms-First Bath Tips",
      body: '# Tips\n<script>alert(1)</script><img src=x onerror="alert(1)">Warm water.',
      tags: ["Care", "care"],
      coverImageUrl: imageUrl,
      isPublished: true,
    });
    expect(live.status).toBe(201);
    expect(live.body.post.publishedAt).not.toBeNull();
    expect(live.body.post.tags).toEqual(["care"]);
    await agent.post("/api/admin/cms/posts").send({ title: "cms-Draft", isPublished: false });
    await agent.post("/api/admin/cms/posts").send({ title: "cms-Later", isPublished: true, publishedAt: hoursFromNow(5) });
    expect((await agent.post("/api/admin/cms/posts").send({ title: "x", slug: "cms-first-bath-tips" })).status).toBe(409);

    const list = await request(app).get("/api/cms/posts?pageSize=50");
    const slugs = list.body.items.map((p: { slug: string }) => p.slug);
    expect(slugs).toContain("cms-first-bath-tips");
    expect(slugs).not.toContain("cms-draft");
    expect(slugs).not.toContain("cms-later");
    expect((await request(app).get("/api/cms/posts/cms-draft")).status).toBe(404);

    const post = (await request(app).get("/api/cms/posts/cms-first-bath-tips")).body.post;
    expect(post.body).not.toMatch(/<script|<img|onerror/i);
    expect(post.body).toContain("Warm water.");

    const admin = await agent.get("/api/admin/cms/posts?q=cms-");
    expect(admin.body.total).toBeGreaterThanOrEqual(3);
  });
});

describe("stripHtml", () => {
  it("removes nested and commented tags but keeps plain text", () => {
    expect(stripHtml("a<scr<script>ipt>alert(1)</script>b")).not.toContain("<script");
    expect(stripHtml("<!-- x --><b>bold</b>")).toBe("bold");
    expect(stripHtml("For babies <3 months & 2 > 1")).toBe("For babies <3 months & 2 > 1");
  });
});
