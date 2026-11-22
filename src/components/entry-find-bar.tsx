"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import type { BlockNoteEditor } from "@blocknote/core";
import { useEditorChange } from "@blocknote/react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { collectFindMatches, type FindMatch } from "@/lib/entry-find";
import { normalizeSearchTerm } from "@/lib/entry-search";

const QUERY_DEBOUNCE_MS = 200;
const MATCH_HIGHLIGHT_NAME = "entry-find-match";
const ACTIVE_HIGHLIGHT_NAME = "entry-find-active";

// El parser CSS de Next no reconoce ::highlight, así que estas reglas se
// inyectan en runtime en lugar de pasar por el pipeline de estilos.
const HIGHLIGHT_STYLES = `
::highlight(${MATCH_HIGHLIGHT_NAME}) {
  background-color: rgba(250, 204, 21, 0.35);
}

::highlight(${ACTIVE_HIGHLIGHT_NAME}) {
  background-color: rgba(249, 115, 22, 0.55);
  color: #1f2937;
}

@media (prefers-color-scheme: dark) {
  ::highlight(${MATCH_HIGHLIGHT_NAME}) {
    background-color: rgba(250, 204, 21, 0.3);
  }

  ::highlight(${ACTIVE_HIGHLIGHT_NAME}) {
    background-color: rgba(249, 115, 22, 0.7);
    color: #111827;
  }
}
`;

function supportsCustomHighlights(): boolean {
  return (
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined"
  );
}

const CUSTOM_HIGHLIGHTS_SUPPORTED = supportsCustomHighlights();

function clearHighlights() {
  if (!CUSTOM_HIGHLIGHTS_SUPPORTED) return;

  CSS.highlights.delete(MATCH_HIGHLIGHT_NAME);
  CSS.highlights.delete(ACTIVE_HIGHLIGHT_NAME);
}

function createMatchRange(
  editor: BlockNoteEditor,
  match: FindMatch,
): Range | null {
  try {
    const start = editor.prosemirrorView.domAtPos(match.from);
    const end = editor.prosemirrorView.domAtPos(match.to);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    return null;
  }
}

function scrollToMatch(editor: BlockNoteEditor, match: FindMatch) {
  try {
    const { node } = editor.prosemirrorView.domAtPos(match.from);
    const element =
      node.nodeType === Node.TEXT_NODE
        ? node.parentElement
        : node instanceof Element
          ? node
          : null;

    element?.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    return;
  }
}

type Props = {
  editor: BlockNoteEditor;
  isOpen: boolean;
  editable: boolean;
  focusRequest: number;
  onClose: () => void;
};

export function EntryFindBar({
  editor,
  isOpen,
  editable,
  focusRequest,
  onClose,
}: Props) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rangesRef = useRef<(Range | null)[]>([]);
  const lastQueryRef = useRef<string | null>(null);
  const editorVersionRef = useRef(0);
  const editorListenersRef = useRef(new Set<() => void>());

  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const debouncedQuery = useDebouncedValue(query, QUERY_DEBOUNCE_MS);

  useEditorChange(() => {
    if (!isOpen) return;

    editorVersionRef.current += 1;
    for (const listener of editorListenersRef.current) listener();
  }, editor);

  const subscribeToEditorChanges = useCallback((onStoreChange: () => void) => {
    editorListenersRef.current.add(onStoreChange);
    return () => editorListenersRef.current.delete(onStoreChange);
  }, []);

  const editorVersion = useSyncExternalStore(
    subscribeToEditorChanges,
    () => editorVersionRef.current,
    () => 0,
  );

  const matches = useMemo(() => {
    // editorVersion no se usa en el cálculo, pero fuerza a recalcular cuando
    // cambia el documento del editor.
    void editorVersion;

    return isOpen
      ? collectFindMatches(editor.prosemirrorState.doc, debouncedQuery)
      : [];
  }, [editor, editorVersion, isOpen, debouncedQuery]);

  // Usamos el término debounced también en las acciones para que Replace y
  // la navegación operen sobre las mismas coincidencias que se ven en pantalla.
  const normalizedQuery = normalizeSearchTerm(debouncedQuery);
  const hasQuery = normalizedQuery !== "";
  const activeMatchIndex =
    matches.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), matches.length - 1);
  const canReplace = editable && hasQuery && matches.length > 0;

  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = HIGHLIGHT_STYLES;
    document.head.appendChild(style);

    return () => style.remove();
  }, []);

  useEffect(() => {
    if (isOpen) searchInputRef.current?.focus();
  }, [isOpen, focusRequest]);

  useEffect(() => {
    if (!isOpen) return;

    if (matches.length === 0) {
      lastQueryRef.current = null;
      return;
    }

    if (lastQueryRef.current === debouncedQuery) return;

    lastQueryRef.current = debouncedQuery;
    scrollToMatch(editor, matches[0]);
  }, [editor, isOpen, matches, debouncedQuery]);

  useEffect(() => {
    if (!isOpen || !CUSTOM_HIGHLIGHTS_SUPPORTED) {
      clearHighlights();
      rangesRef.current = [];
      return;
    }

    const ranges = matches.map((match) => createMatchRange(editor, match));
    rangesRef.current = ranges;

    const validRanges = ranges.filter(
      (range): range is Range => range !== null,
    );

    if (validRanges.length === 0) {
      clearHighlights();
      return;
    }

    const allMatchesHighlight = new Highlight();
    for (const range of validRanges) {
      allMatchesHighlight.add(range);
    }
    CSS.highlights.set(MATCH_HIGHLIGHT_NAME, allMatchesHighlight);

    return () => {
      CSS.highlights.delete(MATCH_HIGHLIGHT_NAME);
    };
  }, [editor, isOpen, matches]);

  useEffect(() => {
    if (!isOpen || !CUSTOM_HIGHLIGHTS_SUPPORTED) {
      clearHighlights();
      return;
    }

    const activeRange = rangesRef.current[activeMatchIndex];
    if (!activeRange) {
      CSS.highlights.delete(ACTIVE_HIGHLIGHT_NAME);
      return;
    }

    const activeHighlight = new Highlight(activeRange);
    activeHighlight.priority = 1;
    CSS.highlights.set(ACTIVE_HIGHLIGHT_NAME, activeHighlight);

    return () => {
      CSS.highlights.delete(ACTIVE_HIGHLIGHT_NAME);
    };
  }, [isOpen, activeMatchIndex, matches]);

  function getCurrentMatches(): FindMatch[] {
    return collectFindMatches(editor.prosemirrorState.doc, debouncedQuery);
  }

  function goToNext() {
    const currentMatches = getCurrentMatches();
    if (currentMatches.length === 0) {
      setActiveIndex(0);
      return;
    }

    const safeIndex = Math.min(
      Math.max(activeMatchIndex, -1),
      currentMatches.length - 1,
    );
    const nextIndex =
      safeIndex < 0 ? 0 : (safeIndex + 1) % currentMatches.length;
    setActiveIndex(nextIndex);

    const nextMatch = currentMatches[nextIndex];
    if (nextMatch) scrollToMatch(editor, nextMatch);
  }

  function goToPrevious() {
    const currentMatches = getCurrentMatches();
    if (currentMatches.length === 0) {
      setActiveIndex(0);
      return;
    }

    const safeIndex = Math.min(
      Math.max(activeMatchIndex, 0),
      currentMatches.length - 1,
    );
    const previousIndex =
      (safeIndex - 1 + currentMatches.length) % currentMatches.length;
    setActiveIndex(previousIndex);

    const previousMatch = currentMatches[previousIndex];
    if (previousMatch) scrollToMatch(editor, previousMatch);
  }

  function replaceCurrentMatch() {
    if (!editable) return;

    const currentMatches = getCurrentMatches();
    if (currentMatches.length === 0) {
      setActiveIndex(0);
      return;
    }

    const index = Math.min(
      Math.max(activeMatchIndex, 0),
      currentMatches.length - 1,
    );
    const match = currentMatches[index];
    if (!match) return;

    editor.transact((transaction) => {
      transaction.insertText(replacement, match.from, match.to);
    });

    const nextMatches = getCurrentMatches();
    const nextIndex =
      nextMatches.length === 0 ? 0 : Math.min(index, nextMatches.length - 1);
    setActiveIndex(nextIndex);

    const nextMatch = nextMatches[nextIndex];
    if (nextMatch) scrollToMatch(editor, nextMatch);
  }

  function replaceAllMatches() {
    if (!editable) return;

    const currentMatches = getCurrentMatches();
    if (currentMatches.length === 0) {
      setActiveIndex(0);
      return;
    }

    // De atrás hacia adelante: reemplazar una coincidencia no mueve las
    // posiciones de las anteriores.
    const matchesToReplace = [...currentMatches].reverse();
    editor.transact((transaction) => {
      for (const match of matchesToReplace) {
        transaction.insertText(replacement, match.from, match.to);
      }
    });

    const nextMatches = getCurrentMatches();
    setActiveIndex(0);

    const firstMatch = nextMatches[0];
    if (firstMatch) scrollToMatch(editor, firstMatch);
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) goToPrevious();
      else goToNext();
    }
  }

  if (!isOpen) return null;

  const countLabel = !hasQuery
    ? "Type to find"
    : matches.length === 0
      ? "No matches"
      : `${activeMatchIndex + 1} of ${matches.length}`;
  const replaceTitle = !editable
    ? "Switch to edit mode to replace text"
    : undefined;

  return (
    <div
      role="search"
      aria-label="Find and replace in entry"
      className="flex w-full max-w-6xl flex-wrap items-center gap-1.5 rounded-lg border border-border bg-background/95 p-1.5 shadow-sm"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="relative min-w-0 flex-1 basis-40">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          ref={searchInputRef}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleSearchKeyDown}
          placeholder="Find in entry…"
          aria-label="Find text"
          autoComplete="off"
          spellCheck={false}
          className="h-8 pl-8 text-sm"
        />
      </div>

      <span
        role="status"
        className="min-w-20 shrink-0 text-center text-xs tabular-nums text-muted-foreground"
      >
        {countLabel}
      </span>

      <div className="flex items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous match"
          title="Previous match"
          onClick={goToPrevious}
          disabled={matches.length === 0}
        >
          <ChevronUp aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next match"
          title="Next match"
          onClick={goToNext}
          disabled={matches.length === 0}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      </div>

      <div className="hidden h-5 w-px bg-border sm:block" aria-hidden="true" />

      <Input
        type="text"
        value={replacement}
        onChange={(event) => setReplacement(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            replaceCurrentMatch();
          }
        }}
        placeholder="Replace with…"
        aria-label="Replacement text"
        autoComplete="off"
        spellCheck={false}
        className="h-8 min-w-0 flex-1 basis-36 text-sm"
      />

      <Button
        variant="outline"
        size="sm"
        onClick={replaceCurrentMatch}
        disabled={!canReplace}
        title={replaceTitle}
      >
        Replace
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={replaceAllMatches}
        disabled={!canReplace}
        title={replaceTitle}
      >
        Replace all
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close find"
        title="Close find"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
