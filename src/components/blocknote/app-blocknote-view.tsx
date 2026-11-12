"use client";

import type { BlockNoteEditor } from "@blocknote/core";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "@/components/entry-editor.css";
import { cn } from "@/lib/utils";
import { fixCopiedHeadingMarkdown } from "./heading-editor-utils";

type Props = {
  editor: BlockNoteEditor;
  editable?: boolean;
  className?: string;
  variant?: "entry" | "fragment";
};

export function AppBlockNoteView({
  editor,
  editable = true,
  className,
  variant = "entry",
}: Props) {
  return (
    <BlockNoteView
      editor={editor}
      editable={editable}
      data-entry-editor
      data-fragment-editor={variant === "fragment" ? true : undefined}
      className={cn("w-full text-left", className)}
      onCopy={fixCopiedHeadingMarkdown}
      onCut={fixCopiedHeadingMarkdown}
    />
  );
}
