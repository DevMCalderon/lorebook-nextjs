import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

const requiredDatabaseVariableNames = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"];

function readEnvironmentFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) {
    return {};
  }

  return parse(readFileSync(filePath));
}

export function loadTestEnvironment(): void {
  const testEnvironmentVariables = readEnvironmentFile(".env.test");
  const developmentEnvironmentVariables = readEnvironmentFile(".env");

  for (const variableName of requiredDatabaseVariableNames) {
    const testValue = testEnvironmentVariables[variableName];

    if (!testValue) {
      throw new Error(
        `Falta ${variableName} en .env.test. Los tests no pueden arrancar sin la conexión a la rama de pruebas.`,
      );
    }

    if (testValue === developmentEnvironmentVariables[variableName]) {
      throw new Error(
        `${variableName} en .env.test es igual al de .env. Los tests deben usar la rama de pruebas, nunca la de desarrollo ni producción.`,
      );
    }
  }

  for (const [variableName, variableValue] of Object.entries(
    testEnvironmentVariables,
  )) {
    process.env[variableName] = variableValue;
  }
}
