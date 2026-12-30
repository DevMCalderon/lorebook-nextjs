// Valida que los enlaces relativos de docs/ existan y que docs/README.md
// enlace todos los documentos Markdown. Usa solo módulos nativos de Node.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const README_FILE_NAME = "README.md";
const INLINE_LINK_PATTERN =
  /!?\[[^\]]*\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
const REFERENCE_LINK_PATTERN = /^\s*\[[^\]]+\]:\s*(\S+)/gm;
const EXTERNAL_OR_ABSOLUTE_LINK_PATTERN = /^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i;

function normalizeSlashes(filePath) {
  return filePath.replaceAll("\\", "/");
}

function formatDocumentPath(docsDirectory, filePath) {
  return `docs/${normalizeSlashes(relative(docsDirectory, filePath))}`;
}

function isMarkdownFile(filePath) {
  return filePath.toLowerCase().endsWith(".md");
}

function listMarkdownFiles(directory) {
  const markdownFiles = [];
  const entries = readdirSync(directory, { withFileTypes: true }).sort(
    (firstEntry, secondEntry) => {
      if (firstEntry.name < secondEntry.name) return -1;
      if (firstEntry.name > secondEntry.name) return 1;
      return 0;
    },
  );

  for (const entry of entries) {
    const entryPath = join(directory, entry.name);

    if (entry.isDirectory()) {
      markdownFiles.push(...listMarkdownFiles(entryPath));
    } else if (entry.isFile() && isMarkdownFile(entry.name)) {
      markdownFiles.push(entryPath);
    }
  }

  return markdownFiles;
}

/**
 * Reemplaza por espacios el contenido de bloques de código y código inline para
 * no interpretar como enlaces los ejemplos escritos dentro de Markdown.
 */
export function stripMarkdownCode(markdown) {
  const lines = markdown.split("\n");
  let openFence = null;

  const strippedLines = lines.map((line) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);

    if (fenceMatch) {
      const markerCharacter = fenceMatch[1][0];
      const markerLength = fenceMatch[1].length;

      if (openFence === null) {
        openFence = { character: markerCharacter, length: markerLength };
        return "";
      }

      const isClosingFence =
        fenceMatch[2].trim() === "" &&
        markerCharacter === openFence.character &&
        markerLength >= openFence.length;

      if (isClosingFence) {
        openFence = null;
        return "";
      }
    }

    if (openFence !== null) {
      return "";
    }

    return line.replace(/`[^`\n]*`/g, (code) => " ".repeat(code.length));
  });

  return strippedLines.join("\n");
}

/**
 * Devuelve los destinos de enlaces inline y de referencia junto a su línea.
 * No pretende cubrir todo CommonMark; basta para la documentación del repo.
 */
export function extractMarkdownLinks(markdown) {
  const markdownWithoutCode = stripMarkdownCode(markdown);
  const links = [];

  const addLink = (rawTarget, index) => {
    const line = markdownWithoutCode.slice(0, index).split("\n").length;
    links.push({ target: rawTarget.replace(/^<|>$/g, ""), line });
  };

  for (const match of markdownWithoutCode.matchAll(INLINE_LINK_PATTERN)) {
    addLink(match[1], match.index ?? 0);
  }

  for (const match of markdownWithoutCode.matchAll(REFERENCE_LINK_PATTERN)) {
    addLink(match[1], match.index ?? 0);
  }

  return links;
}

function normalizeRelativeMarkdownTarget(target) {
  let rawTarget = target.trim();

  if (rawTarget.startsWith("<") && rawTarget.endsWith(">")) {
    rawTarget = rawTarget.slice(1, -1);
  }

  if (!rawTarget || rawTarget.startsWith("#")) {
    return null;
  }

  if (EXTERNAL_OR_ABSOLUTE_LINK_PATTERN.test(rawTarget)) {
    return null;
  }

  const hashIndex = rawTarget.indexOf("#");
  const withoutHash =
    hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf("?");
  const pathPart =
    queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);

  if (!pathPart || !isMarkdownFile(pathPart)) {
    return null;
  }

  try {
    return decodeURIComponent(pathPart);
  } catch {
    return pathPart;
  }
}

/**
 * Revisa los enlaces relativos a .md de todos los documentos y la cobertura
 * del índice. Devuelve errores legibles y contadores para el resumen del CLI.
 */
export function checkDocumentation(docsDirectory) {
  const errors = [];
  let checkedFiles = 0;
  let checkedLinks = 0;

  if (!existsSync(docsDirectory) || !statSync(docsDirectory).isDirectory()) {
    return {
      errors: ["No existe la carpeta docs"],
      checkedFiles,
      checkedLinks,
    };
  }

  const readmePath = join(docsDirectory, README_FILE_NAME);
  const hasReadme = existsSync(readmePath);
  const resolvedReadmePath = resolve(readmePath);
  const markdownFiles = listMarkdownFiles(docsDirectory);
  const readmeLinkedFiles = new Set();
  checkedFiles = markdownFiles.length;

  if (!hasReadme) {
    errors.push("Falta docs/README.md");
  }

  for (const filePath of markdownFiles) {
    const content = readFileSync(filePath, "utf8");
    const sourcePath = formatDocumentPath(docsDirectory, filePath);

    for (const link of extractMarkdownLinks(content)) {
      const relativeTarget = normalizeRelativeMarkdownTarget(link.target);

      if (relativeTarget === null) {
        continue;
      }

      checkedLinks += 1;
      const resolvedTarget = resolve(dirname(filePath), relativeTarget);

      if (
        !existsSync(resolvedTarget) ||
        !statSync(resolvedTarget).isFile()
      ) {
        errors.push(
          `${sourcePath}:${link.line}: enlace roto -> ${link.target}`,
        );
        continue;
      }

      if (resolve(filePath) === resolvedReadmePath) {
        const targetRelativeToDocs = normalizeSlashes(
          relative(docsDirectory, resolvedTarget),
        );

        if (
          targetRelativeToDocs !== README_FILE_NAME &&
          !targetRelativeToDocs.startsWith("../") &&
          targetRelativeToDocs !== ".."
        ) {
          readmeLinkedFiles.add(targetRelativeToDocs);
        }
      }
    }
  }

  if (hasReadme) {
    for (const filePath of markdownFiles) {
      const relativeToDocs = normalizeSlashes(
        relative(docsDirectory, filePath),
      );

      if (relativeToDocs === README_FILE_NAME) {
        continue;
      }

      if (!readmeLinkedFiles.has(relativeToDocs)) {
        errors.push(
          `${formatDocumentPath(docsDirectory, filePath)}: no está enlazado desde docs/README.md`,
        );
      }
    }
  }

  return { errors, checkedFiles, checkedLinks };
}

function runCli() {
  const docsDirectory = fileURLToPath(new URL("../docs", import.meta.url));
  const result = checkDocumentation(docsDirectory);

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    console.error(
      `\nDocumentación con ${result.errors.length} problema(s).`,
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    `Documentación OK: ${result.checkedFiles} archivos y ${result.checkedLinks} enlaces relativos verificados.`,
  );
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli();
}
