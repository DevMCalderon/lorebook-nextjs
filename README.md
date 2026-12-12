# Lorebook — app para escritores de world-building
Una aplicación de notas (estilo wiki) para documentar lo que tu desees. Editor de texto enriquecido con autoguardado e historial de versiones.

## Stack
- Next.js 16.3.1 (App Router) + React 19.2.8 + TypeScript + Tailwind v4
- Prisma 7 + PostgreSQL (usando el driver adapter @prisma/adapter-pg, no el engine clásico)
- BlockNote (@blocknote/core|react|mantine) como editor de bloques tipo Notion
- shadcn/ui sobre Base UI (@base-ui/react) + next-themes para modo claro/oscuro

## Estructura (src/app)
Ruta	Qué hace

/	Lista de entradas (solo id, name, type, updatedAt), ordenadas por última modificación, con botón "Add new"

/entries/new	Editor para crear una entrada (sin id todavía)

/entries/[id]	Editor de una entrada existente, con título editable y metadata dinámica (generateMetadata)

/entries/[id]/history	Lista de snapshots y botón Restore

## Lógica clave
- Server Actions (entry-actions.ts, version-actions.ts) con "use server": getEntries, getEntry, createEntry, updateEntry, maybeSnapshot, restoreVersion, getEntryVersions. Se usa revalidatePath("/") para refrescar la lista.
- Autoguardado con debounce de 1.5 s en entry-editor-inner.tsx: cada cambio en el editor (incluido undo/redo) programa el guardado; hay4 estados de guardado renderizados en una grid superpuesta (idle/unsaved/saving/saved) para que la barra no "salte" de ancho.
- Snapshots automáticos cada 5 minutos (VERSION_INTERVAL_MS): antes de sobrescribir una entrada, maybeSnapshot guarda el estado anterior si pasó ese intervalo. Al restaurar, primero guarda una copia del estado actual por si acaso.
Doble almacenamiento del contenido: content (Json con el árbol completo de bloques de BlockNote) + plainText (texto plano, "post-it" para búsquedas rápidas — aún no se usa en ninguna búsqueda).
- Minimap/outline (entry-minimap.tsx): recorre el árbol de bloques extrayendo encabezados de nivel 1–3. Panel flotante fijo en la derecha en pantallas 2xl, y botón + Sheet lateral en móvil (con un pequeño truco: cierra el Sheet primero y hace scroll al terminar, porque el scroll está bloqueado mientras está abierto).
- El editor se carga con dynamic(..., { ssr: false }) porque BlockNote no es SSR-friendly.

## Autenticación y acceso

- Inicio de sesión con Google mediante Auth.js (NextAuth v5) y sesiones en base de datos.
- Las Server Actions y las consultas de un usuario exigen sesión con `requireUserId()` y filtran por `userId`.
- **Excepción:** `/api/cron/purge-trash` no tiene sesión de usuario. Purga la papelera vencida de todos los usuarios (`purgeExpiredTrash()` en `src/lib/trash-purge.ts`). En producción exige `Authorization: Bearer $CRON_SECRET`, el header que Vercel envía en cada ejecución del cron; si `CRON_SECRET` falta, responde 500 y no purga. En desarrollo local, sin secreto, acepta peticiones sin autenticación.

## Desarrollo local

1. Copia `.env.example` a `.env` y rellena los valores.
2. Crea un cliente OAuth en [Google Cloud Console](https://console.cloud.google.com/apis/credentials) con el redirect URI `http://localhost:3000/api/auth/callback/google`, y copia el client ID y el secret a `AUTH_GOOGLE_ID` y `AUTH_GOOGLE_SECRET`.
3. Genera `AUTH_SECRET` con `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

```bash
npm install
npx prisma migrate deploy
npm run dev
```

`npx prisma migrate deploy` aplica las migraciones pendientes a la base de `.env` (rama `dev` de Neon); sin ese paso faltan las tablas de Auth.js y el inicio de sesión falla.

> **Bases `dev` existentes:** la migración `20261130120000_move_scenes_under_entries` elimina las escenas sin `entryId` y sus fragmentos. Si tienes escenas así, respáldalas o asígnalas a una entrada antes de aplicar las migraciones. En una base nueva no hay datos que borrar.

Abre <http://localhost:3000>. Las pruebas (`npm test`) necesitan además `.env.test` con las URLs de la rama `test` de Neon (ver `AGENTS.md`). Antes de terminar un cambio, ejecuta `npm run lint`, `npm run typegen`, `npx tsc --noEmit` y `npm run test` (ver `AGENTS.md` para el flujo completo y las reglas de base de datos).

## Licencia

Distribuido bajo [GNU Affero General Public License v3.0 o posterior](LICENSE). © 2026 Martín Samuel Calderón Ojeda.
