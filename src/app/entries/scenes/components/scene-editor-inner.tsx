"use client";

// Editor de scene: nombre y fragmentos con autosave; los recursos ausentes se
// convierten en errores definitivos para no pausar la cola global.
import { useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Clapperboard, Plus, X } from "lucide-react";
import {
  createFragment,
  updateFragment,
} from "@/app/entries/scenes/actions/fragment-actions";
import { updateSceneName } from "@/app/entries/scenes/actions/scene-actions";
import type { FragmentData } from "@/app/entries/scenes/actions/scene-types";
import {
  useNavigationGuard,
  useRegisterNavigationGuard,
} from "@/components/navigation-guard";
import { SaveStatusIndicator } from "@/components/save-status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useDebouncedSave,
  type SaveStatus,
} from "@/hooks/use-debounced-save";
import { reconcileFragmentOrder } from "@/lib/fragment-order";
import { NonRetryableSaveError } from "@/lib/save-errors";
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

type SceneFragment = {
  localId: string;
  serverId: string | null;
  title: string;
  content: FragmentData["content"];
  createdAt: string | null;
};

export function SceneEditorInner({
  entryId,
  sceneId,
  initialName,
  initialFragments,
}: SceneEditorProps) {
  const router = useRouter();
  const { markNavigationStarted } = useNavigationGuard();
  const [name, setName] = useState(initialName);
  const [fragments, setFragments] = useState<SceneFragment[]>(() =>
    initialFragments.map((fragment) => ({
      localId: fragment.id,
      serverId: fragment.id,
      title: fragment.title,
      content: fragment.content,
      createdAt: fragment.createdAt,
    })),
  );
  const [fragmentStatuses, setFragmentStatuses] = useState<
    Record<string, SaveStatus>
  >({});
  const [isNavigating, setIsNavigating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameRef = useRef(initialName);
  const fragmentFlushesRef = useRef(new Map<string, () => Promise<void>>());
  // Evita crear dos veces un fragment si se guarda antes de que llegue su id.
  const createPromisesRef = useRef(new Map<string, Promise<string>>());

  async function saveSceneName() {
    const result = await updateSceneName(sceneId, nameRef.current);
    if (!result.ok) throw new NonRetryableSaveError(result.error);
  }

  const { status: nameStatus, scheduleSave, flush } = useDebouncedSave(
    saveSceneName,
    {
      saveKey: `scene-name:${sceneId}`,
      onError: () => setError("Could not save the scene."),
    },
  );

  function registerFragmentFlush(
    localId: string,
    handle: FragmentEditorHandle | null,
  ) {
    if (handle) {
      fragmentFlushesRef.current.set(localId, handle.flush);
    } else {
      fragmentFlushesRef.current.delete(localId);
    }
  }

  function handleNameChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setName(value);
    nameRef.current = value;
    setError(null);
    scheduleSave();
  }

  function ensureFragmentCreated(
    localId: string,
    serverId: string | null,
  ): Promise<string> {
    if (serverId) return Promise.resolve(serverId);

    const createPromises = createPromisesRef.current;
    const existing = createPromises.get(localId);
    if (existing) return existing;

    const creation = createFragment(sceneId)
      .then((result) => {
        if (!result.ok) throw new NonRetryableSaveError(result.error);
        const { fragment } = result;
        setFragments((current) =>
          reconcileFragmentOrder(
            current.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    serverId: fragment.id,
                    createdAt: fragment.createdAt,
                  }
                : item,
            ),
          ),
        );
        return fragment.id;
      })
      .catch((creationError: unknown) => {
        // Sin la entrada, el próximo guardado vuelve a intentar la creación.
        createPromises.delete(localId);
        throw creationError;
      });

    createPromises.set(localId, creation);
    return creation;
  }

  async function saveFragment(
    localId: string,
    serverId: string | null,
    title: string,
    content: FragmentData["content"],
  ) {
    const persistedId = await ensureFragmentCreated(localId, serverId);
    const result = await updateFragment(persistedId, title, content);
    if (!result.ok) throw new NonRetryableSaveError(result.error);
  }

  function handleNewFragment() {
    if (isNavigating) return;

    const localId = `local-${crypto.randomUUID()}`;
    setFragments((current) => [
      { localId, serverId: null, title: "", content: [], createdAt: null },
      ...current,
    ]);
    setError(null);

    void ensureFragmentCreated(localId, null).catch(() => {
      setError("Could not create the fragment. Try again.");
    });
  }

  async function flushAll() {
    const fragmentFlushes = [...fragmentFlushesRef.current.values()];

    await Promise.all([
      flush(),
      ...fragmentFlushes.map((flushFragment) => flushFragment()),
    ]);

    // Los fragments sin id del servidor pueden estar creándose o haber
    // fallado (el catch borra su promesa del mapa): se esperan o se reintentan.
    await Promise.all(
      fragments
        .filter((fragment) => fragment.serverId === null)
        .map((fragment) => ensureFragmentCreated(fragment.localId, null)),
    );
  }

  function handleFragmentStatusChange(
    localId: string,
    nextStatus: SaveStatus,
  ) {
    setFragmentStatuses((current) =>
      current[localId] === nextStatus
        ? current
        : { ...current, [localId]: nextStatus },
    );
  }

  const saveStatus = combineSaveStatuses([
    nameStatus,
    ...fragments.map(
      (fragment) => fragmentStatuses[fragment.localId] ?? "idle",
    ),
  ]);

  const hasUnpersistedFragments = fragments.some(
    (fragment) => fragment.serverId === null,
  );

  useRegisterNavigationGuard({
    isDirty: hasPendingSave(saveStatus) || hasUnpersistedFragments,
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
      markNavigationStarted();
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
            onClick={handleNewFragment}
            disabled={isNavigating}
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
                key={fragment.localId}
                ref={(handle) =>
                  registerFragmentFlush(fragment.localId, handle)
                }
                fragment={fragment}
                onSave={(title, content) =>
                  saveFragment(
                    fragment.localId,
                    fragment.serverId,
                    title,
                    content,
                  )
                }
                onError={setError}
                onStatusChange={(status) =>
                  handleFragmentStatusChange(fragment.localId, status)
                }
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
