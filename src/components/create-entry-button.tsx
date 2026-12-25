"use client";

// Crea la entry en el servidor antes de navegar a su ficha: el editor siempre
// nace con un id real y nunca se remonta mientras el usuario escribe.
import { LoaderCircle } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { createEntry, getEntryTitle } from "@/app/entries/actions/entry-actions";
import { markEntryCreatedInThisSession } from "@/components/entry-editor-session";
import { useNavigationGuard } from "@/components/navigation-guard";
import { Button } from "@/components/ui/button";

const CREATE_ENTRY_ERROR_MESSAGE =
  "Could not create the entry. Please try again.";

// La lista puede volver a montar el botón cuando la ficha creada aparece en el
// explorador; conservamos el id fuera del componente para no crear otra al
// reintentar.
const pendingCreatedEntryIds = new Map<string, string>();

type Props = {
  parentId?: string | null;
  title: string;
  className?: string;
  children: ReactNode;
};

export function CreateEntryButton({
  parentId = null,
  title,
  className,
  children,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const { hasPendingChanges, flushGuard } = useNavigationGuard();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isCreatingRef = useRef(false);

  function stopCreating() {
    isCreatingRef.current = false;
    setIsCreating(false);
  }

  async function handleClick() {
    if (isCreatingRef.current) return;

    isCreatingRef.current = true;
    setError(null);
    setIsCreating(true);

    const pendingEntryKey = `${pathname}:${parentId ?? ""}`;

    try {
      let entryId = pendingCreatedEntryIds.get(pendingEntryKey);

      if (entryId) {
        const pendingTitle = await getEntryTitle(entryId);
        if (pendingTitle === null) {
          pendingCreatedEntryIds.delete(pendingEntryKey);
          entryId = undefined;
        }
      }

      if (!entryId) {
        // Si había cambios sin guardar en el editor actual, se guardan antes de
        // crear y navegar, igual que hacía GuardedLink.
        if (hasPendingChanges()) {
          const saved = await flushGuard();
          if (!saved) {
            stopCreating();
            return;
          }
        }

        entryId = await createEntry("", [], parentId);
        pendingCreatedEntryIds.set(pendingEntryKey, entryId);
        markEntryCreatedInThisSession(entryId);
      }

      // Mientras se creaba la ficha el editor siguió admitiendo cambios; hay
      // que guardarlos antes de navegar para no perderlos.
      if (hasPendingChanges()) {
        const saved = await flushGuard();
        if (!saved) {
          stopCreating();
          return;
        }
      }

      pendingCreatedEntryIds.delete(pendingEntryKey);
      router.push(`/entries/${entryId}`);
      // El botón sigue deshabilitado hasta que la navegación desmonte el
      // explorador, para que un doble clic no cree otra entry.
    } catch {
      stopCreating();
      setError(CREATE_ENTRY_ERROR_MESSAGE);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        title={title}
        aria-label={title}
        aria-busy={isCreating || undefined}
        disabled={isCreating}
        className={className}
        onClick={() => {
          void handleClick();
        }}
      >
        {isCreating ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          children
        )}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </>
  );
}
