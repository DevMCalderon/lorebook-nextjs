const requiredDatabaseVariableNames = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"];

/**
 * Valida que las variables de .env.test apunten a una base distinta a la de .env.
 *
 * Repite la guarda de `test-support/loadTestEnvironment.ts` a propósito: ese
 * archivo es TypeScript y lo consumen Vitest y Playwright, así que un script de
 * Node sin cargador de TS no puede importarlo. Si cambias una regla, cambia la
 * otra.
 *
 * @param {{ testVariables: Record<string, string>, developmentVariables: Record<string, string> }} environment
 * @returns {Record<string, string>} copia de las variables de .env.test ya validadas
 */
export function resolveTestDatabaseEnvironment({
  testVariables,
  developmentVariables,
}) {
  for (const variableName of requiredDatabaseVariableNames) {
    const testValue = testVariables[variableName];

    if (!testValue) {
      throw new Error(
        `Falta ${variableName} en .env.test. La migración no puede arrancar sin la conexión a la rama de pruebas.`,
      );
    }

    if (testValue === developmentVariables[variableName]) {
      throw new Error(
        `${variableName} en .env.test es igual al de .env. La migración debe usar la rama de pruebas, nunca la de desarrollo ni producción.`,
      );
    }
  }

  return { ...testVariables };
}
