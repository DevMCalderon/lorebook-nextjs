// Registro en memoria de entries creadas en esta pestaña: la ficha nueva abre
// en modo edición en móvil y selecciona su título inicial al enfocarlo.
const entriesCreatedInThisSession = new Set<string>();

export function markEntryCreatedInThisSession(entryId: string): void {
  entriesCreatedInThisSession.add(entryId);
}

export function wasEntryCreatedInThisSession(entryId: string): boolean {
  return entriesCreatedInThisSession.has(entryId);
}

export function clearEntryCreatedInThisSession(entryId: string): void {
  entriesCreatedInThisSession.delete(entryId);
}
