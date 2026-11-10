export const TRASH_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export type TrashedEntry = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  deletedAt: Date;
  deletedBatchId: string | null;
};

export type TrashGroup = {
  batchId: string;
  deletedAt: Date;
  expiresAt: Date;
  root: TrashedEntry;
  // La raíz primero y luego el resto de la rama.
  entries: TrashedEntry[];
};

export function getTrashExpiresAt(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * DAY_MS);
}

export function buildTrashGroups(entries: TrashedEntry[]): TrashGroup[] {
  const groupsByBatch = new Map<string, TrashedEntry[]>();

  for (const entry of entries) {
    if (!entry.deletedBatchId) continue;

    const group = groupsByBatch.get(entry.deletedBatchId) ?? [];
    group.push(entry);
    groupsByBatch.set(entry.deletedBatchId, group);
  }

  return [...groupsByBatch.entries()]
    .map(([batchId, groupEntries]) => {
      // La raíz es la entry sobre la que se hizo clic. Si por algún motivo no
      // está en la base de datos, usamos la primera del lote para no perder nada.
      const root =
        groupEntries.find((entry) => entry.id === batchId) ?? groupEntries[0];
      const rest = groupEntries
        .filter((entry) => entry.id !== root.id)
        .sort(compareByName);

      return {
        batchId,
        deletedAt: root.deletedAt,
        expiresAt: getTrashExpiresAt(root.deletedAt),
        root,
        entries: [root, ...rest],
      };
    })
    .sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

function compareByName(a: TrashedEntry, b: TrashedEntry) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

// Devuelve la entry y todos sus descendientes dentro del conjunto dado.
// Se usa al borrar definitivamente para no dejar hijos huérfanos apuntando a
// un padre que estamos a punto de eliminar.
export function getSubtreeIds(
  entries: { id: string; parentId: string | null }[],
  rootId: string,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();

  for (const entry of entries) {
    if (!entry.parentId) continue;

    const children = childrenByParent.get(entry.parentId) ?? [];
    children.push(entry.id);
    childrenByParent.set(entry.parentId, children);
  }

  const subtreeIds = new Set<string>();
  const stack = [rootId];

  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || subtreeIds.has(id)) continue;

    subtreeIds.add(id);
    stack.push(...(childrenByParent.get(id) ?? []));
  }

  return subtreeIds;
}

// Postgres rechaza borrar un padre mientras existan hijos (onDelete: Restrict),
// así que la purga debe ir de las hojas hacia la raíz.
export function getPermanentDeletionOrder(
  entries: { id: string; parentId: string | null }[],
): string[] {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const depths = new Map<string, number>();

  function getDepth(id: string, visiting: Set<string>): number {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;

    // Un ciclo no debería existir en los datos, pero evitamos la recursión infinita.
    if (visiting.has(id)) return 0;

    const parentId = entriesById.get(id)?.parentId ?? null;
    if (!parentId || !entriesById.has(parentId)) {
      depths.set(id, 0);
      return 0;
    }

    visiting.add(id);
    const depth = getDepth(parentId, visiting) + 1;
    visiting.delete(id);
    depths.set(id, depth);
    return depth;
  }

  return entries
    .map((entry) => ({ id: entry.id, depth: getDepth(entry.id, new Set()) }))
    .sort((a, b) => b.depth - a.depth || a.id.localeCompare(b.id))
    .map((entry) => entry.id);
}
