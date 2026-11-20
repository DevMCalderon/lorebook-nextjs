"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import {
  searchEntriesByContent,
  type EntryContentMatch,
} from "@/app/entries/actions/entry-actions";
import { EntryContentResults } from "@/components/entry-content-results";
import { EntryRow } from "@/components/entry-row";
import { EntryTree } from "@/components/entry-tree";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  buildEntryTree,
  getAncestorIds,
  getAncestorNames,
  getDescendantIds,
  type EntryListItem,
} from "@/lib/entry-tree";
import { normalizeSearchTerm } from "@/lib/entry-search";

const SEARCH_DEBOUNCE_MS = 300;
const BREADCRUMB_SEPARATOR = " › ";

function compareByName(a: EntryListItem, b: EntryListItem) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

type Props = {
  entries: EntryListItem[];
  currentEntryId?: string;
};

export function EntryList({ entries, currentEntryId }: Props) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  // Si el input queda vacío mostramos todo de inmediato; al escribir esperamos el debounce.
  const term =
    normalizeSearchTerm(query) === ""
      ? ""
      : normalizeSearchTerm(debouncedQuery);

  const [contentSearch, setContentSearch] = useState<{
    term: string;
    matches: EntryContentMatch[];
    hasMore: boolean;
  }>({ term: "", matches: [], hasMore: false });
  // Descarta respuestas viejas cuando el usuario sigue escribiendo.
  const contentRequestId = useRef(0);

  useEffect(() => {
    if (!term) return;

    const requestId = contentRequestId.current + 1;
    contentRequestId.current = requestId;

    let isCancelled = false;

    searchEntriesByContent(term)
      .then((result) => {
        if (isCancelled || contentRequestId.current !== requestId) return;

        setContentSearch({
          term,
          matches: result.matches,
          hasMore: result.hasMore,
        });
      })
      .catch(() => {
        if (isCancelled || contentRequestId.current !== requestId) return;

        setContentSearch({ term, matches: [], hasMore: false });
      });

    return () => {
      isCancelled = true;
    };
  }, [term]);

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
          normalizeSearchTerm(entry.name).includes(term) ||
          normalizeSearchTerm(entry.type).includes(term),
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

  // Mientras la respuesta del término actual no llegue, no mostramos resultados viejos.
  const isSearchingContent = term !== "" && contentSearch.term !== term;
  const contentMatches =
    contentSearch.term === term ? contentSearch.matches : [];
  const hasMoreContentMatches =
    contentSearch.term === term ? contentSearch.hasMore : false;

  // Si una entry ya salió por nombre o tipo, no la repetimos por contenido.
  const localResultIds = new Set(results.map((result) => result.entry.id));
  const visibleContentMatches = contentMatches.filter(
    (match) => !localResultIds.has(match.id),
  );
  const hasNoResults =
    results.length === 0 &&
    visibleContentMatches.length === 0 &&
    !isSearchingContent;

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
          placeholder="Search name, type or content…"
          aria-label="Search entries by name, type or content"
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
      ) : (
        <>
          {results.length > 0 && (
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
                      descendantCount={
                        getDescendantIds(entries, entry.id).size
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}

          <EntryContentResults
            matches={visibleContentMatches}
            hasMore={hasMoreContentMatches}
            isLoading={isSearchingContent}
            entries={entries}
            currentEntryId={currentEntryId}
          />

          {hasNoResults && (
            <p className="text-lg text-gray-500 text-center">
              No entries match &ldquo;{debouncedQuery.trim()}&rdquo;.
            </p>
          )}
        </>
      )}
    </div>
  );
}
