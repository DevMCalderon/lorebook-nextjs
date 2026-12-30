# Documentación de contexto — Lorebook

Índice de la documentación modular para agentes y revisores. Lee solo los
documentos relevantes para tu tarea; no hace falta cargar todo.

| Si vas a... | Lee primero |
| --- | --- |
| Tocar estructura, componentes, Next.js, React, Base UI, BlockNote o estilos | [architecture.md](architecture.md) |
| Tocar Prisma, esquema, consultas, datos, entornos o migraciones | [database.md](database.md) |
| Tocar auth, sesión, proxy, cron, APIs o secretos | [auth-security.md](auth-security.md) |
| Tocar editor, autosave, versiones, colaboración Yjs o presencia | [collaboration-editor.md](collaboration-editor.md) |
| Escribir o cambiar pruebas | [testing.md](testing.md) |
| Revisar reglas confirmadas de CodeRabbit | [coderabbit-learnings.md](coderabbit-learnings.md) |

## Cómo mantener esta documentación

- Extrae las reglas del código y de `AGENTS.md`; no documentes suposiciones.
- Al terminar una funcionalidad o cambiar una regla de negocio, actualiza el
  documento temático afectado en el mismo PR.
- Si añades un documento nuevo, enlázalo en este índice y en la sección
  "Documentación modular" de `AGENTS.md`.
- `npm run docs:check` (también en CI) valida que los enlaces relativos existan
  y que todo documento esté enlazado desde este índice.
- Mantén los documentos cortos y enfocados; si uno crece demasiado, divídelo
  por tema.
- `AGENTS.md` contiene el proceso de trabajo y las reglas no negociables; los
  detalles de dominio viven aquí.
