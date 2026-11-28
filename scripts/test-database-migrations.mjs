import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parse } from "dotenv";
import { resolveTestDatabaseEnvironment } from "./test-database-environment.mjs";

const supportedCommands = new Set(["status", "deploy"]);
const requestedCommand = process.argv[2] ?? "status";

function readEnvironmentFile(filePath) {
  return existsSync(filePath) ? parse(readFileSync(filePath)) : {};
}

function main() {
  if (!supportedCommands.has(requestedCommand)) {
    console.error(
      `Comando no soportado: "${requestedCommand}". Usa "status" o "deploy".`,
    );
    process.exitCode = 1;
    return;
  }

  if (!existsSync(".env.test")) {
    console.error(
      "No existe .env.test. Sin ese archivo no hay forma de saber a qué rama migrar, así que no se hace nada.",
    );
    process.exitCode = 1;
    return;
  }

  let testDatabaseVariables;

  try {
    testDatabaseVariables = resolveTestDatabaseEnvironment({
      testVariables: parse(readFileSync(".env.test")),
      developmentVariables: readEnvironmentFile(".env"),
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }

  const require = createRequire(import.meta.url);
  const prismaManifestPath = require.resolve("prisma/package.json");
  const prismaManifest = JSON.parse(readFileSync(prismaManifestPath, "utf8"));
  const prismaBinary =
    typeof prismaManifest.bin === "string"
      ? prismaManifest.bin
      : prismaManifest.bin.prisma;
  const prismaCliPath = join(dirname(prismaManifestPath), prismaBinary);

  console.log(
    `Ejecutando prisma migrate ${requestedCommand} con la conexión de .env.test...`,
  );

  // Las variables de .env.test van después de process.env para que ganen
  // siempre, aunque la terminal ya tenga un DATABASE_URL exportado.
  const prismaResult = spawnSync(
    process.execPath,
    [prismaCliPath, "migrate", requestedCommand],
    {
      stdio: "inherit",
      env: { ...process.env, ...testDatabaseVariables },
    },
  );

  if (prismaResult.error) {
    console.error(`No se pudo ejecutar Prisma: ${prismaResult.error.message}`);
    process.exitCode = 1;
    return;
  }

  process.exitCode = prismaResult.status ?? 1;
}

main();
