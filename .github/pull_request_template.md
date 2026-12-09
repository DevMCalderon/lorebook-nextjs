## ¿Qué cambia y por qué?

## Nivel de riesgo
- [ ] Bajo (estilos, textos, componente UI aislado)
- [ ] Alto (auth, base de datos, estado global, pagos)

## Antes de hacer merge
- [ ] CI en verde (`verify` y `security`)
- [ ] Leí los comentarios del bot y respondí o corregí cada uno
- [ ] Probé el cambio manualmente
- [ ] Si el riesgo es alto: leí cada línea del diff
- [ ] Si toqué `prisma/schema.prisma`: avisé de la migración y de que la rama `test` necesita `npm run db:test:migrate`
- [ ] No toqué `.env` ni `.env.test`
- [ ] `npm run lint`, `npx tsc --noEmit` y `npm test` en local
