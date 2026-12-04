"use client";

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type Ref,
} from "react";
import type { Block } from "@blocknote/core";
import { updateFragment } from "@/app/entries/scenes/actions/fragment-actions";
import type { FragmentData } from "@/app/entries/scenes/actions/scene-types";
import { AppBlockNoteView } from "@/components/blocknote/app-blocknote-view";
import { useAppBlockNoteEditor } from "@/components/blocknote/use-app-blocknote-editor";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  useDebouncedSave,
  type SaveStatus,
} from "@/hooks/use-debounced-save";

export type FragmentEditorHandle = {
  flush: () => Promise<void>;
};

type Props = {
  fragment: FragmentData;
  onError: (message: string | null) => void;
  onStatusChange?: (status: SaveStatus) => void;
  ref?: Ref<FragmentEditorHandle>;
};

export function FragmentEditor({
  fragment,
  onError,
  onStatusChange,
  ref,
}: Props) {
  const [title, setTitle] = useState(fragment.title);
  const titleRef = useRef(fragment.title);
  const contentRef = useRef<Block[]>(fragment.content);

  const { status, scheduleSave, flush } = useDebouncedSave(
    async () => {
      await updateFragment(fragment.id, titleRef.current, contentRef.current);
    },
    { onError: () => onError("Could not save the fragment.") },
  );

  const onStatusChangeRef = useRef(onStatusChange);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  });

  useEffect(() => {
    onStatusChangeRef.current?.(status);
  }, [status]);

  useImperativeHandle(ref, () => ({ flush }), [flush]);

  const editor = useAppBlockNoteEditor({
    initialContent: fragment.content.length > 0 ? fragment.content : undefined,
    onChange: (currentEditor) => {
      contentRef.current = currentEditor.document;
      onError(null);
      scheduleSave();
    },
  });

  function handleTitleChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setTitle(value);
    titleRef.current = value;
    onError(null);
    scheduleSave();
  }

  return (
    <Card className="gap-3 p-3">
      <Input
        type="text"
        value={title}
        onChange={handleTitleChange}
        placeholder="Untitled"
        maxLength={200}
        aria-label="Fragment title"
        className="text-base font-medium"
      />
      <div className="rounded-lg border border-border/60 px-1 py-2">
        <AppBlockNoteView editor={editor} variant="fragment" />
      </div>
    </Card>
  );
}
