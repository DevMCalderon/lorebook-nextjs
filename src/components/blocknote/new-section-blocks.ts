// Bloques de la sección nueva que se inserta al inicio de una entry:
// un heading del nivel elegido por el usuario, sin título (solo conserva su
// prefijo markdown), y el párrafo vacío donde se escribe el contenido.
import type { PartialBlock } from "@blocknote/core";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import { getHeadingPrefix } from "@/lib/heading-prefix";
import type { SectionHeadingLevel } from "@/lib/section-heading-levels";

export type EntryPartialBlock = PartialBlock<
  typeof entryEditorSchema.blockSchema,
  typeof entryEditorSchema.inlineContentSchema,
  typeof entryEditorSchema.styleSchema
>;

export function createNewSectionBlocks(
  level: SectionHeadingLevel,
): EntryPartialBlock[] {
  return [
    {
      type: "heading",
      props: { level },
      // El prefijo forma parte del texto del heading en este proyecto; usar
      // getHeadingPrefix evita duplicar los literales "# ", "## ", etc.
      content: getHeadingPrefix(level),
    },
    {
      type: "paragraph",
      content: "",
    },
  ];
}
