-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBatchId" TEXT;

-- CreateIndex
CREATE INDEX "Entry_deletedAt_idx" ON "Entry"("deletedAt");

-- CreateIndex
CREATE INDEX "Entry_deletedBatchId_idx" ON "Entry"("deletedBatchId");
