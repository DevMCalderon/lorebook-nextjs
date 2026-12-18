// Bloques de la sección nueva que se inserta al inicio de una entry:
// un heading nivel 4 sin título (solo conserva su prefijo markdown) y el
// párrafo vacío donde se escribe el contenido de esa sección.
import type { PartialBlock } from "@blocknote/core";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import { getHeadingPrefix } from "@/lib/heading-prefix";

export const NEW_SECTION_HEADING_LEVEL = 4;

export type EntryPartialBlock = PartialBlock<
  typeof entryEditorSchema.blockSchema,
  typeof entryEditorSchema.inlineContentSchema,
  typeof entryEditorSchema.styleSchema
>;

export function createNewSectionBlocks(): EntryPartialBlock[] {
  return [
    {
      type: "heading",
      props: { level: NEW_SECTION_HEADING_LEVEL },
      // El prefijo forma parte del texto del heading en este proyecto; usar
      // getHeadingPrefix evita duplicar el literal "#### ".
      content: getHeadingPrefix(NEW_SECTION_HEADING_LEVEL),
    },
    {
      type: "paragraph",
      content: "",
    },
  ];
}
