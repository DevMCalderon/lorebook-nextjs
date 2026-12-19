"use server";

// Guarda el nivel de heading que se usará en la próxima sección insertada.
// Es una preferencia del usuario, así que se comparte entre dispositivos.
import { prisma } from "@/lib/prisma";
import { requireUserId } from "@/lib/require-user-id";
import {
  SECTION_HEADING_LEVEL_SAVE_ERROR,
  sectionHeadingLevelSchema,
} from "@/lib/section-heading-levels";

export type UpdateSectionHeadingLevelResult =
  | { ok: true }
  | { ok: false; error: string };

export async function updateSectionHeadingLevel(
  level: number,
): Promise<UpdateSectionHeadingLevelResult> {
  const userId = await requireUserId();

  const parsedLevel = sectionHeadingLevelSchema.safeParse(level);
  if (!parsedLevel.success) {
    return { ok: false, error: "Choose a heading level between 1 and 6." };
  }

  try {
    // La primera vez no existe fila: el upsert la crea.
    await prisma.userPreference.upsert({
      where: { userId },
      create: { userId, sectionHeadingLevel: parsedLevel.data },
      update: { sectionHeadingLevel: parsedLevel.data },
    });
  } catch {
    return { ok: false, error: SECTION_HEADING_LEVEL_SAVE_ERROR };
  }

  return { ok: true };
}
