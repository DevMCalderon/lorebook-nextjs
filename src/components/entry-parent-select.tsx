"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const ROOT_PARENT_VALUE = "__root__";

export type ParentCandidate = {
  id: string;
  name: string;
};

type Props = {
  value: string | null;
  candidates: ParentCandidate[];
  onChange: (parentId: string | null) => void;
  className?: string;
};

export function EntryParentSelect({
  value,
  candidates,
  onChange,
  className,
}: Props) {
  return (
    <Select
      value={value ?? ROOT_PARENT_VALUE}
      onValueChange={(next) => {
        if (typeof next !== "string") return;
        onChange(next === ROOT_PARENT_VALUE ? null : next);
      }}
    >
      <SelectTrigger
        className={className}
        title="Parent entry"
        aria-label="Parent entry"
      >
        <SelectValue placeholder="No parent">
          {(selectedValue) => {
            if (selectedValue === ROOT_PARENT_VALUE) {
              return "No parent";
            }

            return (
              candidates.find((candidate) => candidate.id === selectedValue)?.name ??
              "Untitled"
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectItem value={ROOT_PARENT_VALUE}>No parent</SelectItem>
        {candidates.map((candidate) => (
          <SelectItem key={candidate.id} value={candidate.id}>
            {candidate.name || "Untitled"}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
