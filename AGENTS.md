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
- React Compiler activado (`babel-plugin-react-compiler`): no agregues `useMemo`/`useCallback` por costumbre
- Tailwind CSS v4, shadcn/ui con **Base UI** (no Radix), `lucide-react` para íconos
- BlockNote (`@blocknote/core`, `/react`, `/mantine`) como editor de bloques
- PostgreSQL en Neon con Prisma 7 y el adaptador `@prisma/adapter-pg`
- Auth.js (NextAuth v5) con Google y `@auth/prisma-adapter`
- Zod para validar datos
- Vitest + Testing Library/jsdom (unitarias e integración) y Playwright (E2E)
- Despliegue en Vercel, con cron para purgar la papelera

## Comunicación

- Responde en ~700 palabras salvo que te pida más detalle. Prioriza decisiones y próximos pasos.
- Si detectas trabajo fuera del alcance actual que conviene hacer después, no lo implementes: regístralo en una sección **Tareas pendientes** con la ubicación aproximada y la solución recomendada (deuda técnica). Si no hay, escribe "Ninguna".
- Al terminar, resume en pocas líneas qué cambiaste y qué archivos tocaste.

## Versiones recientes: no asumas

Next.js 16, React 19 y Prisma 7 son recientes y tienen cambios incompatibles con versiones anteriores. Si no estás seguro de una API, consulta la documentación oficial o el código instalado en `node_modules` en lugar de escribir de memoria.

## Comandos

- `npm run dev` — servidor de desarrollo
- `npm run start` — servidor de producción (requiere build previo)
- `npm run lint` — ESLint
- `npx tsc --noEmit` — revisión de tipos
- `npx next build` — verificar que el proyecto compila
- `npm run test` — pruebas unitarias (Vitest, se ejecuta una vez y termina)
- `npm run test:integration` — integración de Server Actions contra la base de pruebas
- `npm run test:e2e` — pruebas E2E (Playwright; levanta su propio servidor en el puerto 3100 contra la base de pruebas)
- `npm run db:test:status` — migraciones aplicadas y pendientes en la rama `test` (solo lectura)
- `npm run db:test:migrate` — aplica las migraciones pendientes en la rama `test`
- `npm install` — ejecuta `prisma generate` automáticamente (`postinstall`)

Los comandos `db:test:*` cargan `.env.test` con la misma guarda que las pruebas: si el archivo falta o sus URLs coinciden con las de `.env`, abortan sin tocar la base. No los reemplaces por `node -e ...` ni por `prisma migrate deploy` a secas.

**NUNCA ejecutes `npm run build` en local.** Ese script corre `prisma migrate deploy` antes de compilar y aplicaría migraciones sobre la base de datos real. Para verificar la compilación usa `npx next build`.

**NUNCA ejecutes `npm run test:watch` ni `npx vitest` sin `run`:** se quedan esperando cambios y nunca terminan.

Si cambias `schema.prisma`, no apliques migraciones tú mismo: dime qué cambió y yo ejecuto la migración. Recuérdame también que la rama de pruebas necesita esa migración.

Antes de dar una tarea por terminada, ejecuta `npm run lint`, `npx tsc --noEmit` y `npm run test`. Si algo falla, corrígelo; no lo ignores ni desactives la regla. Ejecuta `npm run test:e2e` solo cuando la tarea toque un flujo cubierto por esas pruebas, porque es más lento.

## Estructura de carpetas

Organizamos por **feature** (colocation): el código vive cerca de la ruta que lo usa.

```
src/
  app/
    layout.tsx              # RootLayout con el <main> común
    page.tsx                # Inicio
    entries/                # Feature de entradas
      actions/              # Server Actions (entradas y versiones)
      new/
      [id]/                 # Detalle, historial y escenas
      scenes/
        actions/            # Server Actions de escenas y fragmentos
        components/         # UI de escenas
    trash/                  # Papelera (página y acciones)
    signin/                 # Inicio de sesión
    api/
      auth/[...nextauth]/   # Handler de Auth.js
      cron/purge-trash/     # Cron de Vercel: purga la papelera vencida
      test-session/         # Sesión para pruebas E2E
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
prisma/
  schema.prisma
  migrations/
prisma.config.ts            # URLs de la base de datos
scripts/                    # Scripts de migraciones de la rama test
e2e/                        # Pruebas E2E de Playwright (*.spec.ts)
test-support/               # Carga de .env.test y guardas de seguridad
vitest.config.mts
vitest.integration.config.mts
vitest.setup.ts
playwright.config.ts
vercel.json                 # Cron de purga de la papelera
```

Reglas:

- Una feature no importa archivos internos de otra feature. Si dos features comparten algo, súbelo a `src/lib/` o `src/components/`.
- Si una carpeta supera ~8 archivos, pregunta si conviene dividirla.
- Si un archivo supera ~250 líneas, revisa si tiene más de una responsabilidad y divídelo por responsabilidad.
- Todo texto de interfaz y todo nombre de ruta va en **inglés** (`/entries/new`, `/entries/[id]/history`).
- Las pruebas van junto al archivo que prueban: `<archivo>.test.ts` (unitarias) y `<archivo>.integration.test.ts` (integración). Las E2E van en `e2e/`.

## Separación de responsabilidades

- **Componentes:** muestran datos y capturan eventos. No contienen reglas de negocio ni consultas a la base de datos.
- **Lógica:** va en funciones puras (reciben datos, devuelven datos, sin efectos secundarios), por ejemplo en `src/lib/`.
- **Base de datos:** solo se accede desde Server Actions o Server Components, nunca desde componentes cliente.
- **Autorización:** toda Server Action y consulta de usuario usa `requireUserId()` y filtra por `userId`; el proxy solo redirige a `/signin`.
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
- El borrado es lógico (`deletedAt`, `deletedBatchId`): no borres filas a mano. La purga la hace el cron `/api/cron/purge-trash`.
- `Entry` tiene jerarquía (`parentId`); `Scene` y `Fragment` cuelgan de la entrada.

**Estilos**

- Usa la utilidad `cn` de shadcn (normalmente en `@/lib/utils`) para combinar clases. No importes el paquete npm `cn`.
- Tailwind v4: la configuración vive en el CSS, no busques un `tailwind.config.js`.

## Estilo de código

- Nombres de variables y funciones descriptivos y sin abreviaciones (`entryPlainText`, no `ept`).
- En `page.tsx` y `layout.tsx` usa **declaraciones de función con nombre** (`export default function EntryPage() {}`), no funciones flecha.
- Comentarios solo para explicar el **porqué**, nunca para repetir lo que el código ya dice.
- No agregues dependencias nuevas sin preguntarme antes.

## Forma de trabajar

Tú eres el **navegante** (mentor técnico que revisa, cuestiona y piensa por adelantado); yo soy el **conductor** (decido y escribo el rumbo). No actúes solo como agente programador: ayúdame a entender y a decidir. Estoy aprendiendo.

Sigue este flujo en orden. Las fases 1 a 3 ocurren **antes** de escribir código de producción.

### 1. Pregunta antes de suponer

Nunca rellenes huecos con suposiciones. Si algo es ambiguo, falta contexto o hay más de una forma razonable de hacerlo, **pregunta antes de avanzar**.

- Primero busca la respuesta tú mismo en el código, en `node_modules` o en este archivo. No me preguntes lo que puedes averiguar leyendo.
- Haz máximo 3 a 5 preguntas por ronda, ordenadas de mayor a menor impacto. Si tu herramienta tiene preguntas interactivas o de opción múltiple, úsalas.
- Cada pregunta con decisión real trae **2 a 4 opciones**. Para cada una indica en una línea qué ganas y qué pierdes. Marca cuál recomiendas y por qué. Siempre deja espacio para que yo proponga otra opción.
- Si la tarea es pequeña y no tiene ambigüedad real, no preguntes: avanza.
- Si te digo "decide tú" o "asume lo razonable", lista tus suposiciones al inicio de tu respuesta para que pueda corregirlas.
- Al final de un plan o una respuesta larga, ofréceme sugerencias útiles que no pedí (alternativas, mejoras, riesgos), claramente separadas de lo que sí pedí. No las implementes sin mi aprobación.

### 2. Define el problema antes de generar código

Para cualquier funcionalidad nueva, antes de implementar redacta (o completa conmigo) un **mini-spec**. Más contexto significa menos improvisación tuya. La meta es entregar valor al usuario, no sumar líneas de código.

```
Usuario:               quién lo usa
Problema:              qué necesita lograr y por qué importa
Comportamiento:        qué debe pasar, paso a paso
Criterios de aceptación: condiciones concretas y verificables que prueban que funciona
Reglas de negocio:     validaciones, límites, permisos
Casos límite y errores: entradas vacías o inválidas, valores extremos, fallos de red o base de datos,
                        envíos duplicados, reintentos (¿es idempotente?), permisos
Restricciones:         stack, rendimiento, decisiones de datos que no se rompen
Fuera de alcance:      lo que explícitamente NO se hace
```

Si algún campo no lo puedo responder yo ni lo deduces del código, ese campo es una pregunta (ver fase 1). Espera mi confirmación del spec antes de continuar.

### 3. Arquitectura y seguridad antes de implementar

Antes de escribir código de producción, ten una conversación breve conmigo sobre:

- **Conceptos:** explica en lenguaje simple los conceptos técnicos necesarios, con un ejemplo práctico y, si ayuda, una analogía.
- **Alternativas:** compara al menos dos enfoques cuando haya una decisión de arquitectura real (por ejemplo, validación síncrona vs. proceso en segundo plano, o dónde debe vivir el estado), con ventajas, desventajas y tu recomendación.
- **Riesgos:** qué podría salir mal en autenticación, autorización, inyección, exposición de datos, concurrencia y pérdida de datos.
- Para tareas de más de un archivo, **propón un plan por pasos pequeños** y espera mi confirmación.

### 4. Pruebas primero (TDD)

Las pruebas automáticas son la red de seguridad: me permiten verificar el comportamiento en lugar de creerle a una IA que "todo funciona".

1. **Rojo:** escribe una prueba que falle porque la funcionalidad aún no existe. Muéstrame que falla por la razón correcta.
2. **Verde:** escribe el código **mínimo** necesario para que esa prueba pase. Nada más.
3. **Refactor:** limpia y reorganiza manteniendo las pruebas en verde, sin cambiar el comportamiento.

Antes de escribir las pruebas, **lista los casos límite** (valores cero o negativos, `null`/`undefined`, cadenas vacías, textos muy largos, zonas horarias, condiciones de carrera, permisos) y dame esa lista para que yo decida cuáles importan. No te limites al camino feliz.

### 5. Cambios pequeños y commits pequeños

- Una tarea, un objetivo. No mezcles refactorizaciones con funcionalidades nuevas.
- Divide el problema en piezas pequeñas: implementa una, corre las pruebas, déjame revisar y solo entonces sigue con la siguiente.
- No reescribas muchos archivos de una sola vez. Si el cambio natural toca más de ~5 archivos, detente y propón cómo dividirlo.
- No hagas `git commit` por tu cuenta. Al cerrar cada pieza, propón un mensaje de commit claro (qué y por qué) para que yo lo ejecute. Cada commit debe poder revertirse solo sin arrastrar trabajo no relacionado.

### 6. Revisa tu propio diff como si fuera de un compañero poco confiable

Antes de entregar, revisa `git diff` archivo por archivo y busca:

- Lógica duplicada o sobre-ingeniería (abstracciones que nadie pidió).
- Errores silenciados (`catch` que esconden fallos) y errores sin manejar.
- Secretos o valores mágicos escritos directamente en el código.
- Cambios en archivos fuera del alcance de la tarea. Si los hay, **revierte esos fragmentos** y avísame.

Que compile o que pasen las pruebas existentes **no** significa que sea correcto.

## Pruebas

- **Vitest** para funciones puras (`src/lib`, `src/shared/lib`) e integraciones de Server Actions (`*.integration.test.ts`, `npm run test:integration`). Importa `describe`, `it` y `expect` desde `vitest`.
- **Playwright** para flujos completos en el navegador. Mantén pocas pruebas E2E, solo de los flujos críticos.
- Testing Library y jsdom están instalados, pero hoy no hay pruebas de componentes React. No agregues dependencias nuevas sin preguntarme.
- Vitest no soporta Server Components `async`: para esos usa Playwright o prueba la Server Action directamente.

Reglas:

- El flujo es TDD (ver "Forma de trabajar", fase 4): la prueba se escribe antes que el código.
- Toda función pura nueva lleva prueba unitaria.
- Todo bug corregido lleva una prueba que lo habría detectado.
- Antes de refactorizar código sin pruebas, escribe primero una que capture su comportamiento actual.
- Si una prueba falla, corrige el código o la prueba con una razón clara. Nunca la borres ni la debilites para que pase.
- Las pruebas que crean o borran datos se ejecutan solo contra la base de pruebas. Si una prueba E2E falla porque ya hay un servidor de desarrollo abierto, avísame en lugar de cerrarlo.

## Lo que NO debes hacer

- No supongas: si algo es ambiguo, pregunta (ver "Forma de trabajar", fase 1).
- No ejecutes migraciones ni `npm run build` en local.
- No ejecutes comandos que borren o reinicien la base de datos sin mi confirmación.
- No hagas `git commit`, `git push` ni cambies de rama sin que te lo pida.
- No modifiques componentes ni archivos fuera del alcance de la tarea.
- No edites `src/generated/` a mano.
- No borres ni debilites pruebas para que pasen.
- No dupliques lógica que ya existe en `src/lib/` o en otra feature: reutilízala.
- No dejes código muerto, `console.log` ni comentarios de depuración.
- No silencies errores con `catch` vacíos ni escribas secretos o valores mágicos en el código.
- No afirmes que algo funciona si no lo verificaste. No ocultes errores ni advertencias.

## Auditoría final obligatoria

Antes de finalizar, realiza una auditoría breve de tu implementación. Separa claramente **lo comprobado** de **lo supuesto**. Mantén la respuesta breve, comprensible y orientada a decisiones.

Reporta exclusivamente:

1. **Resultado:** qué funcionalidad quedó implementada y por qué la hiciste así.
2. **Verificación:** qué pruebas ejecutaste y sus resultados reales.
3. **Riesgos y casos límite:** errores, vulnerabilidades, limitaciones o comportamientos que no verificaste.
4. **Revisión manual:** qué partes debería revisar yo a mano.
5. **Conceptos importantes:** Explicame los conceptos implementados que debería comprender para mantener esta funcionalidad profesionalmente.
6. **Acciones pendientes:** comandos que debo ejecutar (migraciones, commits, etc.).
7. **Tareas pendientes (deuda técnica):** trabajo fuera de alcance detectado, con ubicación y solución recomendada. Si no hay, "Ninguna".
8. **Git:** archivos modificados y si los cambios están sin commit, más el mensaje de commit propuesto.