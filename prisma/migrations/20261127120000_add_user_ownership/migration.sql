-- Añade un dueño obligatorio a las tablas raíz del contenido.
-- EntryVersion y Fragment heredan el dueño a través de Entry y Scene.

-- 1. Columnas nuevas, primero nullable para poder rellenar las filas existentes.
ALTER TABLE "Entry" ADD COLUMN "userId" TEXT;
ALTER TABLE "scenes" ADD COLUMN "userId" TEXT;

-- 2. Dueño temporal para los datos que ya existían. No tiene email para que
--    Auth.js pueda crear después el User real de Google sin conflicto.
INSERT INTO "users" ("id", "name")
VALUES ('legacy_owner', 'Legacy owner')
ON CONFLICT ("id") DO NOTHING;

-- 3. Todo el contenido existente pasa al dueño temporal, verificando que no
--    se pierda ninguna fila por el camino.
DO $$
DECLARE
    entry_count INTEGER;
    scene_count INTEGER;
    assigned_entries INTEGER;
    assigned_scenes INTEGER;
BEGIN
    SELECT COUNT(*) INTO entry_count FROM "Entry";
    SELECT COUNT(*) INTO scene_count FROM "scenes";

    UPDATE "Entry" SET "userId" = 'legacy_owner' WHERE "userId" IS NULL;
    UPDATE "scenes" SET "userId" = 'legacy_owner' WHERE "userId" IS NULL;

    SELECT COUNT(*) INTO assigned_entries
    FROM "Entry"
    WHERE "userId" = 'legacy_owner';

    SELECT COUNT(*) INTO assigned_scenes
    FROM "scenes"
    WHERE "userId" = 'legacy_owner';

    IF assigned_entries <> entry_count OR assigned_scenes <> scene_count THEN
        RAISE EXCEPTION
            'Migration aborted: expected % entries and % scenes, assigned % and %',
            entry_count, scene_count, assigned_entries, assigned_scenes;
    END IF;
END $$;

-- 4. Si alguna fila se quedó sin dueño, la migración falla aquí en vez de
--    dejar datos huérfanos.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "Entry" WHERE "userId" IS NULL) THEN
        RAISE EXCEPTION 'Migration aborted: some Entry rows have no userId';
    END IF;

    IF EXISTS (SELECT 1 FROM "scenes" WHERE "userId" IS NULL) THEN
        RAISE EXCEPTION 'Migration aborted: some scenes rows have no userId';
    END IF;
END $$;

-- 5. Ahora la columna puede ser obligatoria.
ALTER TABLE "Entry" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "scenes" ALTER COLUMN "userId" SET NOT NULL;

-- 6. Relaciones con users.
ALTER TABLE "Entry"
    ADD CONSTRAINT "Entry_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "scenes"
    ADD CONSTRAINT "scenes_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- 7. Índices para las consultas que siempre filtran por usuario.
CREATE INDEX "Entry_userId_deletedAt_idx" ON "Entry"("userId", "deletedAt");
CREATE INDEX "scenes_userId_idx" ON "scenes"("userId");
