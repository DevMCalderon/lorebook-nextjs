-- AlterTable
ALTER TABLE "fragments" ADD COLUMN     "content" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "title" TEXT NOT NULL DEFAULT '';
