export type EntryListItem = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  updatedAt: Date;
};

export type EntryTreeNode = EntryListItem & {
  children: EntryTreeNode[];
};

function compareByUpdatedAt(a: EntryListItem, b: EntryListItem) {
  const byDate = b.updatedAt.getTime() - a.updatedAt.getTime();

  // Si las fechas coinciden, ordenar alfabéticamente.
  return byDate !== 0
    ? byDate
    : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function compareByName(a: EntryListItem, b: EntryListItem) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

export function buildEntryTree(entries: EntryListItem[]): EntryTreeNode[] {
  const ids = new Set(entries.map((entry) => entry.id));
  const childrenByParent = new Map<string | null, EntryListItem[]>();

  for (const entry of entries) {
    const parentKey =
      entry.parentId && ids.has(entry.parentId) ? entry.parentId : null;
    const siblings = childrenByParent.get(parentKey) ?? [];
    siblings.push(entry);
    childrenByParent.set(parentKey, siblings);
  }

  function nest(parentId: string | null): EntryTreeNode[] {
    const siblings = childrenByParent.get(parentId) ?? [];

    return siblings.sort(compareByUpdatedAt).map((entry) => ({
      ...entry,
      children: nest(entry.id),
    }));
  }

  return nest(null);
}

export function getDescendantIds(
  entries: EntryListItem[],
  rootId: string,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();

  for (const entry of entries) {
    if (!entry.parentId) continue;

    const siblings = childrenByParent.get(entry.parentId) ?? [];
    siblings.push(entry.id);
    childrenByParent.set(entry.parentId, siblings);
  }

  const descendants = new Set<string>();
  const stack = [...(childrenByParent.get(rootId) ?? [])];

  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || descendants.has(id)) continue;

    descendants.add(id);
    stack.push(...(childrenByParent.get(id) ?? []));
  }

  return descendants;
}

export function getAncestorNames(
  entry: Pick<EntryListItem, "id" | "parentId">,
  entriesById: Map<string, EntryListItem>,
): string[] {
  const names: string[] = [];
  const visited = new Set<string>([entry.id]);
  let parentId = entry.parentId;

  while (parentId && !visited.has(parentId)) {
    const parent = entriesById.get(parentId);
    if (!parent) break;

    visited.add(parent.id);
    names.unshift(parent.name);
    parentId = parent.parentId;
  }

  return names;
}

export function getAncestorIds(
  entries: EntryListItem[],
  entryId: string,
): Set<string> {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const ancestorIds = new Set<string>();
  const visited = new Set<string>([entryId]);
  let parentId = entriesById.get(entryId)?.parentId ?? null;

  while (parentId && !visited.has(parentId)) {
    const parent = entriesById.get(parentId);
    if (!parent) break;

    visited.add(parent.id);
    ancestorIds.add(parent.id);
    parentId = parent.parentId;
  }

  return ancestorIds;
}

export function getParentCandidates(
  entries: EntryListItem[],
  entryId?: string,
): EntryListItem[] {
  if (!entryId) {
    return [...entries].sort(compareByName);
  }

  const forbidden = getDescendantIds(entries, entryId);
  forbidden.add(entryId);

  return entries
    .filter((entry) => !forbidden.has(entry.id))
    .sort(compareByName);
}
