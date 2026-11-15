-- WebP renditions of uploaded product images: [{ "w": 640, "url": "/uploads/<uuid>-640.webp" }, ...].
ALTER TABLE "ProductImage" ADD COLUMN "variants" JSONB;
