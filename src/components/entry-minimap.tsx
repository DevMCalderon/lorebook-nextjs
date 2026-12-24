"use client";

import { useRef, useState } from "react";
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { useEditorState } from "@blocknote/react";
import { ListTree } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

type HeadingItem = {
  blockId: string;
  level: number;
  title: string;
};

const MAX_HEADING_LEVEL = 3;
const INDENT_PER_LEVEL_PX = 15;

// Only the text of this block, without its nested children.
function getOwnText(block: Block): string {
  if (!Array.isArray(block.content)) return "";

  return block.content
    .map((inlineItem) => ("text" in inlineItem ? inlineItem.text : ""))
    .join("");
}

// Walks the block tree (including nested blocks) and keeps only the
// headings from level 1 (#) up to MAX_HEADING_LEVEL that have some text.
function collectHeadingItems(blocks: Block[]): HeadingItem[] {
  const headingItems: HeadingItem[] = [];

  for (const block of blocks) {
    if (block.type === "heading" && block.props.level <= MAX_HEADING_LEVEL) {
      const title = getOwnText(block).trim();

      if (title.length > 0) {
        headingItems.push({
          blockId: block.id,
          level: block.props.level,
          title,
        });
      }
    }

    if (block.children.length > 0) {
      headingItems.push(...collectHeadingItems(block.children));
    }
  }

  return headingItems;
}

function getHeadingTextClass(level: number): string {
  if (level === 1) return "text-sm font-bold";
  if (level === 2) return "text-sm font-semibold";
  if (level === 3) return "text-sm font-semibold";
  return "text-sm font-normal";
}

type HeadingListProps = {
  headingItems: HeadingItem[];
  onHeadingClick: (blockId: string) => void;
};

// The list of headings, shared by the desktop panel and the mobile Sheet.
function HeadingList({ headingItems, onHeadingClick }: HeadingListProps) {
  return (
    <>
      {headingItems.map((headingItem) => (
        <button
          key={headingItem.blockId}
          type="button"
          onClick={() => onHeadingClick(headingItem.blockId)}
          title={headingItem.title}
          className={`shrink-0 truncate rounded px-0.5 py-0.5 text-left hover:bg-[var(--entry-minimap-hover-background)] ${getHeadingTextClass(headingItem.level)}`}
          style={{
            marginLeft: `${(headingItem.level - 1) * INDENT_PER_LEVEL_PX}px`,
            color: `var(--entry-editor-heading-${headingItem.level}-color)`,
          }}
        >
          {headingItem.title}
        </button>
      ))}
    </>
  );
}

type Props = {
  editor: BlockNoteEditor;
};

export function EntryMinimap({ editor }: Props) {
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  // Block to scroll to once the Sheet has finished closing.
  const pendingBlockIdRef = useRef<string | null>(null);

  // Escucha también los eventos de creación/montaje del editor: el contenido
  // inicial de Yjs se aplica antes del primer `onChange`.
  const headingItems = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) =>
      collectHeadingItems(currentEditor.document as unknown as Block[]),
  });

  function scrollToBlock(blockId: string) {
    const blockElement = editor.domElement?.querySelector(
      `[data-node-type="blockContainer"][data-id="${blockId}"]`,
    );

    blockElement?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // While the Sheet is open the page is scroll-locked, so we close it first
  // and scroll afterwards, in handleSheetOpenChangeComplete.
  function handleSheetHeadingClick(blockId: string) {
    pendingBlockIdRef.current = blockId;
    setIsSheetOpen(false);
  }

  function handleSheetOpenChangeComplete(isOpen: boolean) {
    const pendingBlockId = pendingBlockIdRef.current;

    if (isOpen || pendingBlockId === null) return;

    pendingBlockIdRef.current = null;
    scrollToBlock(pendingBlockId);
  }

  // No headings yet, nothing to show.
  if (headingItems.length === 0) return null;

  return (
    <>
      {/* Wide screens: floating panel on the right */}
      <nav
        aria-label="Entry index"
        className="hidden 2xl:flex flex-col fixed top-24 right-1 z-10 w-72 max-h-[calc(100vh-9rem)] overflow-y-auto rounded-md border border-border bg-background p-2 backdrop-blur"
      >
        <HeadingList
          headingItems={headingItems}
          onHeadingClick={scrollToBlock}
        />
      </nav>

      {/* Smaller screens: floating button that opens the outline in a Sheet.
          It sits above the scroll-to-top/bottom buttons (bottom-36) so they don't overlap. */}
      <Sheet
        open={isSheetOpen}
        onOpenChange={setIsSheetOpen}
        onOpenChangeComplete={handleSheetOpenChangeComplete}
      >
        <SheetTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label="Open entry index"
              className="fixed bottom-1 right-1 z-20 size-12 rounded-full shadow-lg 2xl:hidden bg-background/80!"
            >
              <ListTree size={22} aria-hidden="true" />
            </Button>
          }
        />

        <SheetContent
          side="right"
          className="w-6/12! border-l border-border bg-background text-foreground"
        >
          <SheetHeader>
            <SheetTitle className="text-base text-foreground">Index</SheetTitle>
          </SheetHeader>

          <nav
            aria-label="Entry outline"
            className="flex flex-col overflow-y-auto px-2 pb-4"
          >
            <HeadingList
              headingItems={headingItems}
              onHeadingClick={handleSheetHeadingClick}
            />
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}
