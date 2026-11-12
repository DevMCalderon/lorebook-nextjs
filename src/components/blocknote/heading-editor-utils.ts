import type { Block, BlockNoteEditor } from "@blocknote/core";
import type { ClipboardEvent } from "react";
import {
  collectBlockStates,
  containsPrefixedHeadingHtml,
  getHeadingPrefix,
  getInlineContentText,
  removeDuplicatedHeadingPrefix,
  withHeadingPrefix,
  type BlockState,
} from "@/lib/heading-prefix";

export function normalizeChangedHeadings(
  editor: BlockNoteEditor,
  previousStates: Map<string, BlockState>,
): Map<string, BlockState> {
  const currentStates = collectBlockStates(editor.document);

  for (const [blockId, currentState] of currentStates) {
    if (currentState.type !== "heading") continue;

    const previousState = previousStates.get(blockId);
    const isNewHeading = previousState?.type !== "heading";
    const levelChanged =
      previousState?.type === "heading" &&
      previousState.level !== currentState.level;

    if (!isNewHeading && !levelChanged) continue;

    const block = editor.getBlock(blockId);
    if (!block || block.type !== "heading") continue;

    const blockWithPrefix = withHeadingPrefix(block);
    if (blockWithPrefix.content !== block.content) {
      editor.updateBlock(block, { content: blockWithPrefix.content });
    }
  }

  return collectBlockStates(editor.document);
}

function getActiveTextBlock(editor: BlockNoteEditor): Block | undefined {
  try {
    return editor.getTextCursorPosition().block;
  } catch {
    // BlockNote lanza un error si la selección no está dentro de un bloque de texto.
    return undefined;
  }
}

export function adjustHeadingCursor(editor: BlockNoteEditor) {
  if (!editor.isFocused()) return;

  const activeBlock = getActiveTextBlock(editor);
  if (!activeBlock || activeBlock.type !== "heading") return;

  const text = getInlineContentText(activeBlock.content);
  if (text !== getHeadingPrefix(activeBlock.props.level)) return;

  // Si el cursor está al inicio de un encabezado que solo tiene el prefijo
  // (por ejemplo, al crearlo con el menú "/"), lo movemos detrás del prefijo.
  const selection = window.getSelection();
  const editorElement = editor.domElement;
  if (
    !selection ||
    !selection.isCollapsed ||
    selection.anchorOffset !== 0 ||
    !editorElement ||
    !selection.anchorNode ||
    !editorElement.contains(selection.anchorNode)
  ) {
    return;
  }

  editor.setTextCursorPosition(activeBlock, "end");
}

export function fixCopiedHeadingMarkdown(
  event: ClipboardEvent<HTMLDivElement>,
) {
  const clipboardData = event.clipboardData;
  if (!clipboardData) return;

  const html = clipboardData.getData("text/html");
  if (!containsPrefixedHeadingHtml(html)) return;

  const plainText = clipboardData.getData("text/plain");
  const fixedPlainText = removeDuplicatedHeadingPrefix(plainText);
  if (fixedPlainText !== plainText) {
    clipboardData.setData("text/plain", fixedPlainText);
  }
}
