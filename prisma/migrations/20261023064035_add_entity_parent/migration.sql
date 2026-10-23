-- AlterTable
ALTER TABLE "Entity" ADD COLUMN     "parentId" TEXT;

-- CreateIndex
CREATE INDEX "Entity_parentId_idx" ON "Entity"("parentId");

-- AddForeignKey
ALTER TABLE "Entity" ADD CONSTRAINT "Entity_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Entity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
