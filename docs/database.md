# Base de datos y entornos

Contexto para tocar Prisma, el esquema, consultas, migraciones o configuración
de entornos. Para pruebas, complementa con [testing.md](testing.md).

## Entornos de Neon

Neon tiene tres ramas:

- `main`: producción, la usa Vercel.
- `dev`: desarrollo, con `.env`.
- `test`: pruebas, con `.env.test`.

Reglas:

- Los tests usan siempre la base de pruebas (`.env.test`, rama `test`). Nunca
  apuntes pruebas a otra base.
- Nunca ejecutes `prisma migrate reset`, `prisma db push --force-reset` ni
  comandos que borren datos sin pedir confirmación.
- No leas, modifiques ni imprimas el contenido de `.env` ni `.env.test`.
- No modifiques `vitest.setup.ts` ni `test-support/loadTestEnvironment.ts`:
  contienen las guardas que impiden que las pruebas toquen otra base.
- **Nunca ejecutes `npm run build` en local:** corre `prisma migrate deploy`
  antes de compilar y aplicaría migraciones sobre la base real. Para verificar
  que compila usa `npx next build`.
- Los comandos `db:test:*` cargan `.env.test` con la misma guarda que las
  pruebas: si falta el archivo o sus URLs coinciden con las de `.env`, abortan
  sin tocar la base. No los reemplaces por `node -e ...` ni por
  `prisma migrate deploy` a secas.

## Prisma 7

- Importa el cliente desde `@/generated/prisma/client`, **no** desde
  `@prisma/client`; el generador `prisma-client` requiere `output`.
- `url` y `directUrl` viven en `prisma.config.ts`, no en `schema.prisma`.
- Neon usa `DATABASE_URL` (pooled) y `DATABASE_URL_UNPOOLED` (directa para
  migraciones); Prisma prioriza la directa.
- El cliente usa `@prisma/adapter-pg` y se instancia una sola vez en
  `src/lib/prisma.ts` (singleton con cache global en desarrollo).
- No edites a mano `src/generated/`. `npm install` ejecuta `prisma generate`
  automáticamente mediante `postinstall`.

## Modelo de datos e invariantes

- `Entry` guarda `content` como `Json` (árbol de bloques de BlockNote) y
  `plainText`, que se **regenera en cada guardado**. Deben mantenerse
  sincronizados.
- `Entry.draftCreationDigest` es el comprobante inmutable de la creación de un
  borrador local: SHA-256 de propietario, UUID, padre y semilla original. Solo
  lo escribe `createDraftEntry` al insertar la fila; no se actualiza cuando
  cambia el documento editable y permite verificar reintentos sin comparar el
  `ydoc` actual.
- Los snapshots en `EntryVersion` se guardan como máximo cada 5 minutos y
  tienen `onDelete: Cascade`. Antes de restaurar una versión se guarda una
  copia del estado actual por si acaso.
- Borrado lógico con `deletedAt`/`deletedBatchId`. No borres filas a mano: la
  purga vencida la hace `/api/cron/purge-trash` (o la purga por usuario).
- Al borrar físicamente entradas hay que eliminar de hojas hacia la raíz: el
  esquema usa `onDelete: Restrict` para los hijos.
- `Entry` tiene jerarquía mediante `parentId`; `Scene` y `Fragment` cuelgan de
  la entrada.
- Las consultas de usuario deben filtrar por `userId` y respetar la propiedad
  del recurso. Ver [auth-security.md](auth-security.md).

## Migraciones

- Si cambias `schema.prisma`, **no apliques migraciones tú mismo**: avisa de
  qué cambió para que el responsable ejecute la migración y recuérdale que la
  rama de pruebas necesita esa migración.
- Comandos de la rama `test`:
  - `npm run db:test:status` — migraciones aplicadas y pendientes (solo lectura).
  - `npm run db:test:migrate` — aplica las migraciones pendientes.
- En local, el flujo documentado en `README.md` usa `npx prisma migrate deploy`
  para aplicar migraciones a la base de `.env` (rama `dev`).
