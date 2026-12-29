# Arquitectura y reglas técnicas

Contexto para tocar la estructura, componentes, estilos o APIs del framework.
Lee también [collaboration-editor.md](collaboration-editor.md) si el cambio
implica al editor.

## Stack

- Next.js 16 (App Router), React 19, TypeScript estricto.
- React Compiler activado (`babel-plugin-react-compiler`): no agregues
  `useMemo`/`useCallback` por costumbre.
- Tailwind CSS v4, shadcn/ui con **Base UI** (no Radix), `lucide-react` para
  íconos.
- BlockNote (`@blocknote/core`, `/react`, `/mantine`) como editor de bloques.
- PostgreSQL en Neon con Prisma 7 y `@prisma/adapter-pg`.
- Auth.js (NextAuth v5) con Google y `@auth/prisma-adapter`.
- Zod para validar datos.
- Vitest + Testing Library/jsdom y Playwright para pruebas.
- Despliegue en Vercel, con cron para purgar la papelera.

Antes de asumir una API de Next.js 16, consulta la guía instalada en
`node_modules/next/dist/docs/`; esta versión tiene cambios respecto a versiones
anteriores.

## Estructura de carpetas

Organizamos por **feature** (colocation): el código vive cerca de la ruta que lo
usa.

```text
src/
  app/
    layout.tsx               # RootLayout con el <main> común
    entries/                 # Feature de entradas
      actions/               # Server Actions (entradas y versiones)
      new/
      [id]/                  # Detalle, historial y escenas
      scenes/actions/        # Acciones de escenas y fragmentos
      scenes/components/     # UI de escenas
    trash/                   # Papelera (página y acciones)
    signin/                  # Inicio de sesión
    api/auth/[...nextauth]/  # Handler de Auth.js
    api/cron/purge-trash/    # Cron de Vercel: purga la papelera vencida
    api/test-session/        # Sesión para pruebas E2E
  components/
    ui/                      # shadcn (no editar a mano sin necesidad)
    blocknote/               # Hooks y vista de BlockNote
    ...                      # UI reutilizable (navbar, editores, árbol, etc.)
  hooks/                     # Hooks reutilizables (autosave, debounce)
  lib/                       # Lógica pura y acceso a datos (búsqueda, árbol, papelera)
  shared/lib/                # Utilidades compartidas (conteo de palabras)
  auth.ts                    # Configuración de Auth.js
  proxy.ts                   # Redirección temprana a /signin (la autorización real va en Server Actions)
  generated/prisma/          # Cliente generado por Prisma (NO editar, NO commitear a mano)
docs/                        # Contexto modular para agentes y revisores
prisma/                      # schema.prisma, migraciones y scripts SQL
prisma.config.ts             # URLs de la base de datos
scripts/                     # Scripts de migraciones de la rama test
e2e/                         # Pruebas E2E de Playwright (*.spec.ts)
test-support/                # Carga de .env.test y guardas de seguridad
```

Reglas:

- Una feature no importa archivos internos de otra feature. Si dos features
  comparten algo, súbelo a `src/lib/` o `src/components/`.
- Si una carpeta supera ~8 archivos, pregunta si conviene dividirla.
- Si un archivo supera ~250 líneas, revisa si tiene más de una responsabilidad
  y divídelo por responsabilidad.
- Todo texto de interfaz y todo nombre de ruta va en **inglés**
  (`/entries/new`, `/entries/[id]/history`).
- Las pruebas van junto al archivo que prueban: `<archivo>.test.ts` (unitarias)
  y `<archivo>.integration.test.ts` (integración). Las E2E van en `e2e/`.

## Separación de responsabilidades

- **Componentes:** muestran datos y capturan eventos. No contienen reglas de
  negocio ni consultas a la base de datos.
- **Carga y error:** en el código que toques, todo estado de carga y de error es
  explícito (skeleton/spinner y mensaje accionable). Nunca pantalla en blanco ni
  error silenciado.
- **Lógica:** va en funciones puras (reciben datos, devuelven datos, sin efectos
  secundarios), por ejemplo en `src/lib/`.
- **Base de datos:** solo se accede desde Server Actions o Server Components,
  nunca desde componentes cliente.
- **Autorización:** toda Server Action y consulta de usuario usa
  `requireUserId()` y filtra por `userId`; el proxy solo redirige a `/signin`.
  Ver [auth-security.md](auth-security.md).
- **Datos externos:** toda entrada externa (formularios, params de Server
  Actions, búsqueda, env) se valida con Zod antes de usarse.
- Cada función exportada debe tener input y output claros y tipados. No uses
  `any`: tipa todo explícitamente. Si crees necesitarlo, detente y pregunta; usa
  `unknown` + validación/narrowing.

## Convenciones específicas

- **Base UI (no Radix):** `asChild` no existe; usa `render={<Component />}` y,
  si el elemento no es un botón, `nativeButton={false}`.
- **BlockNote:** se carga con `dynamic(..., { ssr: false })`; mantén
  `EntryEditor` dividido en un wrapper de import dinámico y un componente
  cliente interno.
- **Autosave:** debounce de 1500 ms; si un callback de `setTimeout` lee estado,
  guarda el valor reciente en un `useRef` para evitar closures obsoletos. Ver
  [collaboration-editor.md](collaboration-editor.md).
- **Estilos:** usa `cn` de `@/lib/utils`, no el paquete npm `cn`. Tailwind v4
  configura en CSS; no busques `tailwind.config.js`.
- **Nombres:** variables y funciones descriptivas, sin abreviaciones
  (`entryPlainText`, no `ept`).
- En `page.tsx` y `layout.tsx` usa **declaraciones de función con nombre**, no
  funciones flecha.
- Comenta solo el **porqué**, nunca para repetir lo que el código ya dice.
  Además, en archivos nuevos o con cambios sustanciales, añade al inicio 1–3
  líneas sobre la responsabilidad del archivo; no en triviales, configuración,
  generados ni archivos que no tocaste.
- No renombres variables, funciones, rutas ni textos existentes sin necesidad;
  si hace falta, avisa y explica por qué.
- No agregues dependencias nuevas sin preguntar antes.
