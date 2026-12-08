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

## Estado actual / pendientes
- No hay autenticación — todo es público.
- No hay búsqueda ni uso de type (siempre "character" al crear, aunque el schema lo dejó como texto libre a propósito para admitir "nation", "object", etc.).

--------------

This is a Next.js project bootstrapped with `create-next-app`.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open http://localhost:3000 with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses `next/font` to automatically optimize and load Geist, a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- Next.js Documentation - learn about Next.js features and API.
- Learn Next.js - an interactive Next.js tutorial.

You can check out the Next.js GitHub repository - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the Vercel Platform from the creators of Next.js.

Check out our Next.js deployment documentation for more details.

## Licencia

Distribuido bajo [GNU Affero General Public License v3.0 o posterior](LICENSE). © 2026 Martín Samuel Calderón Ojeda.
