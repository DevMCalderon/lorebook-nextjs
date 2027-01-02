import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntryEditorFrame } from "./frame";

const mockState = vi.hoisted(() => ({
  blockNoteMounts: 0,
  blockNoteUnmounts: 0,
  editors: [] as unknown[],
  session: null as Record<string, unknown> | null,
}));

vi.mock("@/components/back-link", () => ({
  BackLink: () => <button type="button">Back</button>,
}));

vi.mock("@/components/blocknote/app-blocknote-view", async () => {
  const React = await import("react");
  return {
    AppBlockNoteView: ({ editor }: { editor: unknown }) => {
      React.useEffect(() => {
        mockState.blockNoteMounts += 1;
        mockState.editors.push(editor);
        return () => {
          mockState.blockNoteUnmounts += 1;
        };
      }, [editor]);
      return React.createElement("div", { "data-testid": "blocknote-view" });
    },
  };
});

vi.mock("./session", () => ({
  useEntryEditorSession: () => mockState.session,
}));

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    entryId: "entry-1",
    editor: { focus: vi.fn(), blur: vi.fn() },
    name: "Draft title",
    isTitleTooLong: false,
    saveError: null,
    displayedSaveError: null,
    combinedStatus: "synced",
    collaborationSnapshot: null,
    hasPendingEditorChanges: false,
    waitingForInitialSeed: false,
    initialSeedFailed: false,
    wasCreatedInThisSession: false,
    handleNameChange: vi.fn(),
    handleNameFocus: vi.fn(),
    handleNameBlur: vi.fn(),
    retrySync: vi.fn(),
    ...overrides,
  };
}

function Probe({ name }: { name: string }) {
  return <span data-testid={name}>{name}</span>;
}

function Harness({ variant }: { variant: "full" | "minimal" }) {
  const slot = (name: string) =>
    variant === "full" ? (
      <Probe name={`${name}-full`} />
    ) : (
      <Probe name={`${name}-minimal`} />
    );

  return (
    <EntryEditorFrame
      hasSidePanel={variant === "full"}
      toolbarStart={slot("toolbar-start")}
      toolbarEnd={slot("toolbar-end")}
      findBar={slot("find-bar")}
      beforeCanvas={slot("before-canvas")}
      overlays={slot("overlays")}
      floatingControls={slot("floating-controls")}
    />
  );
}

beforeEach(() => {
  mockState.blockNoteMounts = 0;
  mockState.blockNoteUnmounts = 0;
  mockState.editors = [];
  mockState.session = makeSession();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

afterEach(cleanup);

describe("EntryEditorFrame", () => {
  it("keeps the BlockNote view, editor instance and title mounted when slots and loading state change", () => {
    const { rerender } = render(<Harness variant="full" />);
    const editor = mockState.session?.editor;
    const titleInput = screen.getByTitle("Document title");
    act(() => titleInput.focus());
    expect(document.activeElement).toBe(titleInput);
    expect(mockState.blockNoteMounts).toBe(1);

    mockState.session = {
      ...mockState.session,
      waitingForInitialSeed: true,
    };
    rerender(<Harness variant="minimal" />);

    expect(mockState.blockNoteMounts).toBe(1);
    expect(mockState.blockNoteUnmounts).toBe(0);
    expect(mockState.editors.at(-1)).toBe(editor);
    expect(screen.getByTitle("Document title")).toBe(titleInput);
    expect(document.activeElement).toBe(titleInput);
    expect(screen.getByLabelText("Loading entry content")).toBeTruthy();
    for (const slotName of [
      "toolbar-start",
      "toolbar-end",
      "find-bar",
      "before-canvas",
      "overlays",
      "floating-controls",
    ]) {
      expect(screen.getByTestId(`${slotName}-minimal`)).toBeTruthy();
      expect(screen.queryByTestId(`${slotName}-full`)).toBeNull();
    }

    const retrySync = vi.fn();
    mockState.session = {
      ...mockState.session,
      initialSeedFailed: true,
      retrySync,
    };
    rerender(<Harness variant="minimal" />);

    expect(screen.getByRole("alert").textContent).toContain(
      "Could not load the collaborative document.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retrySync).toHaveBeenCalledTimes(1);
    expect(mockState.blockNoteMounts).toBe(1);
    expect(mockState.blockNoteUnmounts).toBe(0);
    expect(mockState.editors.at(-1)).toBe(editor);
  });
});
