// Registro en memoria de entries creadas en esta pestaña para conservar el
// modo edición en móvil tras la redirección de /entries/new a /entries/[id].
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
