-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "websiteCategoryId" INTEGER;

-- CreateIndex
CREATE INDEX "Product_websiteCategoryId_idx" ON "Product"("websiteCategoryId");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_websiteCategoryId_fkey" FOREIGN KEY ("websiteCategoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
