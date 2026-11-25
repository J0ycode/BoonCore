import { Router, type RequestHandler } from "express";
import multer from "multer";
import { keepDbContext, lostTestContext } from "../../lib/prisma.js";
import { cached } from "../../lib/publicCache.js";
import { HttpError } from "../../middleware/error.js";
import { bannerBody, idParam, orderBody, pageBody, postBody, postListQuery, sectionBody, slugParam } from "./schema.js";
import * as cms from "./service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 },
}).single("image");

/** Runs multer and turns its errors into 4xx responses with a readable message. */
export const receiveImage: RequestHandler = (req, res, next) => {
  upload(req, res, keepDbContext((err: unknown) => {
    if (lostTestContext(res.locals)) return next(new HttpError(500, "Test mode was lost during the upload. Nothing was saved."));
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "The image must be 5 MB or smaller"));
      return next(new HttpError(400, 'Upload one image in the "image" field'));
    }
    next(err);
  }));
};

const id = (params: unknown) => idParam.parse(params).id;

/** Mounted at /api/admin/cms behind requireStaff (see app.ts). */
export const adminCmsRouter = Router();

adminCmsRouter.post("/images", receiveImage, async (req, res) => {
  res.status(201).json({ url: await cms.saveImage(req.file?.buffer) });
});

adminCmsRouter.get("/banners", async (_req, res) => {
  res.json({ banners: await cms.listBanners() });
});
adminCmsRouter.patch("/banners/order", async (req, res) => {
  res.json({ banners: await cms.reorderBanners(orderBody.parse(req.body).ids) });
});
adminCmsRouter.get("/banners/:id", async (req, res) => {
  res.json({ banner: await cms.getBanner(id(req.params)) });
});
adminCmsRouter.post("/banners", async (req, res) => {
  res.status(201).json({ banner: await cms.createBanner(bannerBody.parse(req.body)) });
});
adminCmsRouter.put("/banners/:id", async (req, res) => {
  res.json({ banner: await cms.updateBanner(id(req.params), bannerBody.parse(req.body)) });
});
adminCmsRouter.delete("/banners/:id", async (req, res) => {
  await cms.deleteBanner(id(req.params));
  res.status(204).end();
});

adminCmsRouter.get("/sections", async (_req, res) => {
  res.json({ sections: await cms.listSections() });
});
adminCmsRouter.patch("/sections/order", async (req, res) => {
  res.json({ sections: await cms.reorderSections(orderBody.parse(req.body).ids) });
});
adminCmsRouter.get("/sections/:id", async (req, res) => {
  res.json({ section: await cms.getSection(id(req.params)) });
});
adminCmsRouter.post("/sections", async (req, res) => {
  res.status(201).json({ section: await cms.createSection(sectionBody.parse(req.body)) });
});
adminCmsRouter.put("/sections/:id", async (req, res) => {
  res.json({ section: await cms.updateSection(id(req.params), sectionBody.parse(req.body)) });
});
adminCmsRouter.delete("/sections/:id", async (req, res) => {
  await cms.deleteSection(id(req.params));
  res.status(204).end();
});

adminCmsRouter.get("/pages", async (_req, res) => {
  res.json({ pages: await cms.listPages() });
});
adminCmsRouter.get("/pages/:id", async (req, res) => {
  res.json({ page: await cms.getPage(id(req.params)) });
});
adminCmsRouter.post("/pages", async (req, res) => {
  res.status(201).json({ page: await cms.createPage(pageBody.parse(req.body)) });
});
adminCmsRouter.put("/pages/:id", async (req, res) => {
  res.json({ page: await cms.updatePage(id(req.params), pageBody.parse(req.body)) });
});
adminCmsRouter.delete("/pages/:id", async (req, res) => {
  await cms.deletePage(id(req.params));
  res.status(204).end();
});

adminCmsRouter.get("/posts", async (req, res) => {
  res.json(await cms.listPosts(postListQuery.parse(req.query)));
});
adminCmsRouter.get("/posts/:id", async (req, res) => {
  res.json({ post: await cms.getPost(id(req.params)) });
});
adminCmsRouter.post("/posts", async (req, res) => {
  res.status(201).json({ post: await cms.createPost(postBody.parse(req.body)) });
});
adminCmsRouter.put("/posts/:id", async (req, res) => {
  res.json({ post: await cms.updatePost(id(req.params), postBody.parse(req.body)) });
});
adminCmsRouter.delete("/posts/:id", async (req, res) => {
  await cms.deletePost(id(req.params));
  res.status(204).end();
});

/** Mounted at /api/cms. Published/active content only; short public cache so edits show within a minute. */
export const cmsRouter = Router();

cmsRouter.use((_req, res, next) => {
  res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  next();
});

cmsRouter.get("/home", async (_req, res) => {
  res.json(await cached("cms:home", () => cms.publicHome()));
});
cmsRouter.get("/pages", async (_req, res) => {
  res.json({ pages: await cached("cms:pages", () => cms.publicPages()) });
});
cmsRouter.get("/pages/:slug", async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  res.json({ page: await cached(`cms:page:${slug}`, () => cms.publicPage(slug)) });
});
cmsRouter.get("/posts", async (req, res) => {
  const query = postListQuery.parse(req.query);
  res.json(await cached(`cms:posts:${JSON.stringify(query)}`, () => cms.publicPosts(query)));
});
cmsRouter.get("/posts/:slug", async (req, res) => {
  const { slug } = slugParam.parse(req.params);
  res.json({ post: await cached(`cms:post:${slug}`, () => cms.publicPost(slug)) });
});
