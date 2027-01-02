"use client";

// Persistent frame of the entry editor. It owns the title field, the BlockNote
// canvas and the mobile editing state. Shell-specific controls are injected
// into fixed slots so swapping them never remounts the canvas or the title.
import {
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Eye, Pencil } from "lucide-react";
import { BackLink } from "@/components/back-link";
import { AppBlockNoteView } from "@/components/blocknote/app-blocknote-view";
import Container from "@/components/container";
import { clearEntryCreatedInThisSession } from "@/components/entry-editor-session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useEntryEditorSession } from "./session";

const DOUBLE_TAP_DELAY_MS = 300;
const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)"; // Tailwind lg breakpoint

function subscribeToDesktopQuery(onChange: () => void) {
  const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mediaQuery.addEventListener("change", onChange);
  return () => mediaQuery.removeEventListener("change", onChange);
}

function getIsDesktopSnapshot() {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function useIsDesktop() {
  // On desktop the editor is always editable: it depends on viewport width,
  // not on the mobile edit button.
  return useSyncExternalStore(
    subscribeToDesktopQuery,
    getIsDesktopSnapshot,
    () => false,
  );
}

type EntryEditorFrameContextValue = {
  isEditing: boolean;
};

const EntryEditorFrameContext =
  createContext<EntryEditorFrameContextValue | null>(null);

type Props = {
  hasSidePanel?: boolean;
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  findBar?: ReactNode;
  beforeCanvas?: ReactNode;
  overlays?: ReactNode;
  floatingControls?: ReactNode;
};

export function EntryEditorFrame({
  hasSidePanel = false,
  toolbarStart,
  toolbarEnd,
  findBar,
  beforeCanvas,
  overlays,
  floatingControls,
}: Props) {
  const {
    entryId,
    editor,
    name,
    isTitleTooLong,
    displayedSaveError,
    waitingForInitialSeed,
    initialSeedFailed,
    wasCreatedInThisSession,
    handleNameChange,
    handleNameFocus,
    handleNameBlur,
    retrySync,
  } = useEntryEditorSession();
  const isDesktop = useIsDesktop();
  const [isEditingOnMobile, setIsEditingOnMobile] = useState(
    wasCreatedInThisSession,
  );
  const isEditing = isDesktop || isEditingOnMobile;
  const lastContentTapRef = useRef(0);

  function enterEditingMode() {
    // Commit first so BlockNote is editable before focus(). Everything runs
    // inside the user gesture so iOS opens the keyboard.
    flushSync(() => setIsEditingOnMobile(true));
    editor.focus();
  }

  function exitEditingMode() {
    editor.blur(); // closes the mobile keyboard
    setIsEditingOnMobile(false);
    // Entries created in this tab reopen in read mode.
    clearEntryCreatedInThisSession(entryId);
  }

  function handleContentTap(event: React.MouseEvent<HTMLDivElement>) {
    if (isEditing) return;
    if ((event.target as Element).closest("a, button")) return;

    const now = Date.now();
    if (now - lastContentTapRef.current > DOUBLE_TAP_DELAY_MS) {
      lastContentTapRef.current = now;
      return;
    }

    lastContentTapRef.current = 0;
    enterEditingMode();
  }

  return (
    <EntryEditorFrameContext.Provider value={{ isEditing }}>
      <div className="flex flex-col gap-1 pb-24" data-entry-palette>
        {/* Sticky top bar: it occupies its own space so it does not cover the title. */}
        <div
          className={cn(
            "sticky top-12 z-30 flex w-full flex-col items-center gap-1 self-center overflow-scroll bg-background px-2 py-1 text-foreground shadow-sm transition-[padding] duration-200 lg:overflow-hidden",
            hasSidePanel && "xl:pl-88 xl:pr-16 2xl:pr-56",
          )}
        >
          <div className="flex w-full max-w-6xl flex-row items-center justify-between">
            <div className="flex gap-1.5" aria-label="Home link">
              <BackLink
                className="button"
                onClick={(event) => {
                  // On desktop always navigate; on mobile while editing, the
                  // first tap only returns to read mode.
                  if (isDesktop || !isEditingOnMobile) return;
                  event.preventDefault();
                  exitEditingMode();
                }}
              />

              <Input
                type="text"
                value={name}
                onChange={handleNameChange}
                onFocus={handleNameFocus}
                onBlur={handleNameBlur}
                readOnly={!isEditing}
                aria-invalid={isTitleTooLong || undefined}
                placeholder="Untitled"
                title="Document title"
                className="w-30 max-w-full min-w-0 border-[0.5] border-transparent text-lg! font-semibold text-ellipsis text-foreground/70 placeholder:text-foreground/40 hover:border hover:border-border focus-visible:border-none focus-visible:ring-1 md:w-auto md:max-w-96 md:field-sizing-content md:text-xl! bg-input/20!"
              />

              <div data-editor-slot="toolbar-start" className="contents">
                {toolbarStart}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div data-editor-slot="toolbar-end" className="contents">
                {toolbarEnd}
              </div>
            </div>
          </div>

          <div data-editor-slot="find-bar" className="contents">
            {findBar}
          </div>
        </div>

        {displayedSaveError ? (
          <p role="alert" className="px-4 text-sm text-destructive">
            {displayedSaveError}
          </p>
        ) : null}

        <div
          className={cn(
            // touch-manipulation prevents browser zoom on double tap.
            "touch-manipulation transition-[padding] duration-200",
            hasSidePanel && "xl:pl-88 xl:pr-16 2xl:pr-56",
          )}
          onClick={handleContentTap}
        >
          <Container className="max-w-4xl! mt-0 flex flex-col gap-2">
            <div data-editor-slot="before-canvas" className="contents">
              {beforeCanvas}
            </div>

            {waitingForInitialSeed ? (
              initialSeedFailed ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-3 rounded-md border border-border p-4 text-sm text-destructive"
                >
                  <span>Could not load the collaborative document.</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={retrySync}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div
                  aria-busy="true"
                  aria-label="Loading entry content"
                  className="flex flex-col gap-2 py-2"
                >
                  <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-full animate-pulse rounded bg-muted" />
                  <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                </div>
              )
            ) : null}

            <div
              data-editor-slot="canvas"
              className={cn(waitingForInitialSeed && "hidden")}
            >
              <AppBlockNoteView editor={editor} editable={isEditing} />
            </div>
          </Container>
        </div>

        <div data-editor-slot="floating-controls" className="contents">
          {floatingControls}
        </div>

        <Button
          variant="default"
          size="icon-lg"
          aria-label={isEditing ? "Finish editing" : "Edit entry"}
          aria-pressed={isEditing}
          title={isEditing ? "Finish editing" : "Edit entry"}
          className="fixed bottom-15 right-4 z-30 size-13 rounded-full bg-primary/90 text-background shadow-lg hover:bg-primary lg:hidden"
          onClick={() =>
            isEditingOnMobile ? exitEditingMode() : enterEditingMode()
          }
        >
          {isEditing ? (
            <Eye aria-hidden="true" />
          ) : (
            <Pencil className="size-4" aria-hidden="true" />
          )}
        </Button>

        <div data-editor-slot="overlays" className="contents">
          {overlays}
        </div>
      </div>
    </EntryEditorFrameContext.Provider>
  );
}

export function useEntryEditorFrame(): EntryEditorFrameContextValue {
  const frame = useContext(EntryEditorFrameContext);
  if (!frame) {
    throw new Error(
      "useEntryEditorFrame must be used inside EntryEditorFrame",
    );
  }
  return frame;
}
