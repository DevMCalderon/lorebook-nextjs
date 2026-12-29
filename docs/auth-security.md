# Autenticación y seguridad

Contexto para tocar auth, sesiones, proxy, rutas API, cron o manejo de secretos.
Lee también [database.md](database.md) si el cambio toca consultas o entornos.

## Sesión y autorización

- Inicio de sesión con Google mediante Auth.js (NextAuth v5) y sesiones en base
  de datos con `@auth/prisma-adapter`.
- Toda Server Action y toda consulta de usuario llama a `requireUserId()` y
  filtra por `userId`. Nunca confíes en un `userId` enviado por el cliente.
- `requireUserId()` vive en `src/lib/require-user-id.ts`, cachea `auth()` por
  petición y redirige a `/signin` si no hay sesión.
- `src/proxy.ts` es solo una redirección temprana a `/signin`; **la autorización
  real va en Server Actions y consultas**. Su matcher excluye `/api`, `/signin`
  y estáticos de forma intencional.
- Comprueba la propiedad del recurso antes de actualizar, borrar o restaurar
  (evita IDOR).
- Cualquier posible bypass de autenticación o autorización es crítico.

## Rutas API

- `/api/cron/purge-trash` no tiene sesión de usuario. En producción exige
  `Authorization: Bearer $CRON_SECRET`; si `CRON_SECRET` falta responde 500 y no
  purga, y si el header no coincide responde 401. En desarrollo local, sin
  secreto, acepta peticiones sin autenticación. Purga la papelera vencida de
  todos los usuarios mediante `purgeExpiredTrash()`.
- `/api/test-session` es exclusivo de Playwright: solo se habilita si
  `NODE_ENV !== "production"` y `E2E_TEST_MODE === "1"`, y solo acepta usuarios
  de `E2E_TEST_USER_IDS`. En cualquier otro caso responde 404.
- Las rutas de datos (por ejemplo `/api/entries/[id]/sync`) deben exigir
  sesión, validar parámetros/body y comprobar la propiedad de la entrada.
- Valida toda entrada externa con Zod y maneja JSON mal formado o promesas
  rechazadas sin filtrar secretos, stack traces ni detalles internos.

## Redirecciones y secretos

- Para redirigir usa `getSafeRedirectPath()` de `src/lib/safe-redirect.ts`:
  solo acepta rutas internas y rechaza URLs absolutas, protocol-relative
  (`//...`) y barras invertidas. No permitas redirecciones abiertas mediante
  `callbackUrl`.
- No leas, imprimas ni registres el contenido de `.env`, `.env.test` ni
  secretos (`AUTH_SECRET`, `CRON_SECRET`, credenciales de base de datos).
- No expongas tokens ni detalles internos en errores o logs.
- Si tocas auth, validación de entrada o migraciones, haz una revisión de
  seguridad explícita en el plan y en el PR.
- Una lección confirmada sobre este tema debe reflejarse en
  [coderabbit-learnings.md](coderabbit-learnings.md).
