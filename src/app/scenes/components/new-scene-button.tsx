"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NewSceneDialog } from "./new-scene-dialog";

export function NewSceneButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        New scene
      </Button>
      <NewSceneDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
