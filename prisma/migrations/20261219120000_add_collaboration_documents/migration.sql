-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "ydoc" BYTEA,
ADD COLUMN     "docVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "docGeneration" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "fragments" ADD COLUMN     "ydoc" BYTEA,
ADD COLUMN     "docVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "docGeneration" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "EntryVersion" ADD COLUMN     "ydoc" BYTEA;

-- CreateTable
CREATE TABLE "entry_presence" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "awareness" BYTEA,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entry_presence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scene_presence" (
    "id" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "awarenessByFragment" JSONB NOT NULL DEFAULT '{}',
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scene_presence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "entry_presence_entryId_sessionId_key" ON "entry_presence"("entryId", "sessionId");

-- CreateIndex
CREATE INDEX "entry_presence_entryId_lastSeenAt_idx" ON "entry_presence"("entryId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "entry_presence_lastSeenAt_idx" ON "entry_presence"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "scene_presence_sceneId_sessionId_key" ON "scene_presence"("sceneId", "sessionId");

-- CreateIndex
CREATE INDEX "scene_presence_sceneId_lastSeenAt_idx" ON "scene_presence"("sceneId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "scene_presence_lastSeenAt_idx" ON "scene_presence"("lastSeenAt");

-- AddForeignKey
ALTER TABLE "entry_presence" ADD CONSTRAINT "entry_presence_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scene_presence" ADD CONSTRAINT "scene_presence_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "scenes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
