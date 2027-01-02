# Pruebas y calidad

Contexto para escribir o cambiar pruebas y para verificar un cambio antes de
darlo por terminado.

## Comandos

- `npm run test` — pruebas unitarias y de integración con Vitest (se ejecuta una
  vez y termina). **Nunca** ejecutes `npm run test:watch` ni `npx vitest` sin
  `run`: se quedan esperando y nunca terminan.
- `npm run test:integration` — integración de Server Actions contra la base de
  pruebas.
- `npm run test:e2e` — pruebas E2E con Playwright; levanta su servidor en el
  puerto 3100 contra la base de pruebas.
- `npm run lint` — ESLint.
- `npm run docs:check` — valida que los enlaces relativos de `docs/` existan y
  que `docs/README.md` enlace todos los documentos Markdown. Solo usa Node, sin
  red ni IA.
- `npm run typegen` — genera tipos de rutas de Next; necesario en un clon
  limpio antes de `tsc`.
- `npx tsc --noEmit` — revisión de tipos.
- `npx next build` — verifica que compila. **Nunca** uses `npm run build` en
  local (aplica migraciones reales).
- `npm run db:test:status` y `npm run db:test:migrate` — estado y migraciones de
  la rama `test` (ver [database.md](database.md)).
- Antes de dar una tarea por terminada: `npm run lint`, `npm run typegen`,
  `npx tsc --noEmit` y `npm run test` en verde. Ejecuta `npm run test:e2e` solo
  cuando la tarea toque un flujo cubierto, porque es más lento.
- Si una E2E falla porque hay un servidor de desarrollo abierto, avisa en lugar
  de cerrarlo.

## Estrategia

- **TDD:** rojo (falla por la razón correcta) → verde (código mínimo) → refactor
  (sin cambiar comportamiento). Antes de escribir pruebas, lista casos límite
  (vacío, `null`, extremos, concurrencia, permisos) y resuélvelos; pregunta solo
  si cambian el comportamiento esperado o si el riesgo es rojo.
- **Vitest** para funciones puras (`src/lib`, `src/shared/lib`) e integraciones
  (`*.integration.test.ts`); importa `describe`, `it` y `expect` desde `vitest`.
- Las pruebas de componentes usan Testing Library/jsdom. Los flujos críticos se
  cubren con **Playwright** (pocas E2E, pero claras).
- Las reglas estructurales del editor (por ejemplo, no remontar BlockNote al
  cambiar controles o estados) se cubren con pruebas de componente como
  `src/components/entry-editor/frame.test.tsx`.
- Server Components `async`: usa Playwright o prueba la Server Action
  directamente.
- Toda función nueva de lógica (`src/lib`, `src/shared/lib`) o Server Action
  lleva su test Vitest con casos borde. Componentes y flujos se cubren con
  pruebas de componente/E2E. Todo bug corregido lleva una prueba que lo habría
  detectado.
- Antes de refactorizar sin pruebas, escribe una que capture el comportamiento
  actual. Si una prueba falla, corrige código o prueba con una razón clara;
  nunca la borres ni la debilites para que pase.
- No agregues dependencias de testing sin preguntar antes.

## Base de pruebas y guardas

- Los tests usan siempre la base de pruebas (`.env.test`, rama `test`). Nunca
  apuntes pruebas a `.env`, `dev` o `main`.
- Las pruebas que crean o borran datos usan solo la base de pruebas.
- No modifiques `vitest.setup.ts` ni `test-support/loadTestEnvironment.ts`:
  abortan si falta `.env.test` o si sus URLs coinciden con las de `.env`.
- Nunca sugieras `prisma migrate reset`, `prisma db push --force-reset` ni
  comandos destructivos sin confirmación.
- CI (`.github/workflows/ci.yml`) ejecuta `docs:check`, `lint`, `typegen`,
  `typecheck` y `npm test` en el job `verify`, y un escaneo de secretos con
  Semgrep en `security`.
