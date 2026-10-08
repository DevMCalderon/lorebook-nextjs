"use client";

import { useRef, useState } from "react";
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { useEditorChange } from "@blocknote/react";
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
const INDENT_PER_LEVEL_PX = 10;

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
  if (level === 2) return "text-[13px] font-semibold";
  if (level === 3) return "text-xs font-semibold";
  return "text-xs font-normal";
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
          className={`shrink-0 truncate rounded px-1 py-0.5 text-left hover:bg-[var(--entity-minimap-hover-background)] ${getHeadingTextClass(headingItem.level)}`}
          style={{
            marginLeft: `${(headingItem.level - 1) * INDENT_PER_LEVEL_PX}px`,
            color: `var(--entity-editor-heading-${headingItem.level}-color)`,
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

export function EntityMinimap({ editor }: Props) {
  const [headingItems, setHeadingItems] = useState(() =>
    collectHeadingItems(editor.document),
  );
  const [isSheetOpen, setIsSheetOpen] = useState(false);

  // Block to scroll to once the Sheet has finished closing.
  const pendingBlockIdRef = useRef<string | null>(null);

  // Rebuilds the list every time the editor content changes.
  useEditorChange(() => {
    setHeadingItems(collectHeadingItems(editor.document));
  }, editor);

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
        aria-label="Entity outline"
        className="hidden 2xl:flex flex-col fixed top-24 right-3 z-10 w-48 max-h-[calc(100vh-8rem)] overflow-y-auto rounded-md border border-[var(--entity-minimap-border)] bg-[var(--entity-minimap-background)] p-2 backdrop-blur"
      >
        <HeadingList
          headingItems={headingItems}
          onHeadingClick={scrollToBlock}
        />
      </nav>

      {/* Smaller screens: floating button that opens the outline in a Sheet.
          It sits above the floating action bar (bottom-20) so they don't overlap. */}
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
              aria-label="Open entity outline"
              className="fixed bottom-20 right-4 z-20 size-12 rounded-full shadow-lg 2xl:hidden"
            >
              <ListTree size={22} aria-hidden="true" />
            </Button>
          }
        />

        <SheetContent
          side="right"
          className="w-72 border-l border-[color:var(--entity-minimap-border)] bg-[color:var(--entity-minimap-background)] text-[color:var(--entity-minimap-title-color)] backdrop-blur-sm"
        >
          <SheetHeader>
            <SheetTitle className="text-[color:var(--entity-minimap-title-color)]">
              Outline
            </SheetTitle>
          </SheetHeader>

          <nav
            aria-label="Entity outline"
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
