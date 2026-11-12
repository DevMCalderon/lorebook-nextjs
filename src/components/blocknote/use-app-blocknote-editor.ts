"use client";

import { useEffect, useRef, useState } from "react";
import {
  useCreateBlockNote,
  useEditorChange,
  useEditorSelectionChange,
} from "@blocknote/react";
import type { Block, BlockNoteEditor } from "@blocknote/core";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import {
  addHeadingPrefixesToBlocks,
  collectBlockStates,
  containsPrefixedHeadingHtml,
  type BlockState,
} from "@/lib/heading-prefix";
import {
  adjustHeadingCursor,
  normalizeChangedHeadings,
} from "./heading-editor-utils";

type Options = {
  initialContent?: Block[];
  onChange?: (editor: BlockNoteEditor) => void;
};

export function useAppBlockNoteEditor({ initialContent, onChange }: Options) {
  // Las entries antiguas no llevan el prefijo "# " en el texto de los
  // encabezados, así que lo normalizamos una sola vez al crear el editor.
  const [normalizedInitialContent] = useState(() =>
    initialContent && initialContent.length > 0
      ? addHeadingPrefixesToBlocks(initialContent)
      : undefined,
  );

  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const editor = useCreateBlockNote({
    schema: entryEditorSchema,
    initialContent: normalizedInitialContent,
    pasteHandler: ({ event, defaultPasteHandler }) => {
      const html = event.clipboardData?.getData("text/html");
      if (html && containsPrefixedHeadingHtml(html)) {
        return defaultPasteHandler({ prioritizeMarkdownOverHTML: false });
      }

      return defaultPasteHandler();
    },
  });

  const previousBlockStatesRef = useRef<Map<string, BlockState> | null>(null);

  if (previousBlockStatesRef.current === null) {
    previousBlockStatesRef.current = collectBlockStates(editor.document);
  }

  useEditorChange(() => {
    const previousStates = previousBlockStatesRef.current;
    if (previousStates) {
      previousBlockStatesRef.current = normalizeChangedHeadings(
        editor,
        previousStates,
      );
    }

    adjustHeadingCursor(editor);
    onChangeRef.current?.(editor);
  }, editor);

  // Algunos comandos (como el menú "/") mueven el cursor al inicio del bloque
  // después de convertirlo en encabezado. Corregimos la posición también en
  // esos cambios de selección.
  useEditorSelectionChange(() => {
    adjustHeadingCursor(editor);
  }, editor);

  return editor;
}
