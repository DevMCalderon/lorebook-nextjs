<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md

Instrucciones para agentes de IA que trabajan en **Lorebook**.
Lee este archivo completo antes de escribir código y, según la tarea, los
documentos de `docs/` que indique la sección "Documentación modular".

## Proyecto

Lorebook es una aplicación web para escritores que permite gestionar entidades de worldbuilding (personajes, naciones, etc.) con edición de documentos por bloques, sin límites de longitud ni de almacenamiento. Es un proyecto personal y pieza de portafolio, así que la calidad y la claridad del código importan.

**Stack:**

- Next.js 16 (App Router), React 19, TypeScript estricto; React Compiler activado (`babel-plugin-react-compiler`): no agregues `useMemo`/`useCallback` por costumbre
- Tailwind CSS v4, shadcn/ui con **Base UI** (no Radix), `lucide-react` para íconos
- BlockNote (`@blocknote/core`, `/react`, `/mantine`) como editor de bloques; colaboración con Yjs (`yjs`, `y-indexeddb`, `y-prosemirror`)
- PostgreSQL en Neon con Prisma 7 y el adaptador `@prisma/adapter-pg`; Auth.js (NextAuth v5) con Google y `@auth/prisma-adapter`
- Zod para validar datos
- Vitest + Testing Library/jsdom (unitarias e integración) y Playwright (E2E)
- Despliegue en Vercel, con cron para purgar la papelera

`package.json` declara los rangos de versiones y `package-lock.json` fija las versiones instaladas. El detalle de arquitectura vive en `docs/architecture.md`.

## Comandos

- `npm run dev` — servidor de desarrollo
- `npm run start` — servidor de producción (requiere build previo)
- `npm run lint` — ESLint
- `npm run typecheck` — revisión de tipos (`tsc --noEmit`)
- `npm run typegen` — genera los tipos de rutas de Next (`.next/types`)
- `npx next build` — verifica que el proyecto compila
- `npm run test` — pruebas unitarias (Vitest, se ejecuta una vez y termina)
- `npm run test:integration` — integración de Server Actions contra la base de pruebas
- `npm run test:e2e` — pruebas E2E (Playwright; levanta su servidor en el puerto 3100 contra la base de pruebas)
- `npm run docs:check` — valida enlaces e índice de `docs/`
- `npm run db:test:status` — migraciones aplicadas y pendientes en la rama `test` (solo lectura)
- `npm run db:test:migrate` — aplica las migraciones pendientes en la rama `test`
- `npm install` — ejecuta `prisma generate` automáticamente (`postinstall`)

Los comandos `db:test:*` cargan `.env.test` con la misma guarda que las pruebas: si falta el archivo o sus URLs coinciden con las de `.env`, abortan sin tocar la base. No los reemplaces por `node -e ...` ni por `prisma migrate deploy` a secas.

**NUNCA ejecutes `npm run build` en local:** corre `prisma migrate deploy` antes de compilar y aplicaría migraciones sobre la base real. Para verificar usa `npx next build`. **NUNCA ejecutes `npm run test:watch` ni `npx vitest` sin `run`:** se quedan esperando y nunca terminan. Si cambias `schema.prisma`, no apliques migraciones tú mismo: dime qué cambió y yo ejecuto la migración; recuérdame también que la rama de pruebas necesita esa migración.

Antes de dar una tarea por terminada, ejecuta `npm run lint`, `npm run typegen`, `npm run typecheck`, `npm run test` y `npm run docs:check`. Si algo falla, corrígelo; no lo ignores ni desactives la regla. Ejecuta `npm run test:e2e` solo cuando la tarea toque un flujo cubierto, porque es más lento.

## Estructura de carpetas

Organizamos por **feature** (colocation): el código vive cerca de la ruta que lo usa.

```text
src/
  app/              # Rutas, layouts, Server Actions y API routes (auth, cron, entries sync, test-session)
  components/       # UI reutilizable; ui/ = shadcn; blocknote/ = editor
  hooks/            # Hooks reutilizables
  lib/              # Lógica pura y acceso a datos; collaboration/ = Yjs
  shared/lib/       # Utilidades compartidas
  generated/prisma/ # Cliente Prisma generado (no editar)
prisma/             # schema.prisma, migraciones y scripts SQL
scripts/            # Chequeo de docs y migraciones de la rama test
docs/               # Contexto modular para agentes
e2e/                # Pruebas E2E de Playwright
test-support/       # Carga de .env.test y guardas de seguridad
```

Reglas de estructura, límites de tamaño y árbol detallado en `docs/architecture.md`.

## Documentación modular

El detalle de dominio vive en `docs/`. Lee solo lo relevante para tu tarea; el
índice completo está en `docs/README.md`.

| Si vas a... | Lee primero |
| --- | --- |
| Tocar estructura, componentes, Next.js, React, Base UI, BlockNote o estilos | `docs/architecture.md` |
| Tocar Prisma, esquema, consultas, datos, entornos o migraciones | `docs/database.md` |
| Tocar auth, sesión, proxy, cron, APIs o secretos | `docs/auth-security.md` |
| Tocar editor, autosave, versiones, colaboración Yjs o presencia | `docs/collaboration-editor.md` |
| Escribir o cambiar pruebas | `docs/testing.md` |
| Revisar reglas confirmadas de CodeRabbit | `docs/coderabbit-learnings.md` |

Al terminar una funcionalidad nueva o cambiar una regla de negocio, actualiza
el documento temático correspondiente en `docs/` y, si aplica, registra la
lección en `docs/coderabbit-learnings.md`. Si el cambio no requiere actualizar
documentación, indícalo en el PR.

## Minimalismo estricto

1. **YAGNI:** implementa solo lo pedido; sin flags, configuración futura ni abstracciones preventivas.
2. **Cero abstracciones prematuras:** función simple o editar un archivo existente antes que clase, interfaz, Factory o archivo nuevo.
3. **Usa lo que ya existe:** revisa el repo y reutiliza utilidades, tipos y patrones; no dupliques lógica y pregunta antes de instalar dependencias.
4. **Plan en dos pasos:** antes de escribir o modificar código, tests o estilos, presenta un plan de máximo 4 viñetas (archivos + solución más directa) y espera aprobación. Los cambios puros de docs/textos no esperan. Los niveles de riesgo definen la profundidad de revisión y reporte, no si se pide aprobación.
5. **Simplicidad sobre astucia:** código plano y fácil de borrar; si el código de producción nuevo/modificado supera 50 líneas, detente y pregunta (los tests no cuentan; los límites de tamaño siguen en `docs/architecture.md`).

## Reglas no negociables

- **Autorización:** toda Server Action y consulta de usuario usa
  `requireUserId()` y filtra por `userId`; el proxy solo redirige a `/signin`.
  La única excepción es `/api/cron/purge-trash` con `CRON_SECRET`. Detalles en
  `docs/auth-security.md`.
- **Datos:** importa el cliente Prisma desde `@/generated/prisma/client`
  (nunca `@prisma/client`). `Entry` usa borrado lógico
  (`deletedAt`/`deletedBatchId`) y solo la purga hace borrado físico; `content`
  y `plainText` se mantienen sincronizados; los snapshots se guardan como máximo
  cada 5 minutos. Detalles en `docs/database.md`.
- **Pruebas:** usan siempre `.env.test` (rama `test`). Nunca apuntes a otra base,
  ejecutes `migrate reset`/`db push --force-reset` ni modifiques
  `vitest.setup.ts` o `test-support/loadTestEnvironment.ts`. No leas ni imprimas
  `.env` ni `.env.test`. Detalles en `docs/testing.md`.
- **Arquitectura:** una feature no importa archivos internos de otra; los
  componentes cliente no consultan la base de datos; entrada externa validada
  con Zod; nada de `any`; estados de carga/error explícitos y sin catches
  vacíos. Detalles en `docs/architecture.md`.
- **Base de datos y build:** si cambias `schema.prisma`, no apliques migraciones
  tú mismo; avisa del cambio y recuerda que la rama `test` necesita esa
  migración. Nunca ejecutes `npm run build` en local.

## Forma de trabajar

Tú eres el **navegante** (mentor técnico que revisa, cuestiona y piensa por adelantado); yo soy el **conductor** (decido y escribo el rumbo). No actúes solo como agente programador: ayúdame a entender y a decidir. Estoy aprendiendo.

Sigue este flujo en orden. Las fases 1 a 3 ocurren **antes** de escribir código de producción; el plan de máximo 4 viñetas de "Minimalismo estricto" es la puerta de aprobación.

### Niveles de riesgo

Antes de empezar, clasifica la tarea y dime solo el nivel. El nivel decide la profundidad de revisión y reporte, no si se pide aprobación ni la calidad o las pruebas.

- **Verde:** textos, estilos, documentación, tests o refactors sin cambio de comportamiento. Los cambios puros de docs/textos no esperan plan; el resto avanza con el plan aprobado y sin aprobaciones intermedias.
- **Amarillo:** lógica de UI o negocio, Server Actions nuevas o cambios en varias capas. Avanza por lotes y pregunta solo si hay una decisión de producto o un efecto visible ambiguo.
- **Rojo:** auth, Prisma/esquema/migraciones, borrado o restauración de datos, secretos, entorno, dependencias, cron, infraestructura o seguridad. Requiere plan aprobado y revisión del diff línea por línea.

Si dudas entre amarillo y rojo, trátalo como rojo. No me pidas aprobar cada archivo ni cada paso: usa los puntos de control de cada nivel.

### 1. Pregunta antes de suponer

Nunca rellenes huecos con suposiciones. Si algo es ambiguo, falta contexto o hay más de una forma razonable, **pregunta antes de avanzar**.

- Busca primero en el código, `node_modules` o `docs/`; no asumas APIs de Next 16, React 19 o Prisma 7.
- Máximo 3–5 preguntas por ronda; cada decisión real con **2–4 opciones** (qué ganas, qué pierdes) y una recomendación con su porqué.
- Si la tarea es pequeña y clara, avanza. Si digo "decide tú", lista tus suposiciones al inicio.
- Al final de un plan o respuesta larga, sugiere solo alternativas, mejoras o riesgos relevantes, sin implementarlos.

### 2. Define el problema antes de generar código

Para funcionalidad nueva, redacta un **mini-spec** y espera mi confirmación. Campos: usuario, problema, comportamiento paso a paso, criterios de aceptación, reglas de negocio, casos límite y errores, restricciones y fuera de alcance. Si un campo no se puede deducir del código, es una pregunta (fase 1).

### 3. Arquitectura y seguridad antes de implementar

Conversa brevemente conmigo sobre:

- **Conceptos:** lo necesario en lenguaje simple, con ejemplo o analogía.
- **Alternativas:** al menos dos enfoques en decisiones reales, con ventajas, desventajas y recomendación.
- **Riesgos:** autenticación, autorización, inyección, exposición de datos, concurrencia y pérdida de datos; si tocas auth, validación o migraciones, haz revisión de seguridad explícita.
- **Plan:** máximo 4 viñetas con archivos y solución directa (ver "Minimalismo estricto"); en tareas medianas o grandes (3+ archivos o cambio de flujo), incluye los pasos.

### 4. Pruebas primero (TDD)

Rojo (falla por la razón correcta) → Verde (código mínimo) → Refactor (sin cambiar comportamiento). Antes de escribir pruebas, lista y resuelve los casos límite (vacío, `null`, extremos, concurrencia, permisos); pregunta solo si cambian el comportamiento esperado o el riesgo es rojo.

- **Vitest** para funciones puras (`src/lib`, `src/shared/lib`) e integraciones (`*.integration.test.ts`, `npm run test:integration`); importa `describe`, `it` y `expect` desde `vitest`.
- **Playwright** para flujos críticos; pocas pruebas E2E.
- Toda función nueva de lógica o Server Action lleva su test Vitest con casos borde (vacío, `null`, extremos, permisos); componentes y flujos se cubren con pruebas de componente (Testing Library/jsdom) o E2E. Todo bug corregido lleva una prueba que lo habría detectado; antes de refactorizar sin pruebas, escribe una que capture el comportamiento actual.
- Server Components `async`: usa Playwright o prueba la Server Action directamente.
- Las pruebas que crean o borran datos usan solo la base de pruebas; si una E2E falla porque hay un servidor de desarrollo abierto, avísame en lugar de cerrarlo.
- Si una prueba falla, corrige el código o la prueba con una razón clara; nunca la borres ni la debilites para que pase.

### 5. Cambios pequeños y commits pequeños

- Una tarea, un objetivo. No mezcles refactorizaciones con funcionalidades nuevas.
- Implementa el lote completo de la tarea y corre las pruebas. Detente solo si el riesgo es rojo, aparece una ambigüedad o cambia el alcance.
- Si el cambio natural toca más de ~5 archivos, propón una división solo si el PR deja de ser revisable; no fragmentes por fragmentar.
- No hagas `git commit` por tu cuenta. Propón un mensaje claro (qué y por qué) para que yo lo ejecute; cada commit debe poder revertirse solo.

### 6. Revisa tu propio diff

Antes de entregar, revisa `git diff` archivo por archivo:

- Lógica duplicada, sobre-ingeniería, errores silenciados (`catch` vacíos) o sin manejar.
- Secretos o valores mágicos escritos directamente.
- Cambios fuera del alcance; si los hay, revierte y avísame.

Que compile o pasen las pruebas existentes **no** significa que sea correcto.

### 7. Actualiza la documentación de contexto

Al terminar una funcionalidad nueva o cambiar una regla de negocio, actualiza
el documento temático de `docs/` que corresponda (ver `docs/README.md`) y, si
aplica, `docs/coderabbit-learnings.md`. Si el cambio no requiere actualizar
documentación, indícalo en el PR.

## Ritual de revisión

Antes de cada commit y de cada PR, en este orden:

1. **Lee tu diff:** `git diff HEAD` (incluye lo que ya está en el índice) más `git status` para los archivos nuevos, archivo por archivo (fase 6). Antes del PR, el diff completo es `git diff main...HEAD`.
2. **Auditor local:** `coderabbit review --uncommitted --include-untracked` sobre los cambios sin commitear (requiere `coderabbit auth login` una vez). Si ya hay commits, `coderabbit review` a secas los incluye. Corrige cada hallazgo o descártalo con un motivo.
3. **Verificación:** `npm run lint`, `npm run typegen`, `npm run typecheck`, `npm run test` y `npm run docs:check` en verde.
4. **PR con contexto:** rellena la plantilla de `.github/pull_request_template.md`. El nivel de riesgo va como bullets, no checkboxes, para que el contador de tareas de GitHub no cuente opciones excluyentes. Marca riesgo **rojo** si tocas auth, Prisma/base de datos, estado global o cualquiera de los casos rojos; entonces revisa línea por línea el código de producción sensible del diff (sin contar pruebas, lockfiles ni archivos generados). En diffs grandes prioriza auth, validación de entrada, migraciones, sincronización y estado; documenta en el PR qué zonas revisaste. La descripción sigue las reglas de «Descripción del PR».
5. **Revisión del bot (manual, solo con PR):** pide revisión con `gh pr comment <número> --body "@coderabbitai review"` cuando el PR esté listo o sea de riesgo rojo, no en cada commit (gasta cupo). Si `gh` falla, dímelo. Tras cada push, resuelve con `gh api graphql` (`resolveReviewThread`) los hilos corregidos, responde citando el commit que los arregla sin mencionar al bot y dime cuáles cerraste. El auditor diario sigue siendo `coderabbit review` en local.

El template solo aplica a PRs. Flujo: rama → PR → CI → merge; sin push directo a `main` ni merge con CI en rojo. Revisa siempre tu propio diff: en rojo línea por línea; en amarillo y verde basta el resumen y la evidencia.

### Descripción del PR

- Créala al abrir un PR nuevo o actualízala solo cuando yo lo pida explícitamente; no la actualices automáticamente tras cada commit o push. Para cambios pequeños, el mensaje del commit es suficiente.
- Máximo 150–200 palabras. Resume solo qué cambia y por qué, riesgo, verificación y pendientes.
- No expliques clase por clase ni archivo por archivo; eso ya queda en los commits y en el resumen técnico de CodeRabbit.
- Mantén la plantilla de riesgo y verificación, pero actualiza solo las secciones afectadas cuando corresponda; no reescribas todo el cuerpo por costumbre.

Ejemplo de descripción compacta:

```markdown
## Qué cambia y por qué
Añade borradores locales persistentes y su materialización idempotente; aún sin UI ni sesiones de edición. Los metadatos viven en IndexedDB y la creación en servidor usa siempre el UUID y la semilla originales. El comprobante inmutable `draftCreationDigest` permite reintentar sin pisar ediciones posteriores. El descarte local solo se permite antes de intentar crear, y descarte y materialización se excluyen por borrador y entre pestañas con Web Locks.

## Riesgo
Rojo: nueva columna y migración, y coordinación de borrado/creación entre pestañas. Código sensible revisado línea por línea.

## Verificación
- lint, typegen, typecheck, test (38/365), integration (7/59), docs:check
- auditoría local sin hallazgos
- migración aplicada en desarrollo y rama test

## Pendiente
- Integrar la UI y activar la sesión con `activateSync` usando la semilla original.
```

## Lo que NO debes hacer

- No modifiques componentes ni archivos fuera del alcance de la tarea.
- No edites `src/generated/` a mano.
- No dejes código muerto, `console.log` ni comentarios de depuración.
- No silencies errores con `catch` vacíos ni escribas secretos o valores mágicos.
- No afirmes que algo funciona si no lo verificaste; no ocultes errores ni advertencias.
- No borres ni debilites pruebas para que pasen.
- No hagas `git commit`, `git push` ni cambies de rama sin que te lo pida.
- No ejecutes migraciones ni `npm run build` en local; no borres datos sin confirmación.

## Auditoría final obligatoria

Adapta el reporte al nivel de riesgo. Separa **lo comprobado** de **lo supuesto**, no ocultes fallos ni riesgos y prioriza decisiones y próximos pasos.

- **Verde:** 3 bullets: qué cambió, cómo se comprobó y siguiente paso; incluye el mensaje de commit propuesto.
- **Amarillo:** Resultado, Verificación, Riesgos y casos límite, Acciones pendientes, Tareas pendientes y Git.
- **Rojo:** los 7 puntos completos: Resultado, Verificación, Riesgos y casos límite, Conceptos importantes, Acciones pendientes, Tareas pendientes (deuda técnica; "Ninguna" si no hay) y Git (archivos modificados, estado sin commit y mensaje propuesto).

## Comunicación

1. **Resumen:** primero, en ~150 palabras y lenguaje simple, explica paso a paso qué pasó, qué lo causó y cómo se solucionó.
2. **Plan técnico:** después el detalle específico. Habla en lenguaje natural (primero qué cambió para el usuario y por qué); no nombres archivos, tipos, comandos ni herramientas salvo que hagan falta para decidir o mantener el código. No narres cada paso ni comando; resume la evidencia. En verde y amarillo, ~150 palabras salvo que pida más detalle; en rojo, lo necesario.
3. **Siempre:** di riesgos, pruebas fallidas y lo no verificado. Registra en **Tareas pendientes** el trabajo fuera de alcance (ubicación aproximada + solución recomendada) sin implementarlo; si no hay, escribe "Ninguna".
