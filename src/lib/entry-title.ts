// Contrato compartido del límite de título entre las acciones de entries y el editor.
export const MAX_ENTRY_TITLE_LENGTH = 100;
export const ENTRY_TITLE_TOO_LONG_MESSAGE = `Title must be ${MAX_ENTRY_TITLE_LENGTH} characters or fewer.`;

export function isEntryTitleWithinLimit(name: string): boolean {
  return name.length <= MAX_ENTRY_TITLE_LENGTH;
}
