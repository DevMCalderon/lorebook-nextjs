// Lectura de preferencias del usuario. La escritura vive en la Server Action
// de `app/entries/actions`, porque solo se modifica desde la interfaz.
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import {
  DEFAULT_SECTION_HEADING_LEVEL,
  isSectionHeadingLevel,
  type SectionHeadingLevel,
} from "@/lib/section-heading-levels";

export async function getSectionHeadingLevel(): Promise<SectionHeadingLevel> {
  // La identidad se resuelve aquí, igual que en el resto de consultas: nunca
  // se acepta un userId externo.
  const userId = await requireUserId();

  const preference = await prisma.userPreference.findUnique({
    where: { userId },
    select: { sectionHeadingLevel: true },
  });

  // Sin fila (usuario nuevo) o con un valor no válido, usamos el default.
  const storedLevel = preference?.sectionHeadingLevel;

  return isSectionHeadingLevel(storedLevel)
    ? storedLevel
    : DEFAULT_SECTION_HEADING_LEVEL;
}
