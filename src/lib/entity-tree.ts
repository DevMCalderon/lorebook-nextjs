export type EntityListItem = {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  updatedAt: Date;
};

export type EntityTreeNode = EntityListItem & {
  children: EntityTreeNode[];
};

function compareByName(a: EntityListItem, b: EntityListItem) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

export function buildEntityTree(entities: EntityListItem[]): EntityTreeNode[] {
  const ids = new Set(entities.map((entity) => entity.id));
  const childrenByParent = new Map<string | null, EntityListItem[]>();

  for (const entity of entities) {
    const parentKey =
      entity.parentId && ids.has(entity.parentId) ? entity.parentId : null;
    const siblings = childrenByParent.get(parentKey) ?? [];
    siblings.push(entity);
    childrenByParent.set(parentKey, siblings);
  }

  function nest(parentId: string | null): EntityTreeNode[] {
    const siblings = childrenByParent.get(parentId) ?? [];
    return siblings.sort(compareByName).map((entity) => ({
      ...entity,
      children: nest(entity.id),
    }));
  }

  return nest(null);
}

export function getDescendantIds(
  entities: EntityListItem[],
  rootId: string,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();

  for (const entity of entities) {
    if (!entity.parentId) continue;
    const siblings = childrenByParent.get(entity.parentId) ?? [];
    siblings.push(entity.id);
    childrenByParent.set(entity.parentId, siblings);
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

export function getParentCandidates(
  entities: EntityListItem[],
  entityId?: string,
): EntityListItem[] {
  if (!entityId) {
    return [...entities].sort(compareByName);
  }

  const forbidden = getDescendantIds(entities, entityId);
  forbidden.add(entityId);

  return entities
    .filter((entity) => !forbidden.has(entity.id))
    .sort(compareByName);
}
