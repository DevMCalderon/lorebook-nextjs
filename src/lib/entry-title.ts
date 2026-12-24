// Contrato compartido del límite de título entre las acciones de entries y el editor.
export const MAX_ENTRY_TITLE_LENGTH = 100;
export const ENTRY_TITLE_TOO_LONG_MESSAGE = `Title must be ${MAX_ENTRY_TITLE_LENGTH} characters or fewer.`;

export function isEntryTitleWithinLimit(name: string): boolean {
  // `.length` cuenta unidades UTF-16 y rechazaría títulos válidos con
  // caracteres fuera del plano básico; aquí cada punto de código cuenta uno.
  return Array.from(name).length <= MAX_ENTRY_TITLE_LENGTH;
}
