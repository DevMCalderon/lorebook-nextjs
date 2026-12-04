"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Clapperboard, Plus, X } from "lucide-react";
import { createFragment } from "@/app/entries/scenes/actions/fragment-actions";
import { updateSceneName } from "@/app/entries/scenes/actions/scene-actions";
import type { FragmentData } from "@/app/entries/scenes/actions/scene-types";
import { useRegisterNavigationGuard } from "@/components/navigation-guard";
import { SaveStatusIndicator } from "@/components/save-status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useDebouncedSave,
  type SaveStatus,
} from "@/hooks/use-debounced-save";
import {
  combineSaveStatuses,
  hasPendingSave,
} from "@/lib/save-status";
import {
  FragmentEditor,
  type FragmentEditorHandle,
} from "./fragment-editor";

export type SceneEditorProps = {
  entryId: string;
  sceneId: string;
  initialName: string;
  initialFragments: FragmentData[];
};

export function SceneEditorInner({
  entryId,
  sceneId,
  initialName,
  initialFragments,
}: SceneEditorProps) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [fragments, setFragments] =
    useState<FragmentData[]>(initialFragments);
  const [fragmentStatuses, setFragmentStatuses] = useState<
    Record<string, SaveStatus>
  >({});
  const [isCreatingFragment, setIsCreatingFragment] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameRef = useRef(initialName);
  const fragmentFlushesRef = useRef(new Map<string, () => Promise<void>>());

  async function saveSceneName() {
    await updateSceneName(sceneId, nameRef.current);
  }

  const { status: nameStatus, scheduleSave, flush } = useDebouncedSave(
    saveSceneName,
    {
      onError: () => setError("Could not save the scene."),
    },
  );

  function registerFragmentFlush(
    id: string,
    handle: FragmentEditorHandle | null,
  ) {
    if (handle) {
      fragmentFlushesRef.current.set(id, handle.flush);
    } else {
      fragmentFlushesRef.current.delete(id);
    }
  }

  function handleNameChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setName(value);
    nameRef.current = value;
    setError(null);
    scheduleSave();
  }

  async function handleNewFragment() {
    if (isCreatingFragment || isNavigating) return;

    setIsCreatingFragment(true);
    setError(null);

    try {
      const fragment = await createFragment(sceneId);
      setFragments((current) => [fragment, ...current]);
    } catch {
      setError("Could not create the fragment.");
    } finally {
      setIsCreatingFragment(false);
    }
  }

  async function flushAll() {
    const fragmentFlushes = [...fragmentFlushesRef.current.values()];

    await Promise.all([
      flush(),
      ...fragmentFlushes.map((flushFragment) => flushFragment()),
    ]);
  }

  function handleFragmentStatusChange(id: string, nextStatus: SaveStatus) {
    setFragmentStatuses((current) =>
      current[id] === nextStatus
        ? current
        : { ...current, [id]: nextStatus },
    );
  }

  const saveStatus = combineSaveStatuses([
    nameStatus,
    ...fragments.map((fragment) => fragmentStatuses[fragment.id] ?? "idle"),
  ]);

  useRegisterNavigationGuard({
    isDirty: hasPendingSave(saveStatus),
    flush: flushAll,
    onError: setError,
  });

  async function handleBack() {
    if (isNavigating) return;

    setIsNavigating(true);
    setError(null);

    try {
      // No navegamos hasta que el nombre y todos los fragments pendientes
      // estén guardados. Si algo falla, el usuario sigue en la scena.
      await flushAll();
      router.push(`/entries/${entryId}`);
    } catch {
      setError("Could not save your changes. Please try again.");
      setIsNavigating(false);
    }
  }

  return (
    <div className="mt-4">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title="Back"
          aria-label="Back"
          disabled={isNavigating}
          onClick={() => {
            void handleBack();
          }}
        >
          <X className="size-6" />
        </Button>
        <h1 className="flex items-center gap-2 text-lg font-bold">
          <Clapperboard className="size-4" />
          Scene
        </h1>
        <SaveStatusIndicator status={saveStatus} className="ml-auto" />
      </div>

      <div className="mt-3">
        <Input
          type="text"
          value={name}
          onChange={handleNameChange}
          placeholder="Untitled"
          maxLength={200}
          aria-label="Scene name"
          disabled={isNavigating}
          className="text-lg font-semibold"
        />

        <div className="mt-3 flex items-center gap-2">
          <Button
            type="button"
            onClick={() => {
              void handleNewFragment();
            }}
            disabled={isCreatingFragment || isNavigating}
          >
            <Plus className="size-4" />
            New fragment
          </Button>
        </div>

        {error ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <div className="mt-4 space-y-4">
          {fragments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No fragments yet.</p>
          ) : (
            fragments.map((fragment) => (
              <FragmentEditor
                key={fragment.id}
                ref={(handle) => registerFragmentFlush(fragment.id, handle)}
                fragment={fragment}
                onError={setError}
                onStatusChange={(status) =>
                  handleFragmentStatusChange(fragment.id, status)
                }
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
