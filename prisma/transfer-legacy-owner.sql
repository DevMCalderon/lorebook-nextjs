-- Ejecuta este script UNA vez, después de iniciar sesión con Google.
--
-- Mueve las entries y scenes que pertenecen al usuario temporal creado por la
-- migración de propiedad al User real de Google, y solo borra el usuario
-- temporal cuando comprueba que ya no le queda ninguna fila.
--
-- Todo ocurre en una transacción: si una verificación falla, no se borra nada.

BEGIN;

DO $$
DECLARE
    target_email CONSTANT TEXT := '12wsqa@gmail.com';
    legacy_user_id CONSTANT TEXT := 'legacy_owner';
    target_user_id TEXT;
    matching_users INTEGER;
    legacy_entries INTEGER;
    legacy_scenes INTEGER;
    updated_entries INTEGER;
    updated_scenes INTEGER;
BEGIN
    -- Comparamos sin distinguir mayúsculas: Google puede devolver el email con
    -- otra capitalización y no queremos fallar por eso.
    SELECT COUNT(*)
    INTO matching_users
    FROM "users"
    WHERE lower("email") = lower(target_email);

    IF matching_users <> 1 THEN
        RAISE EXCEPTION
            'Se esperaba exactamente un usuario con email %, pero hay %. Inicia sesión con Google antes de ejecutar este script.',
            target_email, matching_users;
    END IF;

    SELECT "id" INTO target_user_id
    FROM "users"
    WHERE lower("email") = lower(target_email);

    IF target_user_id = legacy_user_id THEN
        RAISE EXCEPTION 'El usuario destino no puede ser el usuario temporal.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM "users" WHERE "id" = legacy_user_id) THEN
        RAISE NOTICE 'No existe %. No hay nada que transferir.', legacy_user_id;
        RETURN;
    END IF;

    SELECT COUNT(*) INTO legacy_entries
    FROM "Entry"
    WHERE "userId" = legacy_user_id;

    SELECT COUNT(*) INTO legacy_scenes
    FROM "scenes"
    WHERE "userId" = legacy_user_id;

    RAISE NOTICE 'Filas a transferir: % entries, % scenes.', legacy_entries, legacy_scenes;

    UPDATE "Entry"
    SET "userId" = target_user_id
    WHERE "userId" = legacy_user_id;

    GET DIAGNOSTICS updated_entries = ROW_COUNT;

    UPDATE "scenes"
    SET "userId" = target_user_id
    WHERE "userId" = legacy_user_id;

    GET DIAGNOSTICS updated_scenes = ROW_COUNT;

    IF updated_entries <> legacy_entries OR updated_scenes <> legacy_scenes THEN
        RAISE EXCEPTION
            'La transferencia no coincide: entries actualizadas %, esperadas %; scenes actualizadas %, esperadas %.',
            updated_entries, legacy_entries, updated_scenes, legacy_scenes;
    END IF;

    IF EXISTS (SELECT 1 FROM "Entry" WHERE "userId" = legacy_user_id)
       OR EXISTS (SELECT 1 FROM "scenes" WHERE "userId" = legacy_user_id) THEN
        RAISE EXCEPTION 'Quedan filas del usuario temporal; no se borrará.';
    END IF;

    DELETE FROM "users"
    WHERE "id" = legacy_user_id
      AND NOT EXISTS (SELECT 1 FROM "Entry" WHERE "userId" = legacy_user_id)
      AND NOT EXISTS (SELECT 1 FROM "scenes" WHERE "userId" = legacy_user_id);

    IF EXISTS (SELECT 1 FROM "users" WHERE "id" = legacy_user_id) THEN
        RAISE EXCEPTION 'El usuario temporal sigue existiendo después del DELETE.';
    END IF;

    RAISE NOTICE
        'Transferencia completada: % entries y % scenes ahora pertenecen a %.',
        updated_entries, updated_scenes, target_email;
END $$;

COMMIT;
