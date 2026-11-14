import type { SaveStatus } from "@/hooks/use-debounced-save";

// Resume el estado de varios editores en uno solo. Si cualquiera está guardando
// o tiene cambios pendientes, ese estado manda para no mostrar "Saved" antes
// de tiempo.
export function combineSaveStatuses(statuses: SaveStatus[]): SaveStatus {
  if (statuses.includes("saving")) return "saving";
  if (statuses.includes("unsaved")) return "unsaved";
  if (statuses.includes("saved")) return "saved";
  return "idle";
}

export function hasPendingSave(status: SaveStatus): boolean {
  return status === "unsaved" || status === "saving";
}
