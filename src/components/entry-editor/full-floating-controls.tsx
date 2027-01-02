"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";

export function FullFloatingControls() {
  function handleScrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleScrollToBottom() {
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "smooth",
    });
  }

  return (
    <div className="fixed bottom-1 right-14 z-20 flex flex-row gap-2">
      <Button
        variant="outline"
        size="icon"
        aria-label="Scroll to top"
        title="Scroll to top"
        className="size-10 rounded-full bg-background/80! shadow-lg"
        onClick={handleScrollToTop}
      >
        <ChevronUp size={4} aria-hidden="true" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label="Scroll to bottom"
        title="Scroll to bottom"
        className="size-10 rounded-full bg-background/80! shadow-lg"
        onClick={handleScrollToBottom}
      >
        <ChevronDown size={4} aria-hidden="true" />
      </Button>
    </div>
  );
}
