import { z } from "zod";

// Un nombre más largo que el límite se descarta entero en lugar de truncarse.
const NAME_MAX_LENGTH = 200;

const sceneNameSchema = z.string().trim().max(NAME_MAX_LENGTH);
const fragmentTitleSchema = z.string().trim().max(NAME_MAX_LENGTH);

export function normalizeSceneName(name: string): string {
  const result = sceneNameSchema.safeParse(name);
  return result.success && result.data.length > 0 ? result.data : "Untitled";
}

export function normalizeFragmentTitle(title: string): string {
  const result = fragmentTitleSchema.safeParse(title);
  return result.success ? result.data : "";
}
