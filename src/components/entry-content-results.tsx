"use client";

import type { EntryContentMatch } from "@/app/entries/actions/entry-actions";
import { EntryRow } from "@/components/entry-row";
import {
  getAncestorNames,
  getDescendantIds,
  type EntryListItem,
} from "@/lib/entry-tree";
import { CONTENT_SEARCH_LIMIT } from "@/lib/entry-search";

const BREADCRUMB_SEPARATOR = " › ";

type Props = {
  matches: EntryContentMatch[];
  hasMore: boolean;
  isLoading: boolean;
  entries: EntryListItem[];
  currentEntryId?: string;
};

export function EntryContentResults({
  matches,
  hasMore,
  isLoading,
  entries,
  currentEntryId,
}: Props) {
  if (!isLoading && matches.length === 0) {
    return null;
  }

  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));

  return (
    <section
      aria-label="In content"
      aria-live="polite"
      aria-busy={isLoading}
      className="space-y-2"
    >
      <h2 className="px-1 text-sm font-semibold text-muted-foreground">
        In content
      </h2>

      {isLoading && (
        <p className="px-1 text-sm text-muted-foreground">
          Searching content…
        </p>
      )}

      {matches.length > 0 && (
        <ul className="space-y-3">
          {matches.map((match) => {
            const breadcrumb = getAncestorNames(match, entriesById).join(
              BREADCRUMB_SEPARATOR,
            );

            return (
              <li key={match.id} className="space-y-1">
                {breadcrumb && (
                  <p
                    className="truncate px-1 text-sm text-gray-400"
                    title={breadcrumb}
                  >
                    {breadcrumb}
                  </p>
                )}
                <EntryRow
                  node={match}
                  isCurrent={match.id === currentEntryId}
                  descendantCount={getDescendantIds(entries, match.id).size}
                />
                <p className="px-1 text-sm text-muted-foreground">
                  {match.snippet.before}
                  <strong className="font-semibold text-foreground">
                    {match.snippet.match}
                  </strong>
                  {match.snippet.after}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <p className="px-1 text-sm text-muted-foreground">
          Showing the first {CONTENT_SEARCH_LIMIT} matches. Refine your search
          to see more.
        </p>
      )}
    </section>
  );
}
