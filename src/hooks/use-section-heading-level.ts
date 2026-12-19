"use client";

// Estado del nivel de heading elegido para las secciones nuevas. Guarda de
// forma optimista y revierte el nivel si la Server Action falla o se rechaza.
import { useEffect, useRef, useState } from "react";

import { updateSectionHeadingLevel } from "@/app/entries/actions/user-preference-actions";
import {
  SECTION_HEADING_LEVEL_SAVE_ERROR,
  type SectionHeadingLevel,
} from "@/lib/section-heading-levels";

type UseSectionHeadingLevelResult = {
  level: SectionHeadingLevel;
  error: string | null;
  isSaving: boolean;
  changeLevel: (nextLevel: SectionHeadingLevel) => Promise<void>;
};

export function useSectionHeadingLevel(
  initialLevel: SectionHeadingLevel,
): UseSectionHeadingLevelResult {
  const [level, setLevel] = useState(initialLevel);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  async function changeLevel(nextLevel: SectionHeadingLevel) {
    if (nextLevel === level) return;

    const previousLevel = level;
    setLevel(nextLevel);
    setError(null);
    setIsSaving(true);

    try {
      const result = await updateSectionHeadingLevel(nextLevel);

      if (!isMountedRef.current) return;

      if (!result.ok) {
        setLevel(previousLevel);
        setError(result.error);
      }
    } catch {
      if (!isMountedRef.current) return;

      setLevel(previousLevel);
      setError(SECTION_HEADING_LEVEL_SAVE_ERROR);
    } finally {
      if (isMountedRef.current) setIsSaving(false);
    }
  }

  return { level, error, isSaving, changeLevel };
}
