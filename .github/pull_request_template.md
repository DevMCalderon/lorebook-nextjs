## ¿Qué cambia y por qué?

## Nivel de riesgo
- Bajo (estilos, textos, componente UI aislado)
- Alto (auth, base de datos, estado global, pagos)

## Antes de hacer merge
- [ ] CI en verde (`verify` y `security`)
- [ ] Leí los comentarios del bot y respondí o corregí cada uno
- [ ] Probé el cambio manualmente
- [ ] Si el riesgo es alto: revisé línea por línea el código de producción sensible del diff (sin contar pruebas, lockfiles ni archivos generados)
- [ ] Si toqué `prisma/schema.prisma`: avisé de la migración y de que la rama `test` necesita `npm run db:test:migrate`
- [ ] No incluí `.env` ni `.env.test` en el PR (configurarlos en local es parte del setup)
- [ ] `npm run lint`, `npm run typegen`, `npx tsc --noEmit` y `npm test` en local
- [ ] Si cambié comportamiento o reglas de negocio, actualicé los documentos de `docs/` afectados (o indiqué por qué no aplica)
