"use client";

// Estado visible de la sincronización colaborativa. Conserva el contrato
// data-save-status que espera la interfaz y las pruebas E2E existentes.
import {
  AlertTriangle,
  LoaderCircle,
  SaveCheck,
  SaveOff,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { CollaborationStatus } from "@/lib/collaboration/client-session";
import { cn } from "@/lib/utils";

type Props = {
  status: CollaborationStatus;
  error: string | null;
  onRetry: () => void;
  hasPendingChanges?: boolean;
  className?: string;
};

const STATUS_DISPLAY: Record<
  CollaborationStatus,
  { saveStatus: "unsaved" | "saving" | "saved"; label: string; Icon: LucideIcon }
> = {
  connecting: {
    saveStatus: "unsaved",
    label: "Connecting...",
    Icon: LoaderCircle,
  },
  pending: { saveStatus: "unsaved", label: "Saving...", Icon: SaveOff },
  saving: { saveStatus: "saving", label: "Saving...", Icon: LoaderCircle },
  synced: { saveStatus: "saved", label: "Synced", Icon: SaveCheck },
  offline: {
    saveStatus: "unsaved",
    label: "Offline",
    Icon: WifiOff,
  },
  error: { saveStatus: "unsaved", label: "Could not sync", Icon: AlertTriangle },
};

export function CollaborationStatusIndicator({
  status,
  error,
  onRetry,
  hasPendingChanges = false,
  className,
}: Props) {
  const display = STATUS_DISPLAY[status];
  const label =
    status === "offline" && hasPendingChanges
      ? "Offline — changes pending"
      : display.label;
  const { saveStatus, Icon } = display;
  const shouldShowRetry = status === "error" || status === "offline";

  return (
    <div
      role="status"
      data-save-status={saveStatus}
      title={error ?? undefined}
      className={cn(
        "flex items-center gap-1.5 whitespace-nowrap text-sm opacity-70",
        className,
      )}
    >
      <Icon
        className={cn(
          "size-4",
          (status === "connecting" || status === "saving") && "animate-spin",
        )}
      />
      <span className="sr-only sm:not-sr-only">{label}</span>
      {shouldShowRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="text-xs underline underline-offset-2 hover:text-foreground"
          aria-label="Retry sync"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
