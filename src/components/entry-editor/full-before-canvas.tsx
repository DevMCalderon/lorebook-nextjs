"use client";

import { FileText } from "lucide-react";
import type { SceneListItem } from "@/app/entries/scenes/actions/scene-types";
import { EntryScenes } from "@/app/entries/scenes/components/entry-scenes";
import { createNewSectionBlocks } from "@/components/blocknote/new-section-blocks";
import { SectionHeadingButton } from "@/components/section-heading-button";
import { useSectionHeadingLevel } from "@/hooks/use-section-heading-level";
import type { SectionHeadingLevel } from "@/lib/section-heading-levels";
import { useEntryEditorFrame } from "./frame";
import { useEntryEditorSession } from "./session";

type Props = {
  initialScenes: SceneListItem[];
  initialSectionHeadingLevel: SectionHeadingLevel;
};

export function FullBeforeCanvas({
  initialScenes,
  initialSectionHeadingLevel,
}: Props) {
  const { entryId, editor } = useEntryEditorSession();
  const { isEditing } = useEntryEditorFrame();
  const {
    level: sectionHeadingLevel,
    error: sectionHeadingLevelError,
    isSaving: isSavingSectionHeadingLevel,
    changeLevel: handleSectionHeadingLevelChange,
  } = useSectionHeadingLevel(initialSectionHeadingLevel);

  // Inserts the new section above the first block and leaves the cursor at the
  // end of the heading so the user can type its title immediately.
  function handleInsertSectionAtTop() {
    const firstBlock = editor.document[0];
    if (!firstBlock) return;

    const [newHeading] = editor.insertBlocks(
      createNewSectionBlocks(sectionHeadingLevel),
      firstBlock,
      "before",
    );
    if (!newHeading) return;

    editor.setTextCursorPosition(newHeading, "end");
    editor.focus();
  }

  return (
    <div className="flex flex-col gap-4">
      <EntryScenes
        key={entryId}
        entryId={entryId}
        initialScenes={initialScenes}
      />
      {/* separator */}
      <div className="h-px w-full bg-border" />
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <FileText className="size-4" /> Entry content:
          </h2>
          <SectionHeadingButton
            level={sectionHeadingLevel}
            disabled={!isEditing}
            isSavingLevel={isSavingSectionHeadingLevel}
            onInsert={handleInsertSectionAtTop}
            onLevelChange={(nextLevel) => {
              void handleSectionHeadingLevelChange(nextLevel);
            }}
          />
        </div>
        {sectionHeadingLevelError ? (
          <p role="alert" className="text-sm text-destructive">
            {sectionHeadingLevelError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
