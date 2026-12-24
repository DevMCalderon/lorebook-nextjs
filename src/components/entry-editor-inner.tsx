"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Block } from "@blocknote/core";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";

import type { SceneListItem } from "@/app/entries/scenes/actions/scene-types";
import { EntryScenes } from "@/app/entries/scenes/components/entry-scenes";
import { AppBlockNoteView } from "@/components/blocknote/app-blocknote-view";
import { createNewSectionBlocks } from "@/components/blocknote/new-section-blocks";
import { useAppBlockNoteEditor } from "@/components/blocknote/use-app-blocknote-editor";
import {
  createEntry,
  getEntryTitle,
  setEntryParent,
  updateEntry,
  updateEntryTitle,
} from "@/app/entries/actions/entry-actions";
import { CollaborationStatusIndicator } from "@/components/collaboration-status-indicator";
import { SectionHeadingButton } from "@/components/section-heading-button";
import { Input } from "@/components/ui/input";
import {
  EntryParentSelect,
  type ParentCandidate,
} from "@/components/entry-parent-select";
import { BackLink } from "@/components/back-link";
import { EntryExplorerPanel } from "@/components/entry-explorer-panel";
import { EntryExplorerSheet } from "@/components/entry-explorer-sheet";
import { EntryFindBar } from "@/components/entry-find-bar";
import { EntryMinimap } from "@/components/entry-minimap";
import {
  GuardedLink,
  useRegisterNavigationGuard,
} from "@/components/navigation-guard";
import { SaveStatusIndicator } from "@/components/save-status-indicator";
import { useCollaborativeEntry } from "@/hooks/use-collaborative-entry";
import { useDebouncedSave, type SaveStatus } from "@/hooks/use-debounced-save";
import { useSectionHeadingLevel } from "@/hooks/use-section-heading-level";
import type { CollaborationStatus } from "@/lib/collaboration/client-session";
import {
  ENTRY_TITLE_TOO_LONG_MESSAGE,
  isEntryTitleWithinLimit,
} from "@/lib/entry-title";
import type { EntryListItem } from "@/lib/entry-tree";
import type { SectionHeadingLevel } from "@/lib/section-heading-levels";
import { hasPendingSave } from "@/lib/save-status";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  markEntryCreatedInThisSession,
  wasEntryCreatedInThisSession,
  clearEntryCreatedInThisSession,
} from "./entry-editor-session";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EllipsisVertical,
  Pencil,
  Redo2,
  RotateCcwClock,
  Search,
  Undo2,
  FileText,
} from "lucide-react";
import Container from "./container";
import MenuSeparator from "./menu-separator";

type Props = {
  entryId?: string;
  initialName?: string;
  initialContent?: Block[];
  initialYdocState?: string | null;
  initialDocVersion?: number;
  initialDocGeneration?: number;
  accountName?: string | null;
  collaborationPollIntervalMs?: number;
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
  entries?: EntryListItem[];
  initialScenes?: SceneListItem[];
  initialSectionHeadingLevel: SectionHeadingLevel;
};

const DOUBLE_TAP_DELAY_MS = 300;
const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)"; // breakpoint lg de Tailwind

class EntryTitleValidationError extends Error {}
class EntrySaveError extends Error {}

function combineSaveStatus(
  localStatus: SaveStatus,
  collaborationStatus: CollaborationStatus | null,
): CollaborationStatus {
  if (localStatus === "saving") return "saving";
  if (collaborationStatus === "error") return "error";
  if (collaborationStatus === "offline") return "offline";
  if (localStatus === "unsaved") return "pending";
  return collaborationStatus ?? "connecting";
}

function subscribeToDesktopQuery(onChange: () => void) {
  const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mediaQuery.addEventListener("change", onChange);
  return () => mediaQuery.removeEventListener("change", onChange);
}

function getIsDesktopSnapshot() {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function useIsDesktop() {
  // En escritorio el editor siempre es editable: se deriva del ancho,
  // no del estado del botón de editar.
  return useSyncExternalStore(
    subscribeToDesktopQuery,
    getIsDesktopSnapshot,
    () => false,
  );
}

export function EntryEditorInner({
  entryId,
  initialName,
  initialContent,
  initialYdocState = null,
  initialDocVersion = 0,
  initialDocGeneration = 0,
  accountName = null,
  collaborationPollIntervalMs = 3000,
  initialParentId = null,
  parentCandidates = [],
  entries,
  initialScenes = [],
  initialSectionHeadingLevel,
}: Props) {
  const router = useRouter();
  const [name, setName] = useState(initialName ?? "");
  const isDesktop = useIsDesktop();
  const [isEditingOnMobile, setIsEditingOnMobile] = useState(
    () => !entryId || wasEntryCreatedInThisSession(entryId),
  );
  const isEditing = isDesktop || isEditingOnMobile;
  const [parentId, setParentId] = useState<string | null>(initialParentId);
  const [parentError, setParentError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const {
    level: sectionHeadingLevel,
    error: sectionHeadingLevelError,
    isSaving: isSavingSectionHeadingLevel,
    changeLevel: handleSectionHeadingLevelChange,
  } = useSectionHeadingLevel(initialSectionHeadingLevel);

  // Estado con el id, solo para dibujar en pantalla (por ejemplo, mostrar el botón de historial).
  // Empieza con el id que llega por props (undefined si la ficha es nueva).
  const [savedEntryId, setSavedEntryId] = useState(entryId);

  // El explorador de escritorio se muestra abierto al entrar a una entry.
  // En móvil el estado no afecta al Sheet, que mantiene su propio control.
  const [isExplorerOpen, setIsExplorerOpen] = useState(true);
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState(0);

  // Guardamos el id en una "caja" que no se resetea entre renders,
  // porque puede cambiar (de "sin id" a "con id") sin que React vuelva a montar el componente.
  const currentIdRef = useRef(entryId);
  const nameRef = useRef(initialName ?? "");
  const parentIdRef = useRef<string | null>(initialParentId);
  const contentRef = useRef<Block[]>(initialContent ?? []);
  const lastContentTapRef = useRef(0);
  const isMountedRef = useRef(true);
  // Durante un guardado explícito de navegación no queremos redirigir la
  // pestaña a la ficha recién creada: el usuario ya eligió otro destino.
  const skipCreateRedirectRef = useRef(false);
  const [isTitleFocused, setIsTitleFocused] = useState(false);
  // El nombre del servidor solo se aplica a la interfaz cuando llega un valor
  // nuevo; si el usuario está escribiendo o guardando, esperamos a que termine.
  const lastServerEntryNameRef = useRef(initialName ?? "");
  const pendingRemoteEntryNameRef = useRef<string | null>(null);
  const pendingRemoteEntryNameRevisionRef = useRef(-1);
  const processedServerEntryNameRevisionRef = useRef(0);
  const localEntryNameRevisionRef = useRef(0);
  const awaitingTitleReconciliationRef = useRef(false);

  const {
    collaboration,
    snapshot: collaborationSnapshot,
    getLatestSnapshot,
    confirmServerEntryName,
    flush: flushCollaboration,
    retry: retryCollaboration,
  } = useCollaborativeEntry({
    entryId: entryId ?? null,
    initialYdocState,
    initialContent,
    initialVersion: initialDocVersion,
    initialGeneration: initialDocGeneration,
    initialName: initialName ?? "",
    accountName,
    pollIntervalMs: collaborationPollIntervalMs,
  });

  useEffect(() => {
    // Strict Mode ejecuta limpieza y un segundo montaje en desarrollo: hay
    // que restaurar el ref para que la entry recién creada siga montada.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const performSave = useCallback(async () => {
    const content = contentRef.current;
    const currentName = nameRef.current; // <- lee siempre el valor más reciente
    if (!isEntryTitleWithinLimit(currentName)) {
      setSaveError(ENTRY_TITLE_TOO_LONG_MESSAGE);
      throw new EntryTitleValidationError();
    }
    const localNameRevision = localEntryNameRevisionRef.current;

    if (currentIdRef.current) {
      if (entryId) {
        const savedEntryId = currentIdRef.current;
        await updateEntryTitle(savedEntryId, currentName);

        // Cualquier título remoto observado hasta aquí pudo leerse antes de
        // esta escritura; la lectura fresca decide qué quedó en el servidor.
        const confirmationRevision =
          getLatestSnapshot()?.serverEntryNameRevision ?? 0;
        if (
          pendingRemoteEntryNameRevisionRef.current <= confirmationRevision
        ) {
          pendingRemoteEntryNameRef.current = null;
          pendingRemoteEntryNameRevisionRef.current = -1;
        }

        const readStartRevision =
          getLatestSnapshot()?.serverEntryNameRevision ?? 0;
        try {
          // El orden de llegada de las respuestas no ordena las escrituras:
          // una lectura fresca confirma qué título quedó realmente en el
          // servidor y lo deja pendiente aunque el sondeo ya lo hubiera visto.
          const latestEntryName = await getEntryTitle(savedEntryId);
          const currentRevision =
            getLatestSnapshot()?.serverEntryNameRevision ?? 0;
          if (localEntryNameRevisionRef.current === localNameRevision) {
            if (currentRevision !== readStartRevision) {
              awaitingTitleReconciliationRef.current = true;
            } else if (latestEntryName !== null) {
              // La confirmación es un título nuevo aunque coincida con el
              // último sondeo; fuerza su aplicación al terminar el guardado.
              awaitingTitleReconciliationRef.current = true;
              confirmServerEntryName(latestEntryName);
            }
          }
        } catch {
          // El guardado ya quedó confirmado; no reutilizamos pendientes
          // ambiguos y el próximo sondeo reconciliará el título.
          if (localEntryNameRevisionRef.current === localNameRevision) {
            awaitingTitleReconciliationRef.current = true;
          }
        }
      } else {
        // La ficha nació en esta pantalla y su editor colaborativo todavía no
        // existe (aparece al remontar en /entries/[id]): sin canal Yjs, lo
        // escrito durante la creación solo se conserva guardando el cuerpo
        // completo.
        const result = await updateEntry(
          currentIdRef.current,
          currentName,
          content,
        );
        if (!result.ok) {
          // Lanza para que el guardado quede pendiente y se muestre el error.
          throw new EntrySaveError(result.error);
        }
      }
      if (isMountedRef.current) setSaveError(null);
    } else {
      const newId = await createEntry(
        currentName,
        content,
        parentIdRef.current,
      );
      currentIdRef.current = newId;
      markEntryCreatedInThisSession(newId);

      // Si la entry se creó mientras el usuario navegaba fuera, no lo
      // devolvemos al editor: el contenido ya quedó guardado.
      if (isMountedRef.current) {
        setSaveError(null);
        setSavedEntryId(newId); // <- hace que aparezca el botón de historial
        if (!skipCreateRedirectRef.current) {
          router.replace(`/entries/${newId}`);
        }
      }
    }
  }, [entryId, getLatestSnapshot, confirmServerEntryName, router]);

  const {
    status: localSaveStatus,
    scheduleSave,
    flush: flushLocalSave,
  } = useDebouncedSave(performSave, {
    onError: (error) => {
      if (error instanceof EntryTitleValidationError) return;
      setSaveError(
        error instanceof EntrySaveError
          ? error.message
          : "Could not save your changes. Please try again.",
      );
    },
  });

  const flushForNavigation = useCallback(async () => {
    skipCreateRedirectRef.current = true;
    try {
      await flushLocalSave();
      await flushCollaboration();
    } finally {
      skipCreateRedirectRef.current = false;
    }
  }, [flushLocalSave, flushCollaboration]);

  const hasPendingEditorChanges =
    hasPendingSave(localSaveStatus) ||
    (collaborationSnapshot?.hasPendingChanges ?? false);

  useRegisterNavigationGuard({
    isDirty: hasPendingEditorChanges,
    flush: flushForNavigation,
    onError: setSaveError,
  });

  const editor = useAppBlockNoteEditor({
    initialContent,
    collaboration: collaboration ?? undefined,
    onChange: (currentEditor) => {
      contentRef.current = currentEditor.document;
      setSaveError(null);
      // En una entry existente el contenido viaja por el canal Yjs; el
      // autosave local queda solo para crear fichas nuevas.
      if (!collaboration) scheduleSave();
    },
  });

  // Sincroniza el título cuando otra pestaña lo cambia. Es last-write-wins:
  // nunca pisamos lo que el usuario está escribiendo en ese momento.
  const serverEntryName = collaborationSnapshot?.serverEntryName;
  const serverEntryNameRevision =
    collaborationSnapshot?.serverEntryNameRevision ?? 0;
  useEffect(() => {
    if (!entryId || serverEntryName === undefined) return;
    if (
      serverEntryNameRevision <= processedServerEntryNameRevisionRef.current
    ) {
      return;
    }
    processedServerEntryNameRevisionRef.current = serverEntryNameRevision;

    const shouldForceReconcile = awaitingTitleReconciliationRef.current;
    awaitingTitleReconciliationRef.current = false;
    if (
      !shouldForceReconcile &&
      serverEntryName === lastServerEntryNameRef.current
    ) {
      return;
    }

    lastServerEntryNameRef.current = serverEntryName;
    if (isTitleFocused || hasPendingSave(localSaveStatus)) {
      pendingRemoteEntryNameRef.current = serverEntryName;
      pendingRemoteEntryNameRevisionRef.current = serverEntryNameRevision;
      return;
    }

    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    if (nameRef.current === serverEntryName) return;
    nameRef.current = serverEntryName;
    setName(serverEntryName);
  }, [
    entryId,
    serverEntryName,
    serverEntryNameRevision,
    isTitleFocused,
    localSaveStatus,
  ]);

  useEffect(() => {
    if (!entryId || isTitleFocused || hasPendingSave(localSaveStatus)) return;

    const pendingName = pendingRemoteEntryNameRef.current;
    if (pendingName === null) return;
    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    if (nameRef.current === pendingName) return;

    nameRef.current = pendingName;
    setName(pendingName);
  }, [entryId, isTitleFocused, localSaveStatus]);

  const collaborationStatus = collaborationSnapshot?.status ?? null;
  const combinedStatus = combineSaveStatus(
    localSaveStatus,
    collaborationStatus,
  );
  const waitingForInitialSeed =
    Boolean(entryId) &&
    initialYdocState === null &&
    collaborationSnapshot !== null &&
    !collaborationSnapshot.initialSyncComplete;
  const initialSeedFailed =
    waitingForInitialSeed &&
    (collaborationStatus === "error" || collaborationStatus === "offline");
  const isTitleTooLong = !isEntryTitleWithinLimit(name);
  const displayedSaveError =
    (isTitleTooLong ? ENTRY_TITLE_TOO_LONG_MESSAGE : null) ??
    saveError ??
    (!waitingForInitialSeed && collaborationStatus === "error"
      ? (collaborationSnapshot?.error ?? "Could not sync")
      : null);

  function handleRetrySync() {
    setSaveError(null);
    void retryCollaboration().catch(() => {
      // El snapshot de colaboración ya refleja el error para la interfaz.
    });
  }

  async function handleParentChange(nextParentId: string | null) {
    const previous = parentIdRef.current;
    parentIdRef.current = nextParentId;
    setParentId(nextParentId);
    setParentError(null);

    if (!currentIdRef.current) return;

    const result = await setEntryParent(currentIdRef.current, nextParentId);
    if (!result.ok) {
      parentIdRef.current = previous;
      setParentId(previous);
      setParentError(result.error);
    }
  }

  function handleNameChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = e.target.value;
    localEntryNameRevisionRef.current += 1;
    pendingRemoteEntryNameRef.current = null;
    pendingRemoteEntryNameRevisionRef.current = -1;
    awaitingTitleReconciliationRef.current = false;
    setName(value); // actualiza lo que se VE en pantalla
    nameRef.current = value; // actualiza lo que se GUARDA (al instante, sin esperar)
    setSaveError(null);
    if (!isEntryTitleWithinLimit(value)) return;
    scheduleSave();
  }

  // Mantiene el título de la pestaña del navegador sincronizado mientras se
  // edita el nombre, sin esperar a recargar la página. Si todavía no hay
  // nombre (ficha nueva sin título), se deja el título que puso el servidor.
  useEffect(() => {
    if (!name) return;
    document.title = `${name} - Lorebook`;
  }, [name]);

  // Ctrl/Cmd+F abre el buscador de la entry en lugar del buscador del navegador.
  useEffect(() => {
    function handleFindShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return;
      }

      // No abrimos el buscador por encima de un diálogo visible.
      const openDialog = document.querySelector('[role="dialog"]');
      if (openDialog && openDialog.getClientRects().length > 0) return;

      event.preventDefault();
      setIsFindOpen(true);
      // Si la barra ya estaba abierta, este cambio vuelve a enfocar el input.
      setFindFocusRequest((request) => request + 1);
    }

    window.addEventListener("keydown", handleFindShortcut);
    return () => window.removeEventListener("keydown", handleFindShortcut);
  }, []);

  // Después de deshacer/rehacer devolvemos el foco al editor para seguir escribiendo.
  function handleUndo() {
    editor.undo();
    editor.focus();
  }

  function handleRedo() {
    editor.redo();
    editor.focus();
  }

  // Inserta la sección nueva por encima del primer bloque existente y deja el
  // cursor al final del heading para escribir el título de inmediato.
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

  function handleScrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleScrollToBottom() {
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "smooth",
    });
  }

  function enterEditingMode() {
    // Forzamos el commit para que BlockNote ya sea editable al llamar a focus().
    // Todo ocurre dentro del gesto del usuario: iOS no abre el teclado si
    // focus() se ejecuta después de que el gesto haya terminado.
    flushSync(() => setIsEditingOnMobile(true));
    editor.focus();
  }

  function exitEditingMode() {
    editor.blur(); // cierra el teclado del móvil
    setIsEditingOnMobile(false);
    // Si la entry se creó en esta pestaña, al reabrirla debe verse en modo lectura.
    if (savedEntryId) clearEntryCreatedInThisSession(savedEntryId);
  }

  function handleContentTap(event: React.MouseEvent<HTMLDivElement>) {
    if (isEditing) return;
    if ((event.target as Element).closest("a, button")) return;

    const now = Date.now();
    if (now - lastContentTapRef.current > DOUBLE_TAP_DELAY_MS) {
      lastContentTapRef.current = now;
      return;
    }

    lastContentTapRef.current = 0;
    enterEditingMode();
  }

  return (
    // pb-24 deja espacio al final para que los botones flotantes del esquema y
    // del explorador (en pantallas pequeñas) no tapen el último texto.
    <div className="flex flex-col gap-1 pb-24" data-entry-palette>
      {/* Barra superior: se queda pegada arriba mientras haces scroll. Al ser "sticky"
          ocupa su propio espacio, así que no tapa el título de la ficha. */}
      <div
        className={cn(
          "sticky top-12 z-30 flex flex-col w-full items-center self-center px-2 py-1 text-foreground shadow-sm gap-1 bg-background overflow-scroll lg:overflow-hidden transition-[padding] duration-200",
          entries && isExplorerOpen && "xl:pl-88 xl:pr-16 2xl:pr-56",
        )}
      >
        <div className="w-full flex flex-row justify-between items-center max-w-6xl">
          <div className="flex gap-1.5" aria-label="Home link">
            {/* backlink */}
            <BackLink
              className="button"
              onClick={(event) => {
                // En escritorio siempre navega; en móvil editando, el primer
                // tap solo vuelve al modo lectura.
                if (isDesktop || !isEditingOnMobile) return;
                event.preventDefault();
                exitEditingMode();
              }}
            />

            {/* entry name input */}
            <Input
              type="text"
              value={name}
              onChange={handleNameChange}
              onFocus={() => setIsTitleFocused(true)}
              onBlur={() => setIsTitleFocused(false)}
              readOnly={!isEditing}
              aria-invalid={isTitleTooLong || undefined}
              placeholder="Untitled"
              title="Document title"
              className="text-lg! md:text-xl! font-semibold focus-visible:border-none focus-visible:ring-1 border-[0.5] border-transparent hover:border hover:border-border text-ellipsis w-30 max-w-full min-w-0 md:w-auto md:max-w-96 md:field-sizing-content text-foreground/70 placeholder:text-foreground/40 bg-input/20!"
            />

            <MenuSeparator />

            {/* Undo button */}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Undo"
              title="Undo"
              className="button"
              disabled={!isEditing}
              onClick={handleUndo}
            >
              <Undo2 className="size-4" />
            </Button>

            {/* Redo button */}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Redo"
              title="Redo"
              className="button"
              disabled={!isEditing}
              onClick={handleRedo}
            >
              <Redo2 className="size-4" />
            </Button>

            {/* Find in entry */}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Find in entry"
              title="Find in entry (Ctrl/Cmd+F)"
              aria-pressed={isFindOpen}
              className="button"
              onClick={() => setIsFindOpen((isOpen) => !isOpen)}
            >
              <Search className="size-4" />
            </Button>

            <MenuSeparator />
          </div>

          <div className="flex items-center gap-1.5">
            {/* Display more options */}
            <EllipsisVertical className="size-4 mx-1.5" />

            {entryId ? (
              <CollaborationStatusIndicator
                status={combinedStatus}
                error={collaborationSnapshot?.error ?? saveError}
                onRetry={handleRetrySync}
                hasPendingChanges={hasPendingEditorChanges}
                className="mx-1.5"
              />
            ) : (
              <SaveStatusIndicator
                status={localSaveStatus}
                className="mx-1.5"
              />
            )}

            {/* history versions */}
            {savedEntryId ? (
              <Button
                variant="ghost"
                size="icon"
                nativeButton={false}
                title="Version history"
                aria-label="Version history"
                className="button"
                render={
                  <GuardedLink href={`/entries/${savedEntryId}/history`}>
                    <RotateCcwClock className="size-6" />
                  </GuardedLink>
                }
              ></Button>
            ) : (
              // Mientras la ficha no tiene id, reservamos el espacio del botón de historial
              // (invisible y desactivado) para que la barra no se mueva al aparecer.
              <Button
                variant="ghost"
                size="icon"
                disabled
                tabIndex={-1}
                aria-hidden="true"
                className="invisible"
              >
                <RotateCcwClock className="size-4" />
              </Button>
            )}

            <MenuSeparator />

            {/* Select parent entry */}
            <div className="flex flex-col" inert={!isEditing}>
              <EntryParentSelect
                value={parentId}
                candidates={parentCandidates}
                onChange={(next) => {
                  void handleParentChange(next);
                }}
                className="max-w-48 bg-input/30 text-foreground/70"
              />
              {parentError ? (
                <span
                  className="max-w-48 truncate text-xs text-destructive"
                  role="alert"
                  title={parentError}
                >
                  {parentError}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <EntryFindBar
          editor={editor}
          isOpen={isFindOpen}
          editable={isEditing}
          focusRequest={findFocusRequest}
          onClose={() => setIsFindOpen(false)}
        />
      </div>

      {displayedSaveError ? (
        <p role="alert" className="px-4 text-sm text-destructive">
          {displayedSaveError}
        </p>
      ) : null}

      <div
        className={cn(
          // touch-manipulation evita el zoom del navegador al hacer doble tap.
          "transition-[padding] duration-200 touch-manipulation",
          entries && isExplorerOpen && "xl:pl-88 xl:pr-16 2xl:pr-56",
        )}
        onClick={handleContentTap}
      >
        <Container className="max-w-4xl! mt-0 flex flex-col gap-4">
          {savedEntryId ? (
            <EntryScenes
              key={savedEntryId}
              entryId={savedEntryId}
              initialScenes={initialScenes}
            />
          ) : null}
          {/* separator */}
          <div className="h-px w-full bg-border" />
          {/* entry content */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold flex items-center gap-2"><FileText className="size-4" /> Entry content:</h2>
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
            {waitingForInitialSeed ? (
              initialSeedFailed ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-3 rounded-md border border-border p-4 text-sm text-destructive"
                >
                  <span>Could not load the collaborative document.</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRetrySync}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div
                  aria-busy="true"
                  aria-label="Loading entry content"
                  className="flex flex-col gap-2 py-2"
                >
                  <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-full animate-pulse rounded bg-muted" />
                  <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                </div>
              )
            ) : (
              <AppBlockNoteView editor={editor} editable={isEditing} />
            )}
          </div>
        </Container>
      </div>

      <div className="fixed bottom-1 right-14 z-20 flex flex-row gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Scroll to top"
          title="Scroll to top"
          className="size-10 rounded-full shadow-lg bg-background/80!"
          onClick={handleScrollToTop}
        >
          <ChevronUp size={4} aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Scroll to bottom"
          title="Scroll to bottom"
          className="size-10 rounded-full shadow-lg bg-background/80!"
          onClick={handleScrollToBottom}
        >
          <ChevronDown size={4} aria-hidden="true" />
        </Button>
      </div>

      {/* boton editar entry */}
      <Button
        variant="default"
        size="icon-lg"
        aria-label={isEditing ? "Finish editing" : "Edit entry"}
        aria-pressed={isEditing}
        title={isEditing ? "Finish editing" : "Edit entry"}
        className="fixed bottom-15 right-4 z-30 rounded-full shadow-lg bg-primary/90 text-background lg:hidden size-13 hover:bg-primary"
        onClick={() =>
          isEditingOnMobile ? exitEditingMode() : enterEditingMode()
        }
      >
        {isEditing ? (
          <Eye aria-hidden="true" />
        ) : (
          <Pencil className="size-4" aria-hidden="true" />
        )}
      </Button>

      <EntryMinimap editor={editor} />

      {entries ? (
        <>
          <EntryExplorerPanel
            entries={entries}
            currentEntryId={savedEntryId}
            isOpen={isExplorerOpen}
            onOpenChange={setIsExplorerOpen}
          />
          <EntryExplorerSheet entries={entries} currentEntryId={savedEntryId} />
        </>
      ) : null}
    </div>
  );
}
