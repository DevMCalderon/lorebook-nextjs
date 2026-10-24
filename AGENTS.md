<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Base de datos

- Los tests usan siempre la base de datos de pruebas (`.env.test`, rama `test` de Neon). Nunca apuntes tests a otra base.
- Nunca ejecutes `prisma migrate reset`, `prisma db push --force-reset` ni comandos que borren datos sin pedirme confirmación.
- No leas, modifiques ni imprimas el contenido de `.env` ni `.env.test`.