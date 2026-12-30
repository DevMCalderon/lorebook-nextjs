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
    writeFileSync(filePath, content);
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
      "README.md": "# Índice\n\n- [Arquitectura](architecture.md)\n- [Guía](guide/setup.md)\n",
      "architecture.md": "Ver [guía](guide/setup.md#inicio) y [índice](./README.md).\n",
      "guide/setup.md": "Volver a [arquitectura](../architecture.md).\n",
    });

    expect(checkDocumentation(docsDirectory)).toEqual([]);
  });

  it("reporta enlaces rotos y documentos huérfanos", () => {
    const docsDirectory = createDocsDirectory({
      "README.md": "# Índice\n\n- [Uno](one.md)\n",
      "one.md": "Ver [roto](missing.md).\n",
      "two.md": "# Dos\n",
    });

    expect(checkDocumentation(docsDirectory)).toEqual([
      "docs/one.md: enlace roto -> missing.md",
      "docs/two.md: no está enlazado desde docs/README.md",
    ]);
  });

  it("ignora ejemplos en código, URLs externas, anclas y archivos no Markdown", () => {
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
        "```markdown",
        "[Roto](missing.md)",
        "```",
        "",
        "Inline: `[Roto](missing.md)`.",
      ].join("\n"),
      "one.md": "~~~\n[Roto](missing.md)\n~~~\n",
      "diagram.png": "no es markdown",
    });

    expect(checkDocumentation(docsDirectory)).toEqual([]);
  });

  it("falla si falta README.md", () => {
    const docsDirectory = createDocsDirectory({ "one.md": "# Uno\n" });

    expect(checkDocumentation(docsDirectory)).toEqual([
      "Falta docs/README.md",
    ]);
  });
});
