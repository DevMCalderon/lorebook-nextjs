<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md

Instrucciones para agentes de IA que trabajan en **Lorebook**.
Lee este archivo completo antes de escribir código.

## Proyecto

Lorebook es una aplicación web para escritores que permite gestionar entidades de worldbuilding (personajes, naciones, etc.) con edición de documentos por bloques, sin límites de longitud ni de almacenamiento. Es un proyecto personal que también funciona como pieza de portafolio profesional, así que la calidad y la claridad del código importan.

**Stack:**

- Next.js 16 (App Router), React 19, TypeScript estricto
- Tailwind CSS v4, shadcn/ui con **Base UI** (no Radix), `lucide-react` para íconos
- BlockNote (`@blocknote/core`, `/react`, `/mantine`) como editor de bloques
- PostgreSQL en Neon con Prisma 7 y el adaptador `@prisma/adapter-pg`
- Zod para validar datos
- Vitest (pruebas unitarias) y Playwright (pruebas E2E)
- React Compiler activado (`babel-plugin-react-compiler`): no agregues `useMemo`/`useCallback` por costumbre
- Despliegue en Vercel

## Versiones recientes: no asumas

Next.js 16, React 19 y Prisma 7 son recientes y tienen cambios incompatibles con versiones anteriores. Si no estás seguro de una API, consulta la documentación oficial o el código instalado en `node_modules` en lugar de escribir de memoria.

## Comandos

- `npm run dev` — servidor de desarrollo
- `npm run lint` — ESLint
- `npx tsc --noEmit` — revisión de tipos
- `npx next build` — verificar que el proyecto compila
- `npm run test` — pruebas unitarias (Vitest, se ejecuta una vez y termina)
- `npm run test:e2e` — pruebas E2E (Playwright; levanta su propio servidor en el puerto 3100 contra la base de pruebas)

**NUNCA ejecutes `npm run build` en local.** Ese script corre `prisma migrate deploy` antes de compilar y aplicaría migraciones sobre la base de datos real. Para verificar la compilación usa `npx next build`.

**NUNCA ejecutes `npm run test:watch` ni `npx vitest` sin `run`:** se quedan esperando cambios y nunca terminan.

Si cambias `schema.prisma`, no apliques migraciones tú mismo: dime qué cambió y yo ejecuto la migración. Recuérdame también que la rama de pruebas necesita esa migración.

Antes de dar una tarea por terminada, ejecuta `npm run lint`, `npx tsc --noEmit` y `npm run test`. Si algo falla, corrígelo; no lo ignores ni desactives la regla. Ejecuta `npm run test:e2e` solo cuando la tarea toque un flujo cubierto por esas pruebas, porque es más lento.

## Estructura de carpetas

Organizamos por **feature** (colocation): el código vive cerca de la ruta que lo usa.

```
src/
  app/
    layout.tsx              # RootLayout: contiene el <main> común a todas las páginas
    entries/
      actions/              # Server Actions (entry.ts, version.ts)
      components/           # UI propia de esta feature (EntryEditor, etc.)
      [id]/ ...             # Rutas
      new/ ...
  components/
    ui/                     # Componentes de shadcn (no editar a mano sin necesidad)
    ...                     # Componentes reutilizables (ej. BackLink)
  lib/
    prisma.ts               # Singleton del cliente de Prisma
    blocks.ts               # Utilidades de BlockNote (extractText, blocksToPlainText)
  generated/prisma/         # Cliente generado por Prisma (NO editar, NO commitear a mano)
prisma/
  schema.prisma
prisma.config.ts            # Aquí viven las URLs de la base de datos
e2e/                        # Pruebas E2E de Playwright (*.spec.ts)
test-support/               # Carga de .env.test y guardas de seguridad de las pruebas
vitest.config.mts
vitest.setup.ts
playwright.config.ts
```

Reglas:

- Una feature no importa archivos internos de otra feature. Si dos features comparten algo, súbelo a `src/lib/` o `src/components/`.
- Si una carpeta supera ~8 archivos, pregunta si conviene dividirla.
- Si un archivo supera ~250 líneas, revisa si tiene más de una responsabilidad y divídelo por responsabilidad.
- Todo texto de interfaz y todo nombre de ruta va en **inglés** (`/entries/new`, `/entries/[id]/history`).
- Las pruebas unitarias van junto al archivo que prueban, con el nombre `<archivo>.test.ts`. Las E2E van en `e2e/`.

## Separación de responsabilidades

- **Componentes:** muestran datos y capturan eventos. No contienen reglas de negocio ni consultas a la base de datos.
- **Lógica:** va en funciones puras (reciben datos, devuelven datos, sin efectos secundarios), por ejemplo en `src/lib/`.
- **Base de datos:** solo se accede desde Server Actions o Server Components, nunca desde componentes cliente.
- **Datos externos:** todo dato que entra (formularios, parámetros de Server Actions) se valida con Zod antes de usarse.
- Cada función exportada debe tener input y output claros y tipados. Evita `any`; si no puedes evitarlo, explica por qué en un comentario.

## Base de datos y entornos

Neon tiene tres ramas con propósitos distintos:

- `main`: **producción** (la usa Vercel). Nunca se toca desde local.
- `dev`: base de desarrollo (la de `.env`).
- `test`: base de pruebas (la de `.env.test`).

Reglas:

- Los tests usan siempre la base de datos de pruebas (`.env.test`, rama `test` de Neon). Nunca apuntes tests a otra base.
- Nunca ejecutes `prisma migrate reset`, `prisma db push --force-reset` ni comandos que borren datos sin pedirme confirmación.
- No leas, modifiques ni imprimas el contenido de `.env` ni `.env.test`.
- No modifiques `vitest.setup.ts` ni `test-support/loadTestEnvironment.ts`: contienen las guardas que impiden que las pruebas toquen una base que no sea la de pruebas.

## Reglas técnicas específicas de este proyecto

**Prisma 7**

- Importa el cliente desde `@/generated/prisma/client`, **no** desde `@prisma/client`.
- `url` y `directUrl` no van en `schema.prisma`: están en `prisma.config.ts`.
- El generador es `prisma-client` y requiere el campo `output`.
- Neon usa dos URLs: `DATABASE_URL` (pooled, en ejecución) y `DATABASE_URL_UNPOOLED` (directa, para migraciones). Prisma da prioridad a la directa cuando existe.

**Base UI (no Radix)**

- `asChild` no existe. Usa `render={<Component />}` y, si el elemento no es un botón, `nativeButton={false}`.

**BlockNote**

- Se carga con `dynamic(..., { ssr: false })` porque usa `window`. Mantén `EntryEditor` dividido en un wrapper de import dinámico y un componente cliente interno.

**Autosave y estado**

- El autosave usa debounce de 1500 ms. Cuando un callback de `setTimeout` necesite leer estado, guarda el valor más reciente en un `useRef` para evitar closures obsoletos (bug ya vivido: el nombre se guardaba un carácter atrasado).

**Modelo de datos (decisiones que no se rompen sin preguntarme)**

- `Entry` guarda el contenido de BlockNote como `Json` y un campo `plainText` (texto plano) que se **regenera en cada guardado**, para poder buscar sin interpretar el JSON.
- Antes de sobrescribir el contenido, se guarda un snapshot en `EntryVersion` como máximo cada 5 minutos. La relación usa `onDelete: Cascade`.

**Estilos**

- Usa la utilidad `cn` de shadcn (normalmente en `@/lib/utils`) para combinar clases. No importes el paquete npm `cn`.
- Tailwind v4: la configuración vive en el CSS, no busques un `tailwind.config.js`.

## Estilo de código

- Nombres de variables y funciones descriptivos y sin abreviaciones (`entryPlainText`, no `ept`).
- En `page.tsx` y `layout.tsx` usa **declaraciones de función con nombre** (`export default function EntryPage() {}`), no funciones flecha.
- Comentarios solo para explicar el **porqué**, nunca para repetir lo que el código ya dice.
- No agregues dependencias nuevas sin preguntarme antes.

## Pruebas

- **Vitest** para funciones puras (por ejemplo `src/lib/blocks.ts`). Importa `describe`, `it` y `expect` desde `vitest`.
- **Playwright** para flujos completos en el navegador. Mantén pocas pruebas E2E, solo de los flujos críticos (por ejemplo crear una entidad y verla en la lista).
- Todavía **no está instalado** `@vitejs/plugin-react` (tuvo un conflicto de dependencias), así que por ahora no hay pruebas de componentes React: solo funciones puras. No instales nada para arreglarlo sin preguntarme.
- Vitest no soporta Server Components `async`: para esos usa Playwright.

Reglas:

- Toda función pura nueva lleva prueba unitaria.
- Todo bug corregido lleva una prueba que lo habría detectado.
- Antes de refactorizar código sin pruebas, escribe primero una que capture su comportamiento actual.
- Si una prueba falla, corrige el código o la prueba con una razón clara. Nunca la borres ni la debilites para que pase.
- Las pruebas que crean o borran datos se ejecutan solo contra la base de pruebas. Si una prueba E2E falla porque ya hay un servidor de desarrollo abierto, avísame en lugar de cerrarlo.

## Forma de trabajar

1. Para tareas de más de un archivo, **propón un plan primero** y espera mi confirmación.
2. Haz cambios pequeños: una tarea, un objetivo. No mezcles refactorizaciones con funcionalidades nuevas.
3. Si cambias un archivo, entrégamelo **completo y actualizado**, no fragmentos sueltos.
4. Estoy aprendiendo: al introducir un concepto nuevo, explícalo en lenguaje simple, con un ejemplo práctico y, si ayuda, una analogía.
5. Al terminar, resume en pocas líneas qué cambiaste y qué archivos tocaste.
6. Si algo es ambiguo, pregúntame en lugar de adivinar.

## Lo que NO debes hacer

- No ejecutes migraciones ni `npm run build` en local.
- No ejecutes comandos que borren o reinicien la base de datos sin mi confirmación.
- No modifiques archivos fuera del alcance de la tarea.
- No edites `src/generated/` a mano.
- No borres ni debilites pruebas para que pasen.
- No dupliques lógica que ya existe en `src/lib/` o en otra feature: reutilízala.
- No dejes código muerto, `console.log` ni comentarios de depuración.

## Auditoría final obligatoria

Antes de finalizar, realiza una auditoría breve de tu implementación.

Reporta exclusivamente:

1. **Resultado:** qué funcionalidad quedó implementada.
2. **Verificación:** qué pruebas ejecutaste y sus resultados reales.
3. **Riesgos:** errores, limitaciones o comportamientos que no verificaste.
4. **Impacto:** funcionalidades existentes que modificaste o podrían verse afectadas.
5. **Acciones pendientes:** comandos o tareas que debo ejecutar.
6. **Git:** archivos modificados y si los cambios están sin commit.

No afirmes que algo funciona si no lo verificaste.
No ocultes errores ni advertencias.
Separa claramente lo comprobado de lo supuesto.

Mantén la respuesta breve, comprensible y orientada a decisiones.