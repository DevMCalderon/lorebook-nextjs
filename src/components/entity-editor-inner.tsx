"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCreateBlockNote, useEditorChange } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import type { Block } from "@blocknote/core";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./entity-editor.css";
import { useRouter } from "next/navigation";
import {
  createEntity,
  updateEntity,
} from "@/app/entities/actions/entity-actions";
import { Input } from "@/components/ui/input";
import { BackLink } from "@/components/back-link";
import { EntityMinimap } from "@/components/entity-minimap";
import Link from "next/link";
import { Button } from "./ui/button";
import {
  BookOpenText,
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

type Props = {
  entityId?: string;
  initialName?: string;
  initialContent?: Block[];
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
const TOOLBAR_BUTTON_HOVER_CLASS =
  "hover:bg-[color:var(--entity-minimap-hover-background)] hover:text-[color:var(--entity-minimap-title-color)]";

export function EntityEditorInner({
  entityId,
  initialName,
  initialContent,
}: Props) {
  const router = useRouter();
  const [name, setName] = useState(initialName ?? "");
  const [status, setStatus] = useState<SaveStatus>("idle");

  // Estado con el id, solo para dibujar en pantalla (por ejemplo, mostrar el botón de historial).
  // Empieza con el id que llega por props (undefined si la ficha es nueva).
  const [savedEntityId, setSavedEntityId] = useState(entityId);

  // Guardamos el id en una "caja" que no se resetea entre renders,
  // porque puede cambiar (de "sin id" a "con id") sin que React vuelva a montar el componente.
  const currentIdRef = useRef(entityId);
  const nameRef = useRef(initialName ?? "");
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
      const newId = await createEntity(currentName, content);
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
      <div
        className="sticky top-0 z-30 flex flex-col w-full items-center self-center border border-[color:var(--entity-minimap-border)] 
        bg-[color:var(--entity-minimap-background)] px-2 py-1 text-[color:var(--entity-minimap-title-color)] shadow-lg backdrop-blur gap-1"
      >
        <div className="w-full flex flex-row justify-between items-center">
          <div className="flex gap-1.5" aria-label="Home link">
            <Link href="/">
              <BookOpenText className="size-9" />
            </Link>

            <BackLink />

            <Input
              type="text"
              value={name}
              onChange={handleNameChange}
              placeholder="Entity name"
              className="text-xl! font-semibold focus-visible:border-none focus-visible:ring-1 border-[0.5] border-transparent hover:border hover:border-slate-400 text-ellipsis max-w-80 overflow-scroll"
            />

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
                    className={`col-start-1 row-start-1 flex gap-2 ${isActive ? "" : "invisible"}`}
                  >
                    <Icon className="size-4" />
                    <span className="sr-only sm:not-sr-only">{label}</span>
                  </div>
                );
              })}
            </div>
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

        <div className="w-full flex items-center gap-1.5">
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

          {/* Separador visual entre las acciones y el estado de guardado */}
          <div
            className="mx-1 h-5 w-px bg-current opacity-20"
            aria-hidden="true"
          />
        </div>
      </div>

      <Container className="max-w-4xl!">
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
