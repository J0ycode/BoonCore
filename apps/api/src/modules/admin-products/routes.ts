import { Router, type RequestHandler } from "express";
import multer from "multer";
import { HttpError } from "../../middleware/error.js";
import { idParam, imageAltBody, imageOrderBody, imageParam, listQuery, productBody } from "./schema.js";
import {
  addImages,
  categoryTree,
  createProduct,
  deleteImage,
  getProduct,
  listCollections,
  listProducts,
  MAX_IMAGES,
  reorderImages,
  updateProduct,
} from "./service.js";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: MAX_IMAGES, fields: 5 },
}).array("images", MAX_IMAGES);

/** Runs multer and turns its errors into 4xx responses with a readable message. */
const receiveImages: RequestHandler = (req, res, next) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "Each image must be 5 MB or smaller"));
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
        return next(new HttpError(400, `Upload up to ${MAX_IMAGES} images in the "images" field`));
      }
      return next(new HttpError(400, "Invalid upload"));
    }
    next(err);
  });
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

adminProductsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ product: await getProduct(id) });
});

adminProductsRouter.post("/", async (req, res) => {
  res.status(201).json({ product: await createProduct(productBody.parse(req.body)) });
});

adminProductsRouter.put("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ product: await updateProduct(id, productBody.parse(req.body)) });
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
