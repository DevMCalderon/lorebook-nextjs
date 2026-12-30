import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDocumentation } from "./check-docs.mjs";

let temporaryDirectories = [];

function createDocsDirectory(files) {
  const rootDirectory = mkdtempSync(join(tmpdir(), "lorebook-docs-"));
  temporaryDirectories.push(rootDirectory);
  const docsDirectory = join(rootDirectory, "docs");
  mkdirSync(docsDirectory, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = join(docsDirectory, ...relativePath.split("/"));
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, "utf8");
  }

  return docsDirectory;
}

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

describe("checkDocumentation", () => {
  it("acepta documentos enlazados desde el índice y enlaces relativos válidos", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": [
        "# Índice",
        "",
        "- [Arquitectura](architecture.md)",
        "- [Guía](guide/setup.md)",
        "- [Externo](https://example.com/docs.md)",
        "",
      ].join("\n"),
      "architecture.md": [
        "# Arquitectura",
        "",
        "Ver [guía](guide/setup.md#inicio) y [índice](./README.md).",
        "",
      ].join("\n"),
      "guide/setup.md": "Volver a [arquitectura](../architecture.md).\n",
    });

    expect(checkDocumentation(docsDirectory)).toEqual({
      errors: [],
      checkedFiles: 3,
      checkedLinks: 5,
    });
  });

  it("reporta enlaces relativos rotos con archivo y línea", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": "# Índice\n\n- [Arquitectura](architecture.md)\n",
      "architecture.md": "# Arquitectura\n\nVer [guía](missing.md).\n",
    });

    const result = checkDocumentation(docsDirectory);

    expect(result.errors).toEqual([
      "docs/architecture.md:3: enlace roto -> missing.md",
    ]);
  });

  it("reporta documentos que no están enlazados desde README.md", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": "# Índice\n\n- [Uno](one.md)\n",
      "one.md": "# Uno\n",
      "two.md": "# Dos\n",
      "guide/three.md": "# Tres\n",
    });

    expect(checkDocumentation(docsDirectory).errors).toEqual([
      "docs/guide/three.md: no está enlazado desde docs/README.md",
      "docs/two.md: no está enlazado desde docs/README.md",
    ]);
  });

  it("ignora enlaces dentro de bloques de código y código inline", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": [
        "# Índice",
        "",
        "- [Uno](one.md)",
        "",
        "```markdown",
        "[Roto](missing.md)",
        "```",
        "",
        "Ejemplo inline: `[Roto](missing.md)`.",
        "",
      ].join("\n"),
      "one.md": [
        "# Uno",
        "",
        "~~~",
        "[Roto](missing.md)",
        "~~~",
        "",
      ].join("\n"),
    });

    expect(checkDocumentation(docsDirectory)).toEqual({
      errors: [],
      checkedFiles: 2,
      checkedLinks: 1,
    });
  });

  it("ignora URLs externas, anclas puras y archivos que no son Markdown", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": [
        "# Índice",
        "",
        "- [Uno](one.md)",
        "- [Externo](https://example.com/guide.md)",
        "- [Correo](mailto:docs@example.com)",
        "- [Ancla](#indice)",
        "- [Imagen](diagram.png)",
        "",
      ].join("\n"),
      "one.md": "# Uno\n",
      "diagram.png": "no es markdown",
    });

    expect(checkDocumentation(docsDirectory)).toEqual({
      errors: [],
      checkedFiles: 2,
      checkedLinks: 1,
    });
  });

  it("valida enlaces de referencia e ignora ejemplos dentro de código inline", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": "# Índice\n\n- [Uno][uno]\n\n[uno]: one.md\n",
      "one.md": "# Uno\n\n`[Roto](missing.md)`\n",
    });

    expect(checkDocumentation(docsDirectory)).toEqual({
      errors: [],
      checkedFiles: 2,
      checkedLinks: 1,
    });
  });

  it("falla si falta README.md", () => {
    const docsDirectory = createDocsDirectory({
      "one.md": "# Uno\n",
    });

    expect(checkDocumentation(docsDirectory).errors).toEqual([
      "Falta docs/README.md",
    ]);
  });
});
