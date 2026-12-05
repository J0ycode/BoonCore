import { Router, type RequestHandler } from "express";
import multer from "multer";
import { keepDbContext, lostTestContext } from "../../lib/prisma.js";
import { audit } from "../../lib/audit.js";
import { HttpError } from "../../middleware/error.js";
import { acceptBody, acceptSubmission, listPending, pipelineCounts, rejectBody, rejectSubmission } from "./pipeline.js";
import {
  idParam,
  imageAltBody,
  imageOrderBody,
  imageParam,
  listQuery,
  STORE_ONLY_FIELDS,
  websiteContentBody,
  websiteStatusBody,
} from "./schema.js";
import {
  addImages,
  categoryTree,
  deleteImage,
  getProduct,
  listCollections,
  listProducts,
  MAX_IMAGES,
  reorderImages,
  setWebsiteStatus,
  updateWebsiteContent,
} from "./service.js";

const STORE_SYSTEM_MESSAGE = "Edit sizes and prices in the store system";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES, fields: 5 },
}).array("images", MAX_IMAGES);

/** Runs multer and turns its errors into 4xx responses with a readable message. */
const receiveImages: RequestHandler = (req, res, next) => {
  upload(req, res, keepDbContext((err: unknown) => {
    if (lostTestContext(res.locals)) return next(new HttpError(500, "Test mode was lost during the upload. Nothing was saved."));
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "Each image must be 5 MB or smaller"));
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
        return next(new HttpError(400, `Upload up to ${MAX_IMAGES} images in the "images" field`));
      }
      return next(new HttpError(400, "Invalid upload"));
    }
    next(err);
  }));
};

/** Mounted at /api/admin/products behind requireStaff (see app.ts). Contract: docs/contracts/phase4-5.md. */
export const adminProductsRouter = Router();

adminProductsRouter.get("/", async (req, res) => {
  res.json(await listProducts(listQuery.parse(req.query)));
});

adminProductsRouter.get("/categories", async (_req, res) => {
  res.json({ categories: await categoryTree() });
});

adminProductsRouter.get("/collections", async (_req, res) => {
  res.json({ collections: await listCollections() });
});

adminProductsRouter.get("/pipeline/counts", async (_req, res) => {
  res.json({ counts: await pipelineCounts() });
});

adminProductsRouter.get("/from-store", async (_req, res) => {
  res.json({ submissions: await listPending() });
});

adminProductsRouter.post("/from-store/:id/accept", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { publish, websiteCategoryId } = acceptBody.parse(req.body);
  const result = await acceptSubmission(id, publish, req.staff!.id, websiteCategoryId);
  await audit(req, { action: publish ? "website.accept_publish" : "website.accept_draft", targetType: "product", targetId: result.productId });
  res.json(result);
});

adminProductsRouter.post("/from-store/:id/reject", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = rejectBody.parse(req.body);
  const result = await rejectSubmission(id, reason, req.staff!.id);
  await audit(req, { action: "website.reject", targetType: "product", targetId: result.productId, fields: ["reason"] });
  res.json(result);
});

adminProductsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ product: await getProduct(id) });
});

adminProductsRouter.post("/", () => {
  throw new HttpError(403, "Create products in the store system");
});

adminProductsRouter.put("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body: Record<string, unknown> = req.body && typeof req.body === "object" ? req.body : {};
  if (STORE_ONLY_FIELDS.some((f) => f in body)) throw new HttpError(403, STORE_SYSTEM_MESSAGE);
  const input = websiteContentBody.parse(body);
  const product = await updateWebsiteContent(id, input);
  await audit(req, { action: "website.content", targetType: "product", targetId: id, fields: Object.keys(input) });
  res.json({ product });
});

adminProductsRouter.patch("/:id/status", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { websiteStatus, websiteCategoryId } = websiteStatusBody.parse(req.body);
  const product = await setWebsiteStatus(id, websiteStatus, websiteCategoryId);
  await audit(req, { action: "website.status", targetType: "product", targetId: id, fields: ["websiteStatus"] });
  res.json({ product });
});

adminProductsRouter.post("/:id/images", receiveImages, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { alt } = imageAltBody.parse(req.body ?? {});
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  res.status(201).json({ product: await addImages(id, files, alt) });
});

adminProductsRouter.patch("/:id/images/order", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { imageIds } = imageOrderBody.parse(req.body);
  res.json({ product: await reorderImages(id, imageIds) });
});

adminProductsRouter.delete("/:id/images/:imageId", async (req, res) => {
  const { id, imageId } = imageParam.parse(req.params);
  res.json({ product: await deleteImage(id, imageId) });
});
