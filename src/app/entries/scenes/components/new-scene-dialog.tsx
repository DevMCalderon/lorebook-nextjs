"use client";

// Diálogo de creación de scene: crea la scene y sus fragments de forma
// diferida y traduce los recursos ausentes en errores definitivos.
import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { Plus } from "lucide-react";
import {
  createFragment,
  updateFragment,
} from "@/app/entries/scenes/actions/fragment-actions";
import {
  createScene,
  updateSceneName,
} from "@/app/entries/scenes/actions/scene-actions";
import type { FragmentData } from "@/app/entries/scenes/actions/scene-types";
import { NonRetryableSaveError } from "@/lib/save-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useDebouncedSave } from "@/hooks/use-debounced-save";
import {
  FragmentEditor,
  type FragmentEditorHandle,
} from "./fragment-editor";

type Props = {
  entryId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
};

export function NewSceneDialog({
  entryId,
  open,
  onOpenChange,
  onSaved,
}: Props) {
  const [name, setName] = useState("");
  const [fragments, setFragments] = useState<FragmentData[]>([]);
  const [isCreatingFragment, setIsCreatingFragment] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameRef = useRef("");
  const sceneIdRef = useRef<string | null>(null);
  const sceneCreationRef = useRef<Promise<string> | null>(null);
  const fragmentFlushesRef = useRef(new Map<string, () => Promise<void>>());
  // Identifica la sesión del diálogo. Si se cierra mientras se crea una scene,
  // la respuesta vieja no debe contaminar la siguiente apertura.
  const sessionRef = useRef(0);

  const ensureScene = useCallback(async () => {
    if (sceneIdRef.current) return sceneIdRef.current;
    if (sceneCreationRef.current) return sceneCreationRef.current;

    const session = sessionRef.current;
    const sceneIdPromise = createScene(entryId, nameRef.current)
      .then((result) => {
        if (!result.ok) throw new NonRetryableSaveError(result.error);
        if (session === sessionRef.current) {
          sceneIdRef.current = result.sceneId;
        }
        return result.sceneId;
      })
      .finally(() => {
        if (session === sessionRef.current) {
          sceneCreationRef.current = null;
        }
      });

    sceneCreationRef.current = sceneIdPromise;
    return sceneIdPromise;
  }, [entryId]);

  const saveSceneName = useCallback(async () => {
    const sceneId = await ensureScene();
    const result = await updateSceneName(sceneId, nameRef.current);
    if (!result.ok) throw new NonRetryableSaveError(result.error);
  }, [ensureScene]);

  const { scheduleSave, flush } = useDebouncedSave(saveSceneName, {
    onError: () => setError("Could not save the scene."),
  });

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
    if (isCreatingFragment) return;

    const session = sessionRef.current;
    setIsCreatingFragment(true);
    setError(null);

    try {
      const sceneId = await ensureScene();
      const result = await createFragment(sceneId);
      if (!result.ok) throw new NonRetryableSaveError(result.error);

      if (session === sessionRef.current) {
        setFragments((current) => [result.fragment, ...current]);
      }
    } catch {
      if (session === sessionRef.current) {
        setError("Could not create the fragment.");
      }
    } finally {
      if (session === sessionRef.current) {
        setIsCreatingFragment(false);
      }
    }
  }

  async function flushAll() {
    const fragmentFlushes = [...fragmentFlushesRef.current.values()];

    await Promise.all([
      flush(),
      ...fragmentFlushes.map((flushFragment) => flushFragment()),
    ]);
  }

  async function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      onOpenChange(true);
      return;
    }

    if (isClosing) return;

    setIsClosing(true);
    setError(null);

    try {
      // No cerramos hasta que el nombre y todos los fragments pendientes
      // estén guardados. Si algo falla, la ventana sigue abierta.
      await flushAll();

      if (sceneIdRef.current) {
        onSaved();
      }

      onOpenChange(false);
    } catch {
      setError("Could not save your changes. Please try again.");
    } finally {
      setIsClosing(false);
    }
  }

  function handleOpenChangeComplete(isOpen: boolean) {
    if (isOpen) return;

    sessionRef.current += 1;
    sceneIdRef.current = null;
    sceneCreationRef.current = null;
    nameRef.current = "";
    fragmentFlushesRef.current.clear();
    setName("");
    setFragments([]);
    setError(null);
    setIsCreatingFragment(false);
    setIsClosing(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        void handleOpenChange(nextOpen);
      }}
      onOpenChangeComplete={handleOpenChangeComplete}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New scene</DialogTitle>
          <DialogDescription className="sr-only">
            Name the scene and add its fragments.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <Input
            type="text"
            value={name}
            onChange={handleNameChange}
            placeholder="Untitled"
            maxLength={200}
            aria-label="Scene name"
            disabled={isClosing}
            className="text-lg font-semibold"
          />

          <div className="mt-3 flex items-center gap-2">
            <Button
              type="button"
              onClick={() => {
                void handleNewFragment();
              }}
              disabled={isCreatingFragment || isClosing}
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
              <p className="text-sm text-muted-foreground">
                No fragments yet.
              </p>
            ) : (
              fragments.map((fragment) => (
                <FragmentEditor
                  key={fragment.id}
                  ref={(handle) => registerFragmentFlush(fragment.id, handle)}
                  fragment={fragment}
                  onSave={async (title, content) => {
                    const result = await updateFragment(
                      fragment.id,
                      title,
                      content,
                    );
                    if (!result.ok) {
                      throw new NonRetryableSaveError(result.error);
                    }
                  }}
                  onError={setError}
                />
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
