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
import Link from "next/link";

import { AppBlockNoteView } from "@/components/blocknote/app-blocknote-view";
import { useAppBlockNoteEditor } from "@/components/blocknote/use-app-blocknote-editor";
import {
  createEntry,
  setEntryParent,
  updateEntry,
} from "@/app/entries/actions/entry-actions";
import { Input } from "@/components/ui/input";
import {
  EntryParentSelect,
  type ParentCandidate,
} from "@/components/entry-parent-select";
import { BackLink } from "@/components/back-link";
import { EntryExplorerPanel } from "@/components/entry-explorer-panel";
import { EntryExplorerSheet } from "@/components/entry-explorer-sheet";
import { EntryMinimap } from "@/components/entry-minimap";
import { useDebouncedSave, type SaveStatus } from "@/hooks/use-debounced-save";
import type { EntryListItem } from "@/lib/entry-tree";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EllipsisVertical,
  LoaderCircle,
  MessageCircleMore,
  Pencil,
  Redo2,
  RotateCcwClock,
  SaveCheck,
  SaveOff,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import Container from "./container";
import MenuSeparator from "./menu-separator";

type Props = {
  entryId?: string;
  initialName?: string;
  initialContent?: Block[];
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
  entries?: EntryListItem[];
};

const DOUBLE_TAP_DELAY_MS = 300;
const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)"; // breakpoint lg de Tailwind

// Entries creadas en esta pestaña: al remontar tras router.replace seguimos
// en edición en móvil, en lugar de volver al modo lectura a media escritura.
const entriesCreatedInThisSession = new Set<string>();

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

// Ícono y texto de cada estado de guardado. Se dibujan todos a la vez (solo uno visible)
// para que el área del estado siempre mida lo mismo y la barra no se mueva.
const SAVE_STATUS_DISPLAY: Record<
  SaveStatus,
  { Icon: LucideIcon; label: string }
> = {
  idle: { Icon: MessageCircleMore, label: "No new changes" },
  unsaved: { Icon: SaveOff, label: "Unsaved changes" },
  saving: { Icon: LoaderCircle, label: "Saving..." },
  saved: { Icon: SaveCheck, label: "Saved" },
};

const SAVE_STATUSES = Object.keys(SAVE_STATUS_DISPLAY) as SaveStatus[];

export function EntryEditorInner({
  entryId,
  initialName,
  initialContent,
  initialParentId = null,
  parentCandidates = [],
  entries,
}: Props) {
  const router = useRouter();
  const [name, setName] = useState(initialName ?? "");
  const isDesktop = useIsDesktop();
  const [isEditingOnMobile, setIsEditingOnMobile] = useState(
    () => !entryId || entriesCreatedInThisSession.has(entryId),
  );
  const isEditing = isDesktop || isEditingOnMobile;
  const [parentId, setParentId] = useState<string | null>(initialParentId);
  const [parentError, setParentError] = useState<string | null>(null);

  // Estado con el id, solo para dibujar en pantalla (por ejemplo, mostrar el botón de historial).
  // Empieza con el id que llega por props (undefined si la ficha es nueva).
  const [savedEntryId, setSavedEntryId] = useState(entryId);

  // El explorador de escritorio se muestra abierto al entrar a una entry.
  // En móvil el estado no afecta al Sheet, que mantiene su propio control.
  const [isExplorerOpen, setIsExplorerOpen] = useState(true);

  // Guardamos el id en una "caja" que no se resetea entre renders,
  // porque puede cambiar (de "sin id" a "con id") sin que React vuelva a montar el componente.
  const currentIdRef = useRef(entryId);
  const nameRef = useRef(initialName ?? "");
  const parentIdRef = useRef<string | null>(initialParentId);
  const contentRef = useRef<Block[]>(initialContent ?? []);
  const lastContentTapRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const performSave = useCallback(async () => {
    const content = contentRef.current;
    const currentName = nameRef.current; // <- lee siempre el valor más reciente

    if (currentIdRef.current) {
      await updateEntry(currentIdRef.current, currentName, content);
    } else {
      const newId = await createEntry(
        currentName,
        content,
        parentIdRef.current,
      );
      currentIdRef.current = newId;
      entriesCreatedInThisSession.add(newId);

      // Si la entry se creó mientras el usuario navegaba fuera, no lo
      // devolvemos al editor: el contenido ya quedó guardado.
      if (isMountedRef.current) {
        setSavedEntryId(newId); // <- hace que aparezca el botón de historial
        router.replace(`/entries/${newId}`);
      }
    }
  }, [router]);

  const { status, scheduleSave } = useDebouncedSave(performSave);

  const editor = useAppBlockNoteEditor({
    initialContent,
    onChange: (currentEditor) => {
      contentRef.current = currentEditor.document;
      scheduleSave();
    },
  });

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
    setName(value); // actualiza lo que se VE en pantalla
    nameRef.current = value; // actualiza lo que se GUARDA (al instante, sin esperar)
    scheduleSave();
  }

  // Mantiene el título de la pestaña del navegador sincronizado mientras se
  // edita el nombre, sin esperar a recargar la página. Si todavía no hay
  // nombre (ficha nueva sin título), se deja el título que puso el servidor.
  useEffect(() => {
    if (!name) return;
    document.title = `${name} - Lorebook`;
  }, [name]);

  // Después de deshacer/rehacer devolvemos el foco al editor para seguir escribiendo.
  function handleUndo() {
    editor.undo();
    editor.focus();
  }

  function handleRedo() {
    editor.redo();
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
    if (savedEntryId) entriesCreatedInThisSession.delete(savedEntryId);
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
          "sticky top-10 z-30 flex flex-col w-full items-center self-center px-2 py-1 text-foreground shadow-lg backdrop-blur gap-1 bg-background/70 overflow-scroll lg:overflow-hidden transition-[padding] duration-200",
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
              readOnly={!isEditing}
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

            <MenuSeparator />
          </div>

          <div className="flex items-center gap-1.5">
            {/* Display more options */}
            <EllipsisVertical className="size-4 mx-1.5" />

            {/* Estado de guardado: todos los estados ocupan la misma celda de la grilla y
            solo el activo es visible, así el ancho siempre es el del texto más largo.
            En móvil solo se ve el ícono; el texto sigue disponible para lectores de pantalla. */}
            <div
              role="status"
              className="grid items-center whitespace-nowrap text-sm opacity-70 mx-1.5"
            >
              {SAVE_STATUSES.map((saveStatus) => {
                const { Icon, label } = SAVE_STATUS_DISPLAY[saveStatus];
                const isActive = saveStatus === status;

                return (
                  <div
                    key={saveStatus}
                    className={`col-start-1 row-start-1 flex gap-2 text-foreground ${isActive ? "" : "invisible"}`}
                  >
                    <Icon className="size-4" />
                    <span className="sr-only sm:not-sr-only">{label}</span>
                  </div>
                );
              })}
            </div>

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
                  <Link href={`/entries/${savedEntryId}/history`}>
                    <RotateCcwClock className="size-6" />
                  </Link>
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
      </div>

      <div
        className={cn(
          // touch-manipulation evita el zoom del navegador al hacer doble tap.
          "transition-[padding] duration-200 touch-manipulation",
          entries && isExplorerOpen && "xl:pl-88 xl:pr-16 2xl:pr-56",
        )}
        onClick={handleContentTap}
      >
        <Container className="max-w-4xl! mt-0">
          <AppBlockNoteView editor={editor} editable={isEditing} />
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
