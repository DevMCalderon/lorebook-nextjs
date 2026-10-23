-- Rename existing tables
ALTER TABLE "Entity" RENAME TO "Entry";
ALTER TABLE "EntityVersion" RENAME TO "EntryVersion";

-- Rename the foreign key column
ALTER TABLE "EntryVersion"
RENAME COLUMN "entityId" TO "entryId";

-- Rename indexes
ALTER INDEX "Entity_type_idx" RENAME TO "Entry_type_idx";
ALTER INDEX "Entity_parentId_idx" RENAME TO "Entry_parentId_idx";
ALTER INDEX "EntityVersion_entityId_idx" RENAME TO "EntryVersion_entryId_idx";

-- Rename primary key constraints
ALTER TABLE "Entry"
RENAME CONSTRAINT "Entity_pkey" TO "Entry_pkey";

ALTER TABLE "EntryVersion"
RENAME CONSTRAINT "EntityVersion_pkey" TO "EntryVersion_pkey";

-- Rename foreign key constraints
ALTER TABLE "Entry"
RENAME CONSTRAINT "Entity_parentId_fkey" TO "Entry_parentId_fkey";

ALTER TABLE "EntryVersion"
RENAME CONSTRAINT "EntityVersion_entityId_fkey"
TO "EntryVersion_entryId_fkey";