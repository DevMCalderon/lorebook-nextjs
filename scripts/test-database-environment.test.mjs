import { describe, expect, it } from "vitest";
import { resolveTestDatabaseEnvironment } from "./test-database-environment.mjs";

const testVariables = {
  DATABASE_URL: "postgres://pooled.test/db",
  DATABASE_URL_UNPOOLED: "postgres://direct.test/db",
};

const developmentVariables = {
  DATABASE_URL: "postgres://pooled.dev/db",
  DATABASE_URL_UNPOOLED: "postgres://direct.dev/db",
};

describe("resolveTestDatabaseEnvironment", () => {
  it("devuelve las variables de .env.test cuando apuntan a otra base que .env", () => {
    expect(
      resolveTestDatabaseEnvironment({ testVariables, developmentVariables }),
    ).toEqual(testVariables);
  });

  it("falla si .env.test no define DATABASE_URL", () => {
    const incompleteTestVariables = { ...testVariables };
    delete incompleteTestVariables.DATABASE_URL;

    expect(() =>
      resolveTestDatabaseEnvironment({
        testVariables: incompleteTestVariables,
        developmentVariables,
      }),
    ).toThrow(/Falta DATABASE_URL en \.env\.test/);
  });

  it("falla si .env.test define DATABASE_URL vacía", () => {
    expect(() =>
      resolveTestDatabaseEnvironment({
        testVariables: { ...testVariables, DATABASE_URL: "" },
        developmentVariables,
      }),
    ).toThrow(/Falta DATABASE_URL en \.env\.test/);
  });

  it("falla si .env.test no define DATABASE_URL_UNPOOLED", () => {
    const incompleteTestVariables = { ...testVariables };
    delete incompleteTestVariables.DATABASE_URL_UNPOOLED;

    expect(() =>
      resolveTestDatabaseEnvironment({
        testVariables: incompleteTestVariables,
        developmentVariables,
      }),
    ).toThrow(/Falta DATABASE_URL_UNPOOLED en \.env\.test/);
  });

  it("falla si DATABASE_URL coincide con la de .env", () => {
    expect(() =>
      resolveTestDatabaseEnvironment({
        testVariables: {
          ...testVariables,
          DATABASE_URL: developmentVariables.DATABASE_URL,
        },
        developmentVariables,
      }),
    ).toThrow(/DATABASE_URL en \.env\.test es igual al de \.env/);
  });

  it("falla si DATABASE_URL_UNPOOLED coincide con la de .env", () => {
    expect(() =>
      resolveTestDatabaseEnvironment({
        testVariables: {
          ...testVariables,
          DATABASE_URL_UNPOOLED: developmentVariables.DATABASE_URL_UNPOOLED,
        },
        developmentVariables,
      }),
    ).toThrow(/DATABASE_URL_UNPOOLED en \.env\.test es igual al de \.env/);
  });

  it("permite que otras variables coincidan con .env", () => {
    expect(
      resolveTestDatabaseEnvironment({
        testVariables: { ...testVariables, AUTH_SECRET: "same-secret" },
        developmentVariables: { ...developmentVariables, AUTH_SECRET: "same-secret" },
      }),
    ).toEqual({ ...testVariables, AUTH_SECRET: "same-secret" });
  });

  it("no falla cuando .env no existe, porque no hay con qué comparar", () => {
    expect(
      resolveTestDatabaseEnvironment({ testVariables, developmentVariables: {} }),
    ).toEqual(testVariables);
  });
});
