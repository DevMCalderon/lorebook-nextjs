"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCreateBlockNote, useEditorChange } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import type { Block } from "@blocknote/core";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { useRouter } from "next/navigation";
import Link from "next/link";

import "./entity-editor.css";
import {
  createEntity,
  setEntityParent,
  updateEntity,
} from "@/app/entities/actions/entity-actions";
import { Input } from "@/components/ui/input";
import {
  EntityParentSelect,
  type ParentCandidate,
} from "@/components/entity-parent-select";
import { BackLink } from "@/components/back-link";
import { EntityMinimap } from "@/components/entity-minimap";
import { Button } from "./ui/button";
import {
  LoaderCircle,
  MessageCircleMore,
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
  entityId?: string;
  initialName?: string;
  initialContent?: Block[];
  initialParentId?: string | null;
  parentCandidates?: ParentCandidate[];
};

type SaveStatus = "idle" | "unsaved" | "saving" | "saved";

const SAVE_DELAY_MS = 1500;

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

// Hover colors for the floating bar buttons, taken from the shared palette so
// they stay readable in both the light and the dark scheme.
const TOOLBAR_BUTTON_HOVER_CLASS = "hover:bg-foreground/10! text-foreground";

export function EntityEditorInner({
  entityId,
  initialName,
  initialContent,
  initialParentId = null,
  parentCandidates = [],
}: Props) {
  const router = useRouter();
  const [name, setName] = useState(initialName ?? "");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [parentId, setParentId] = useState<string | null>(initialParentId);
  const [parentError, setParentError] = useState<string | null>(null);

  // Estado con el id, solo para dibujar en pantalla (por ejemplo, mostrar el botón de historial).
  // Empieza con el id que llega por props (undefined si la ficha es nueva).
  const [savedEntityId, setSavedEntityId] = useState(entityId);

  // Guardamos el id en una "caja" que no se resetea entre renders,
  // porque puede cambiar (de "sin id" a "con id") sin que React vuelva a montar el componente.
  const currentIdRef = useRef(entityId);
  const nameRef = useRef(initialName ?? "");
  const parentIdRef = useRef<string | null>(initialParentId);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const editor = useCreateBlockNote({
    initialContent:
      initialContent && initialContent.length > 0 ? initialContent : undefined,
  });

  const performSave = useCallback(async () => {
    setStatus("saving");
    const content = editor.document;
    const currentName = nameRef.current; // <- lee siempre el valor más reciente

    if (currentIdRef.current) {
      await updateEntity(currentIdRef.current, currentName, content);
    } else {
      const newId = await createEntity(
        currentName,
        content,
        parentIdRef.current,
      );
      currentIdRef.current = newId;
      setSavedEntityId(newId); // <- hace que aparezca el botón de historial
      router.replace(`/entities/${newId}`);
    }

    setStatus("saved");
  }, [editor, router]);

  const scheduleSave = useCallback(() => {
    setStatus("unsaved");

    if (timeoutRef.current) clearTimeout(timeoutRef.current);

    timeoutRef.current = setTimeout(() => {
      void performSave();
    }, SAVE_DELAY_MS);
  }, [performSave]);

  // Se dispara cada vez que cambia el contenido del editor (escribir, borrar, formatear...)
  // Deshacer y rehacer también cuentan como cambios, así que activan el autoguardado.
  useEditorChange(() => {
    scheduleSave();
  }, editor);

  async function handleParentChange(nextParentId: string | null) {
    const previous = parentIdRef.current;
    parentIdRef.current = nextParentId;
    setParentId(nextParentId);
    setParentError(null);

    if (!currentIdRef.current) return;

    const result = await setEntityParent(currentIdRef.current, nextParentId);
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

  return (
    // pb-16 deja espacio al final para que el botón flotante del esquema (en pantallas
    // pequeñas) no tape el último texto.
    <div className="flex flex-col gap-1" data-entity-palette>
      {/* Barra superior: se queda pegada arriba mientras haces scroll. Al ser "sticky"
          ocupa su propio espacio, así que no tapa el título de la ficha. */}
      <div className="sticky top-0 z-30 flex flex-col w-full items-center self-center border-t border-[color:var(--entity-minimap-border)] px-2 py-1 text-[color:var(--entity-minimap-title-color)] shadow-lg backdrop-blur gap-1 bg-background/70 overflow-scroll lg:overflow-hidden">
        <div className="w-full flex flex-row justify-between items-center w-[95%] md:w-11/12 max-w-6xl">
          <div className="flex gap-1.5" aria-label="Home link">
            <BackLink className={TOOLBAR_BUTTON_HOVER_CLASS} />

            <Input
              type="text"
              value={name}
              onChange={handleNameChange}
              placeholder="Untitled"
              title="Document title"
              className="text-xl! font-semibold focus-visible:border-none focus-visible:ring-1 border-[0.5] border-transparent hover:border hover:border-border text-ellipsis w-80 md:w-80 overflow-scroll text-foreground/70 placeholder:text-foreground/40 bg-input/30"
            />

            <MenuSeparator />

            <div className="flex min-w-0 flex-col">
              <EntityParentSelect
                value={parentId}
                candidates={parentCandidates}
                onChange={(next) => {
                  void handleParentChange(next);
                }}
                className="max-w-48 bg-input/30 text-foreground/70"
              />
              {parentError ? (
                <span className="max-w-48 truncate text-xs text-destructive" role="alert" title={parentError}>
                  {parentError}
                </span>
              ) : null}
            </div>

            <MenuSeparator />

            <Button
              variant="ghost"
              size="icon"
              aria-label="Undo"
              title="Undo"
              className={TOOLBAR_BUTTON_HOVER_CLASS}
              onClick={handleUndo}
            >
              <Undo2 className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Redo"
              title="Redo"
              className={TOOLBAR_BUTTON_HOVER_CLASS}
              onClick={handleRedo}
            >
              <Redo2 className="size-4" />
            </Button>

            <MenuSeparator />
          </div>

          <div className="flex gap-1.5">
            {/* Estado de guardado: todos los estados ocupan la misma celda de la grilla y
            solo el activo es visible, así el ancho siempre es el del texto más largo.
            En móvil solo se ve el ícono; el texto sigue disponible para lectores de pantalla. */}
            <div
              role="status"
              className="grid items-center whitespace-nowrap text-sm opacity-70 w-full"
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

            {savedEntityId ? (
              <Button
                variant="ghost"
                size="icon"
                nativeButton={false}
                title="Version history"
                aria-label="Version history"
                className={TOOLBAR_BUTTON_HOVER_CLASS}
                render={
                  <Link href={`/entities/${savedEntityId}/history`}>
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
          </div>
        </div>
      </div>

      <Container className="max-w-4xl! mt-0">
        <BlockNoteView
          editor={editor}
          data-entity-editor
          className="w-full text-left"
        />
      </Container>

      <EntityMinimap editor={editor} />
    </div>
  );
}