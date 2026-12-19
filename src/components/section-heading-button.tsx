"use client";

// Botón dividido para insertar una sección: la parte izquierda inserta con el
// nivel guardado y la flecha abre el menú para cambiarlo.
import { ChevronDown, LoaderCircle, Plus } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SECTION_HEADING_LEVELS,
  getSectionHeadingLabel,
  isSectionHeadingLevel,
  type SectionHeadingLevel,
} from "@/lib/section-heading-levels";
import { cn } from "@/lib/utils";

type Props = {
  level: SectionHeadingLevel;
  disabled?: boolean;
  isSavingLevel?: boolean;
  onInsert: () => void;
  onLevelChange: (level: SectionHeadingLevel) => void;
};

export function SectionHeadingButton({
  level,
  disabled = false,
  isSavingLevel = false,
  onInsert,
  onLevelChange,
}: Props) {
  const levelLabel = getSectionHeadingLabel(level);

  return (
    <div role="group" aria-label="Insert section" className="flex items-center">
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Insert section at top (${levelLabel})`}
        title={`Insert section at top (${levelLabel})`}
        className="rounded-r-none"
        disabled={disabled}
        onClick={onInsert}
      >
        <Plus className="size-4" aria-hidden="true" />
        <span aria-hidden="true">H{level}</span>
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon-sm" }),
            "rounded-l-none border-l-border",
          )}
          aria-label={
            isSavingLevel
              ? "Saving heading level"
              : "Choose section heading level"
          }
          title={
            isSavingLevel
              ? "Saving heading level"
              : "Choose section heading level"
          }
          aria-busy={isSavingLevel}
          disabled={disabled || isSavingLevel}
        >
          {isSavingLevel ? (
            <LoaderCircle
              className="size-4 animate-spin"
              aria-hidden="true"
            />
          ) : (
            <ChevronDown className="size-4" aria-hidden="true" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuRadioGroup
            value={level}
            onValueChange={(nextLevel) => {
              if (isSectionHeadingLevel(nextLevel)) onLevelChange(nextLevel);
            }}
          >
            {SECTION_HEADING_LEVELS.map((option) => (
              <DropdownMenuRadioItem key={option} value={option} closeOnClick>
                {getSectionHeadingLabel(option)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
