"use client";

import {
  LoaderCircle,
  MessageCircleMore,
  SaveCheck,
  SaveOff,
  type LucideIcon,
} from "lucide-react";
import type { SaveStatus } from "@/hooks/use-debounced-save";
import { cn } from "@/lib/utils";

type Props = {
  status: SaveStatus;
  className?: string;
};

// Ícono y texto de cada estado. Se dibujan todos a la vez (solo uno visible)
// para que el área siempre mida lo mismo y la barra no se mueva.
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

export function SaveStatusIndicator({ status, className }: Props) {
  return (
    <div
      role="status"
      data-save-status={status}
      className={cn(
        "grid items-center whitespace-nowrap text-sm opacity-70",
        className,
      )}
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
  );
}
