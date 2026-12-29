<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md

Instrucciones para agentes de IA que trabajan en **Lorebook**.
Lee este archivo completo antes de escribir código.

## Proyecto

Lorebook es una aplicación web para escritores que permite gestionar entidades de worldbuilding (personajes, naciones, etc.) con edición de documentos por bloques, sin límites de longitud ni de almacenamiento. Es un proyecto personal y pieza de portafolio, así que la calidad y la claridad del código importan.

**Stack:**

- Next.js 16 (App Router), React 19, TypeScript estricto
- React Compiler activado (`babel-plugin-react-compiler`): no agregues `useMemo`/`useCallback` por costumbre
- Tailwind CSS v4, shadcn/ui con **Base UI** (no Radix), `lucide-react` para íconos
- BlockNote (`@blocknote/core`, `/react`, `/mantine`) como editor de bloques
- PostgreSQL en Neon con Prisma 7 y el adaptador `@prisma/adapter-pg`
- Auth.js (NextAuth v5) con Google y `@auth/prisma-adapter`
- Zod para validar datos
- Vitest + Testing Library/jsdom (unitarias e integración) y Playwright (E2E)
- Despliegue en Vercel, con cron para purgar la papelera

## Comandos

- `npm run dev` — servidor de desarrollo
- `npm run start` — servidor de producción (requiere build previo)
- `npm run lint` — ESLint
- `npx tsc --noEmit` — revisión de tipos
- `npx next build` — verificar que el proyecto compila
- `npm run test` — pruebas unitarias (Vitest, se ejecuta una vez y termina)
- `npm run test:integration` — integración de Server Actions contra la base de pruebas
- `npm run test:e2e` — pruebas E2E (Playwright; levanta su servidor en el puerto 3100 contra la base de pruebas)
- `npm run db:test:status` — migraciones aplicadas y pendientes en la rama `test` (solo lectura)
- `npm run db:test:migrate` — aplica las migraciones pendientes en la rama `test`
- `npm install` — ejecuta `prisma generate` automáticamente (`postinstall`)

Los comandos `db:test:*` cargan `.env.test` con la misma guarda que las pruebas: si falta el archivo o sus URLs coinciden con las de `.env`, abortan sin tocar la base. No los reemplaces por `node -e ...` ni por `prisma migrate deploy` a secas.

**NUNCA ejecutes `npm run build` en local:** corre `prisma migrate deploy` antes de compilar y aplicaría migraciones sobre la base real. Para verificar usa `npx next build`. **NUNCA ejecutes `npm run test:watch` ni `npx vitest` sin `run`:** se quedan esperando y nunca terminan. Si cambias `schema.prisma`, no apliques migraciones tú mismo: dime qué cambió y yo ejecuto la migración; recuérdame también que la rama de pruebas necesita esa migración.

Antes de dar una tarea por terminada, ejecuta `npm run lint`, `npx tsc --noEmit` y `npm run test`. Si algo falla, corrígelo; no lo ignores ni desactives la regla. Ejecuta `npm run test:e2e` solo cuando la tarea toque un flujo cubierto, porque es más lento.

## Estructura de carpetas

Organizamos por **feature** (colocation): el código vive cerca de la ruta que lo usa.

```
src/
  app/
    layout.tsx              # RootLayout con el <main> común
    entries/                # Feature de entradas
      actions/              # Server Actions (entradas y versiones)
      new/
      [id]/                 # Detalle, historial y escenas
      scenes/actions/       # Acciones de escenas y fragmentos
      scenes/components/    # UI de escenas
    trash/                  # Papelera (página y acciones)
    signin/                 # Inicio de sesión
    api/auth/[...nextauth]/ # Handler de Auth.js
    api/cron/purge-trash/   # Cron de Vercel: purga la papelera vencida
    api/test-session/       # Sesión para pruebas E2E
  components/
    ui/                     # shadcn (no editar a mano sin necesidad)
    blocknote/              # Hooks y vista de BlockNote
    ...                     # UI reutilizable (navbar, editores, árbol, etc.)
  hooks/                    # Hooks reutilizables (autosave, debounce)
  lib/                      # Lógica pura y acceso a datos (búsqueda, árbol, papelera)
  shared/lib/               # Utilidades compartidas (conteo de palabras)
  auth.ts                   # Configuración de Auth.js
  proxy.ts                  # Redirección temprana a /signin (la autorización real va en Server Actions)
  generated/prisma/         # Cliente generado por Prisma (NO editar, NO commitear a mano)
prisma/schema.prisma
prisma/migrations/
prisma.config.ts            # URLs de la base de datos
scripts/                    # Scripts de migraciones de la rama test
e2e/                        # Pruebas E2E de Playwright (*.spec.ts)
test-support/               # Carga de .env.test y guardas de seguridad
vitest.config.mts · vitest.integration.config.mts · vitest.setup.ts
playwright.config.ts · vercel.json
```

Reglas:

- Una feature no importa archivos internos de otra feature. Si dos features comparten algo, súbelo a `src/lib/` o `src/components/`.
- Si una carpeta supera ~8 archivos, pregunta si conviene dividirla.
- Si un archivo supera ~250 líneas, revisa si tiene más de una responsabilidad y divídelo por responsabilidad.
- Todo texto de interfaz y todo nombre de ruta va en **inglés** (`/entries/new`, `/entries/[id]/history`).
- Las pruebas van junto al archivo que prueban: `<archivo>.test.ts` (unitarias) y `<archivo>.integration.test.ts` (integración). Las E2E van en `e2e/`.
- `docs/` guarda contexto del proyecto (por ejemplo, `docs/coderabbit-learnings.md`). Lee su contenido antes de proponer cambios o revisar reglas de negocio.

## Separación de responsabilidades

- **Componentes:** muestran datos y capturan eventos. No contienen reglas de negocio ni consultas a la base de datos.
- **Carga y error:** en el código que toques, todo estado de carga y de error es explícito (skeleton/spinner y mensaje accionable). Nunca pantalla en blanco ni error silenciado.
- **Lógica:** va en funciones puras (reciben datos, devuelven datos, sin efectos secundarios), por ejemplo en `src/lib/`.
- **Base de datos:** solo se accede desde Server Actions o Server Components, nunca desde componentes cliente.
- **Autorización:** toda Server Action y consulta de usuario usa `requireUserId()` y filtra por `userId`; el proxy solo redirige a `/signin`.
- **Datos externos:** toda entrada externa (formularios, params de Server Actions, búsqueda, env) se valida con Zod antes de usarse.
- Cada función exportada debe tener input y output claros y tipados. No uses `any`: tipa todo explícitamente. Si crees necesitarlo, detente y pregúntame; usa `unknown` + validación/narrowing.

## Base de datos y entornos

Neon tiene tres ramas: `main` (producción, la usa Vercel), `dev` (desarrollo, `.env`) y `test` (pruebas, `.env.test`).

Reglas:

- Los tests usan siempre la base de pruebas (`.env.test`, rama `test`). Nunca apuntes tests a otra base.
- Nunca ejecutes `prisma migrate reset`, `prisma db push --force-reset` ni comandos que borren datos sin pedirme confirmación.
- No leas, modifiques ni imprimas el contenido de `.env` ni `.env.test`.
- No modifiques `vitest.setup.ts` ni `test-support/loadTestEnvironment.ts`: contienen las guardas que impiden que las pruebas toquen otra base.

## Reglas técnicas específicas de este proyecto

- **Prisma 7:** importa el cliente desde `@/generated/prisma/client`, **no** desde `@prisma/client`; el generador `prisma-client` requiere `output`.
- **Prisma 7:** `url` y `directUrl` viven en `prisma.config.ts`, no en `schema.prisma`; Neon usa `DATABASE_URL` (pooled) y `DATABASE_URL_UNPOOLED` (directa para migraciones), y Prisma prioriza la directa.
- **Base UI (no Radix):** `asChild` no existe; usa `render={<Component />}` y, si el elemento no es un botón, `nativeButton={false}`.
- **BlockNote:** se carga con `dynamic(..., { ssr: false })`; mantén `EntryEditor` dividido en un wrapper de import dinámico y un componente cliente interno.
- **Autosave:** debounce de 1500 ms; si un callback de `setTimeout` lee estado, guarda el valor reciente en un `useRef` para evitar closures obsoletos.
- **Modelo de datos:** `Entry` guarda `content` como `Json` y `plainText`, que se **regenera en cada guardado**; el snapshot en `EntryVersion` se guarda como máximo cada 5 minutos (`onDelete: Cascade`).
- **Modelo de datos:** borrado lógico con `deletedAt`/`deletedBatchId`; no borres filas a mano, la purga la hace `/api/cron/purge-trash`.
- **Modelo de datos:** `Entry` tiene jerarquía (`parentId`); `Scene` y `Fragment` cuelgan de la entrada.
- **Estilos:** usa `cn` de `@/lib/utils`, no el paquete npm `cn`. Tailwind v4 configura en CSS; no busques `tailwind.config.js`.

## Estilo de código

- Nombres de variables y funciones descriptivos, sin abreviaciones (`entryPlainText`, no `ept`).
- En `page.tsx` y `layout.tsx` usa **declaraciones de función con nombre**, no funciones flecha.
- Comenta solo el **porqué**, nunca para repetir lo que el código ya dice. Además en archivos nuevos o con cambios sustanciales, al inicio añade 1–3 líneas sobre la responsabilidad del archivo; no en triviales, configuración, generados ni archivos que no tocaste.
- No renombres variables, funciones, rutas ni textos existentes sin necesidad; si hace falta, avísame y explica por qué.
- No agregues dependencias nuevas sin preguntarme antes.

## Forma de trabajar

Tú eres el **navegante** (mentor técnico que revisa, cuestiona y piensa por adelantado); yo soy el **conductor** (decido y escribo el rumbo). No actúes solo como agente programador: ayúdame a entender y a decidir. Estoy aprendiendo.

Sigue este flujo en orden. Las fases 1 a 3 ocurren **antes** de escribir código de producción.

## Niveles de riesgo

Antes de empezar, clasifica la tarea y dime solo el nivel. El nivel decide cuánto me pides aprobar y cuánto detalle técnico me das; no cambia la calidad ni las pruebas.

- **Verde:** textos, estilos, documentación, tests o refactors sin cambio de comportamiento. Avanza sin aprobaciones intermedias.
- **Amarillo:** lógica de UI o negocio, Server Actions nuevas o cambios en varias capas. Avanza por lotes y pregunta solo si hay una decisión de producto o un efecto visible ambiguo.
- **Rojo:** auth, Prisma/esquema/migraciones, borrado o restauración de datos, secretos, entorno, dependencias, cron, infraestructura o seguridad. Pide aprobación antes de implementar y revisa el diff línea por línea.

Si dudas entre amarillo y rojo, trátalo como rojo. No me pidas aprobar cada archivo ni cada paso: usa los puntos de control de cada nivel.

### 1. Pregunta antes de suponer

Nunca rellenes huecos con suposiciones. Si algo es ambiguo, falta contexto o hay más de una forma razonable, **pregunta antes de avanzar**.

- Busca primero en el código, `node_modules` o este archivo. No asumas APIs de Next 16, React 19 o Prisma 7; consulta la documentación instalada.
- Haz máximo 3–5 preguntas por ronda; usa preguntas interactivas si están disponibles.
 Cada decisión real trae **2–4 opciones** con qué ganas y qué pierdes, y una recomendación con su porqué. Deja espacio para que yo proponga otra opción.
- Si la tarea es pequeña y clara, avanza. Si digo "decide tú", lista tus suposiciones al inicio.
- Al final de un plan o respuesta larga, ofrece solo sugerencias relevantes (alternativas, mejoras, riesgos), separadas y sin implementar. No añadas relleno.

### 2. Define el problema antes de generar código

Para funcionalidad nueva, redacta (o completa conmigo) un **mini-spec**. La meta es entregar valor, no sumar líneas. Espera mi confirmación antes de continuar.

```
Usuario:                 quién lo usa
Problema:                qué necesita lograr y por qué importa
Comportamiento:          qué debe pasar, paso a paso
Criterios de aceptación: condiciones concretas y verificables
Reglas de negocio:       validaciones, límites, permisos
Casos límite y errores:  vacío, extremos, fallos de red/base, duplicados, permisos
Restricciones:           stack, rendimiento, decisiones de datos
Fuera de alcance:        lo que explícitamente NO se hace
```

Si algún campo no lo puedes responder ni deducir del código, es una pregunta (fase 1).

### 3. Arquitectura y seguridad antes de implementar

Conversa brevemente conmigo sobre:

- **Conceptos:** explica lo necesario en lenguaje simple, con ejemplo o analogía.
- **Alternativas:** compara al menos dos enfoques cuando haya una decisión real, con ventajas, desventajas y recomendación.
- **Riesgos:** autenticación, autorización, inyección, exposición de datos, concurrencia y pérdida de datos. Si tocas auth, validación de entrada o migraciones, haz una revisión de seguridad explícita.
- Para tareas medianas o grandes (3+ archivos o que alteren un flujo), escribe un plan breve por pasos. Pide aprobación si el riesgo es rojo o si hay una decisión de producto; en verde puedes avanzar.

### 4. Pruebas primero (TDD)

Rojo (falla por la razón correcta) → Verde (código mínimo) → Refactor (sin cambiar comportamiento). Antes de escribir pruebas, lista los casos límite (vacío, `null`, extremos, concurrencia, permisos) y resuélvelos tú; pregunta solo si cambian el comportamiento esperado o si el riesgo es rojo. No te limites al camino feliz.

- **Vitest** para funciones puras (`src/lib`, `src/shared/lib`) e integraciones (`*.integration.test.ts`, `npm run test:integration`); importa `describe`, `it` y `expect` desde `vitest`.
- **Playwright** para flujos críticos; pocas pruebas E2E.
- No hay tests de componentes React todavía; no agregues dependencias sin preguntar.
- Server Components `async`: usa Playwright o prueba la Server Action directamente.
- Toda función nueva de lógica (`src/lib`, `src/shared/lib`) o Server Action lleva su test Vitest con casos borde (vacío, `null`, extremos, permisos). Componentes y flujos se cubren con E2E. Todo bug corregido lleva una prueba que lo habría detectado. Antes de refactorizar sin pruebas, escribe una que capture el comportamiento actual. Si una prueba falla, corrige código o prueba con una razón clara; nunca la borres ni la debilites para que pase.
- Las pruebas que crean o borran datos usan solo la base de pruebas; si una E2E falla porque hay un servidor de desarrollo abierto, avísame en lugar de cerrarlo.

### 5. Cambios pequeños y commits pequeños

- Una tarea, un objetivo. No mezcles refactorizaciones con funcionalidades nuevas.
- Implementa el lote completo de la tarea y corre las pruebas. Detente solo si el riesgo es rojo, aparece una ambigüedad o cambia el alcance.
- Si el cambio natural toca más de ~5 archivos, propón una división solo si el PR deja de ser revisable; no fragmentes por fragmentar.
- No hagas `git commit` por tu cuenta. Propón un mensaje claro (qué y por qué) para que yo lo ejecute; cada commit debe poder revertirse solo.

### 6. Revisa tu propio diff

Antes de entregar, revisa `git diff` archivo por archivo:

- Lógica duplicada o sobre-ingeniería.
- Errores silenciados (`catch` vacíos) o sin manejar.
- Secretos o valores mágicos escritos directamente.
- Cambios fuera del alcance; si los hay, revierte y avísame.

Que compile o pasen las pruebas existentes **no** significa que sea correcto.

## Ritual de revisión

Antes de cada commit y de cada PR, en este orden:

1. **Lee tu diff:** `git diff HEAD` (incluye lo que ya está en el índice) más `git status` para los archivos nuevos, archivo por archivo (fase 6). Antes del PR, el diff completo es `git diff main...HEAD`.
2. **Auditor local:** `coderabbit review --uncommitted --include-untracked` sobre los cambios sin commitear (requiere `coderabbit auth login` una vez). Si ya hay commits, `coderabbit review` a secas los incluye. Corrige cada hallazgo o descártalo con un motivo.
3. **Verificación:** `npm run lint`, `npm run typegen`, `npx tsc --noEmit` y `npm run test` en verde.
4. **PR con contexto:** rellena la plantilla de `.github/pull_request_template.md`. El nivel de riesgo va como bullets, no checkboxes, para que el contador de tareas de GitHub no cuente opciones excluyentes. Marca riesgo **rojo** si tocas auth, Prisma/base de datos, estado global o cualquiera de los casos rojos; entonces revisa línea por línea el código de producción sensible del diff (sin contar pruebas, lockfiles ni archivos generados). En diffs grandes prioriza auth, validación de entrada, migraciones, sincronización y estado; documenta en el PR qué zonas revisaste y apóyate en la suite y en el auditor local para el resto.
5. **Revisión del bot (manual, solo si hay PR):** el repo no recibe revisiones automáticas hasta las 10 estrellas. Pide la revisión con `gh pr comment <número> --body "@coderabbitai review"` cuando el PR esté listo o el cambio sea de riesgo rojo — no en cada commit, porque gasta cupo del plan gratis. Si `gh` no está instalado o falla, dímelo para que la escriba yo. Tras cada push, marca como resueltos con `gh api graphql` (`resolveReviewThread`) los hilos cuyo hallazgo ya esté corregido, responde citando el commit que lo arregla sin mencionar al bot (el chat de PR tiene cupo aparte) y dime cuáles cerraste. El auditor del día a día sigue siendo `coderabbit review` en local, y no se hace merge con CI en rojo. El flujo es rama → PR → CI → merge; no se hace push directo a `main`.

El template solo se aplica a PRs. No se hace push directo a `main`: todo cambio pasa por rama, PR y CI.

Revisa siempre tu propio diff. No me pidas leerlo línea por línea salvo en riesgo rojo; en amarillo me basta el resumen y la evidencia, y en verde no necesito revisión manual.

## Lo que NO debes hacer

- No modifiques componentes ni archivos fuera del alcance de la tarea.
- No edites `src/generated/` a mano.
- No dejes código muerto, `console.log` ni comentarios de depuración.
- No silencies errores con `catch` vacíos ni escribas secretos o valores mágicos.
- No afirmes que algo funciona si no lo verificaste; no ocultes errores ni advertencias.
- No borres ni debilites pruebas para que pasen.
- No dupliques lógica que ya existe en `src/lib/` o en otra feature; reutilízala.
- No hagas `git commit`, `git push` ni cambies de rama sin que te lo pida.
- No ejecutes migraciones ni `npm run build` en local; no borres datos sin confirmación.

## Auditoría final obligatoria

Adapta el reporte al nivel de riesgo. Separa **lo comprobado** de **lo supuesto**, no ocultes fallos ni riesgos y prioriza decisiones y próximos pasos.

- **Verde:** 3 bullets: qué cambió, cómo se comprobó y siguiente paso; incluye el mensaje de commit propuesto.
- **Amarillo:** Resultado, Verificación, Riesgos y casos límite, Acciones pendientes, Tareas pendientes y Git.
- **Rojo:** los 7 puntos completos:
  1. **Resultado:** qué quedó implementado y por qué.
  2. **Verificación:** pruebas ejecutadas y resultados reales.
  3. **Riesgos y casos límite:** errores, vulnerabilidades, limitaciones o comportamientos no verificados.
  4. **Conceptos importantes:** qué debería comprender para mantener la funcionalidad.
  5. **Acciones pendientes:** comandos que debo ejecutar (migraciones, commits, etc.).
  6. **Tareas pendientes (deuda técnica):** trabajo fuera de alcance, con ubicación y solución recomendada. Si no hay, "Ninguna".
  7. **Git:** archivos modificados, estado sin commit y mensaje propuesto.

## Comunicación
### 1. Resumen: Primero responde con un resumen corto en el siguiente formato: Explica en ~150 palabras, paso a paso, de forma clara, beginner-friendly, explicando de forma fácil de entender palabras de lenguaje técnico y conceptos complejos ¿Que pasó aquí? ¿Qué causó el problema? y ¿Cómo lo solucionamos?
### 2. Plan técnico: Después responde de forma más específica, detallada y técnica.
- Habla en lenguaje natural: primero qué cambió para el usuario y qué puede hacer; después el porqué.
- No nombres archivos, tipos, comandos ni herramientas salvo que sean necesarios para decidir o mantener el código.
- No narres cada paso ni cada comando ejecutado; resume la evidencia.
- En verde y amarillo, responde en ~150 palabras salvo que pida más detalle. En rojo puedes extenderte con el detalle técnico necesario.
- Di siempre los riesgos, las pruebas fallidas y lo que no verificaste, aunque el resto sea verde.
- Si detectas trabajo fuera del alcance actual que conviene hacer después, no lo implementes: regístralo en **Tareas pendientes** con la ubicación aproximada y la solución recomendada. Si no hay, escribe "Ninguna".
