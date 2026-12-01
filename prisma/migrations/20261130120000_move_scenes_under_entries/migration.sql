-- Las scenes ahora pertenecen obligatoriamente a una entry.
-- Las scenes antiguas que nunca se asociaron a una entry se descartan junto
-- con sus fragments (la FK de fragments usa ON DELETE CASCADE).
DELETE FROM "scenes" WHERE "entryId" IS NULL;

ALTER TABLE "scenes" ALTER COLUMN "entryId" SET NOT NULL;

-- La pertenencia ya no se guarda en la scene: se hereda de su entry.
ALTER TABLE "scenes" DROP CONSTRAINT "scenes_userId_fkey";
DROP INDEX "scenes_userId_idx";
ALTER TABLE "scenes" DROP COLUMN "userId";
