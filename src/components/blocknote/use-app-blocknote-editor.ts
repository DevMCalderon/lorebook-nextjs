"use client";

import { useEffect, useRef, useState } from "react";
import {
  useCreateBlockNote,
  useEditorChange,
  useEditorSelectionChange,
} from "@blocknote/react";
import type {
  Block,
  BlockNoteEditor,
  BlockNoteEditorOptions,
} from "@blocknote/core";
import { withCollaboration } from "@blocknote/core/yjs";
import { ySyncPluginKey } from "y-prosemirror";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import { entryEditorSchema } from "@/components/entry-editor-schema";
import { PersistentYUndoExtension } from "@/components/blocknote/persistent-y-undo";
import { DEFAULT_DOCUMENT_FRAGMENT } from "@/lib/collaboration/yjs-document";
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

export type CollaborationSettings = {
  doc: Y.Doc;
  awareness: Awareness;
  user: { id: string; name: string; color: string };
  fragmentName?: string;
};

type Options = {
  initialContent?: Block[];
  collaboration?: CollaborationSettings;
  onChange?: (editor: BlockNoteEditor) => void;
};

export function useAppBlockNoteEditor({
  initialContent,
  collaboration,
  onChange,
}: Options) {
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

  const baseOptions: Partial<
    BlockNoteEditorOptions<
      typeof entryEditorSchema.blockSchema,
      typeof entryEditorSchema.inlineContentSchema,
      typeof entryEditorSchema.styleSchema
    >
  > = {
    schema: entryEditorSchema,
    ...(collaboration ? {} : { initialContent: normalizedInitialContent }),
    pasteHandler: ({ event, defaultPasteHandler }) => {
      const html = event.clipboardData?.getData("text/html");
      if (html && containsPrefixedHeadingHtml(html)) {
        return defaultPasteHandler({ prioritizeMarkdownOverHTML: false });
      }
      return defaultPasteHandler();
    },
  };

  const editor = useCreateBlockNote(
    collaboration
      ? withCollaboration({
          ...baseOptions,
          // Se registra antes que CollaborationExtension para que la
          // deduplicación por clave use esta versión de yUndo.
          extensions: [PersistentYUndoExtension()],
          collaboration: {
            fragment: collaboration.doc.getXmlFragment(
              collaboration.fragmentName ?? DEFAULT_DOCUMENT_FRAGMENT,
            ),
            user: collaboration.user,
            provider: { awareness: collaboration.awareness },
          },
        })
      : baseOptions,
    collaboration ? [collaboration.doc] : [],
  );

  const previousBlockStatesRef = useRef<Map<string, BlockState> | null>(null);

  if (previousBlockStatesRef.current === null) {
    previousBlockStatesRef.current = collectBlockStates(editor.document);
  }

  // Al reemplazar el documento (reset/restauración) el editor se recrea; las
  // referencias del documento anterior no deben compararse con el nuevo.
  useEffect(() => {
    previousBlockStatesRef.current = collectBlockStates(editor.document);
  }, [editor]);

  useEditorChange(() => {
    const isRemoteChange =
      collaboration !== undefined &&
      ySyncPluginKey.getState(editor.prosemirrorState)?.isChangeOrigin ===
        true;
    const previousStates = previousBlockStatesRef.current;

    if (isRemoteChange) {
      // El texto remoto ya trae el prefijo; no debemos volver a insertarlo.
      previousBlockStatesRef.current = collectBlockStates(editor.document);
    } else if (previousStates) {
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
