// Entrega a las pruebas E2E un cliente de PostgreSQL ya conectado, validando
// antes DATABASE_URL (cargada por loadTestEnvironment) con Zod.
import { Client } from "pg";
import { z } from "zod";

const databaseUrlSchema = z
  .url()
  .refine(
    (value) =>
      value.startsWith("postgres://") || value.startsWith("postgresql://"),
    { message: "Debe ser una URL de PostgreSQL." },
  );

export function getTestDatabaseUrl(): string {
  const result = databaseUrlSchema.safeParse(process.env.DATABASE_URL);

  if (!result.success) {
    throw new Error(
      `DATABASE_URL en .env.test no es válida: ${result.error.issues[0]?.message ?? "formato desconocido"}`,
    );
  }

  return result.data;
}

export async function connectTestDatabase(): Promise<Client> {
  const client = new Client({ connectionString: getTestDatabaseUrl() });
  await client.connect();
  return client;
}
