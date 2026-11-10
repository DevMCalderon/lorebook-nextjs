"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { EntryRow } from "@/components/entry-row";
import { EntryTree } from "@/components/entry-tree";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  buildEntryTree,
  getAncestorIds,
  getDescendantIds,
  type EntryListItem,
} from "@/lib/entry-tree";

const SEARCH_DEBOUNCE_MS = 300;
const BREADCRUMB_SEPARATOR = " › ";

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function compareByName(a: EntryListItem, b: EntryListItem) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function getAncestorNames(
  entry: EntryListItem,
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

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
};

export function EntryList({ entries, currentEntryId }: Props) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  // Si el input queda vacío mostramos todo de inmediato; al escribir esperamos el debounce.
  const term = normalize(query) === "" ? "" : normalize(debouncedQuery);

  const tree = useMemo(
    () => (term ? null : buildEntryTree(entries)),
    [entries, term],
  );

  // Los ancestros de la entry abierta se despliegan solos en el árbol.
  const ancestorIds = useMemo(
    () =>
      currentEntryId
        ? getAncestorIds(entries, currentEntryId)
        : new Set<string>(),
    [entries, currentEntryId],
  );

  const results = useMemo(() => {
    if (!term) return [];

    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));

    return entries
      .filter(
        (entry) =>
          normalize(entry.name).includes(term) ||
          normalize(entry.type).includes(term),
      )
      .map((entry) => ({
        entry,
        path: getAncestorNames(entry, entriesById),
      }))
      .sort((a, b) => {
        const byDate =
          b.entry.updatedAt.getTime() - a.entry.updatedAt.getTime();

        return byDate !== 0 ? byDate : compareByName(a.entry, b.entry);
      });
  }, [entries, term]);

  return (
    <div className="mt-4 space-y-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name or type…"
          aria-label="Search entries by name or type"
          className="h-10 pl-9 text-base"
        />
      </div>

      {tree ? (
        tree.length > 0 && (
          // default
          <EntryTree
            nodes={tree}
            currentEntryId={currentEntryId}
            ancestorIds={ancestorIds}
          />
        )
      ) : // When searching for an entry
      results.length > 0 ? (
        <ul className="space-y-3">
          {results.map(({ entry, path }) => {
            const breadcrumb = path.join(BREADCRUMB_SEPARATOR);

            return (
              <li key={entry.id} className="space-y-1">
                {breadcrumb && (
                  <p
                    className="truncate px-1 text-sm text-gray-400"
                    title={breadcrumb}
                  >
                    {breadcrumb}
                  </p>
                )}
                <EntryRow
                  node={entry}
                  isCurrent={entry.id === currentEntryId}
                  descendantCount={getDescendantIds(entries, entry.id).size}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-lg text-gray-500 text-center">
          No entries match &ldquo;{debouncedQuery.trim()}&rdquo;.
        </p>
      )}
    </div>
  );
}
