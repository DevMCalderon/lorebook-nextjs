// Valida enlaces relativos .md de docs/ y que README.md enlace todos los documentos.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const toPosix = (filePath) => filePath.replaceAll("\\", "/");
const isMarkdown = (filePath) => /\.md$/i.test(filePath);
const listMarkdownFiles = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) return listMarkdownFiles(entryPath);
    return entry.isFile() && isMarkdown(entry.name) ? [entryPath] : [];
  });
const extractLinks = (markdown) => {
  const withoutCode = markdown
    .replace(/^([`~]{3,})[^\n]*\n[\s\S]*?^\1\s*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
  return [...withoutCode.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)]
    .map((match) => match[1].replace(/^<|>$/g, "").split(/[?#]/)[0])
    .filter((target) => target && isMarkdown(target) && !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(target));
};

export function checkDocumentation(docsDirectory) {
  if (!existsSync(docsDirectory) || !statSync(docsDirectory).isDirectory()) return ["No existe la carpeta docs"];
  const readmePath = resolve(docsDirectory, "README.md");
  const files = listMarkdownFiles(docsDirectory).sort();
  const linkedFromReadme = new Set();
  const errors = [];
  if (!existsSync(readmePath)) errors.push("Falta docs/README.md");

  for (const filePath of files) {
    const source = `docs/${toPosix(relative(docsDirectory, filePath))}`;
    for (const target of extractLinks(readFileSync(filePath, "utf8"))) {
      const targetPath = resolve(dirname(filePath), target);
      if (!existsSync(targetPath) || !statSync(targetPath).isFile()) {
        errors.push(`${source}: enlace roto -> ${target}`);
      } else if (resolve(filePath) === readmePath) {
        const linkedPath = toPosix(relative(docsDirectory, targetPath));
        if (!linkedPath.startsWith("../")) linkedFromReadme.add(linkedPath);
      }
    }
  }

  if (existsSync(readmePath)) {
    for (const filePath of files) {
      const relativePath = toPosix(relative(docsDirectory, filePath));
      if (relativePath !== "README.md" && !linkedFromReadme.has(relativePath)) {
        errors.push(`docs/${relativePath}: no está enlazado desde docs/README.md`);
      }
    }
  }
  return errors;
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMainModule) {
  const docsDirectory = fileURLToPath(new URL("../docs", import.meta.url));
  const errors = checkDocumentation(docsDirectory);
  for (const error of errors) console.error(error);
  if (errors.length > 0) process.exitCode = 1;
  else console.log("Documentación OK.");
}
