// Niveles de heading que el usuario puede elegir para la sección que se
// inserta al inicio de una entry, con la validación y etiquetas compartidas
// entre la interfaz y la Server Action.
import { z } from "zod";

export const SECTION_HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

export type SectionHeadingLevel = (typeof SECTION_HEADING_LEVELS)[number];

export const DEFAULT_SECTION_HEADING_LEVEL: SectionHeadingLevel = 4;

export const SECTION_HEADING_LEVEL_SAVE_ERROR =
  "Could not save the heading level. Please try again.";

export const sectionHeadingLevelSchema = z.literal(SECTION_HEADING_LEVELS);

export function isSectionHeadingLevel(
  value: unknown,
): value is SectionHeadingLevel {
  return sectionHeadingLevelSchema.safeParse(value).success;
}

export function getSectionHeadingLabel(level: SectionHeadingLevel): string {
  return `Heading ${level}`;
}
