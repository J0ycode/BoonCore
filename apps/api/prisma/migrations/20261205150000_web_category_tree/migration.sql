-- DropForeignKey
ALTER TABLE "Product" DROP CONSTRAINT "Product_websiteCategoryId_fkey";

-- websiteCategoryId pointed at Category since 20261205120000 (V1.19, not deployed): clear it before it points at WebCategory.
UPDATE "Product" SET "websiteCategoryId" = NULL WHERE "websiteCategoryId" IS NOT NULL;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "webCategoryId" INTEGER;

-- CreateTable
CREATE TABLE "WebCategory" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "image" TEXT,
    "parentId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebCategory_slug_key" ON "WebCategory"("slug");

-- CreateIndex
CREATE INDEX "WebCategory_parentId_idx" ON "WebCategory"("parentId");

-- The website's 4 main categories. Renamable in admin, never deleted.
INSERT INTO "WebCategory" ("name", "slug", "sortOrder", "updatedAt") VALUES
    ('Baby Clothing', 'baby-clothing', 1, CURRENT_TIMESTAMP),
    ('Baby Accessories', 'baby-accessories', 2, CURRENT_TIMESTAMP),
    ('Maternity Wear and Accessories', 'maternity-wear-and-accessories', 3, CURRENT_TIMESTAMP),
    ('Daily Essentials', 'daily-essentials', 4, CURRENT_TIMESTAMP);

-- CreateIndex
CREATE INDEX "Category_webCategoryId_idx" ON "Category"("webCategoryId");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_webCategoryId_fkey" FOREIGN KEY ("webCategoryId") REFERENCES "WebCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebCategory" ADD CONSTRAINT "WebCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "WebCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_websiteCategoryId_fkey" FOREIGN KEY ("websiteCategoryId") REFERENCES "WebCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

