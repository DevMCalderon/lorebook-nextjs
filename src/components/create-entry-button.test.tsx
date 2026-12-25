// Comprueba que una creación lanzada desde un control desmontado u obsoleto no
// sustituya la navegación actual y que un control activo siga navegando.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEntryButton } from "./create-entry-button";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  pathname: { current: "/" },
  createEntry: vi.fn(),
  getEntryTitle: vi.fn(),
  markEntryCreatedInThisSession: vi.fn(),
  hasPendingChanges: vi.fn(),
  flushGuard: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => mocks.pathname.current,
}));

vi.mock("@/app/entries/actions/entry-actions", () => ({
  createEntry: mocks.createEntry,
  getEntryTitle: mocks.getEntryTitle,
}));

vi.mock("@/components/entry-editor-session", () => ({
  markEntryCreatedInThisSession: mocks.markEntryCreatedInThisSession,
}));

vi.mock("@/components/navigation-guard", () => ({
  useNavigationGuard: () => ({
    hasPendingChanges: mocks.hasPendingChanges,
    flushGuard: mocks.flushGuard,
  }),
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function renderButton() {
  return render(
    <CreateEntryButton title="Add new">
      <span>Add new</span>
    </CreateEntryButton>,
  );
}

let pathSequence = 0;

beforeEach(() => {
  vi.resetAllMocks();
  pathSequence += 1;
  mocks.pathname.current = `/entries/origin-${pathSequence}`;
  mocks.hasPendingChanges.mockReturnValue(false);
  mocks.flushGuard.mockResolvedValue(true);
});

afterEach(cleanup);

describe("CreateEntryButton", () => {
  it("navigates to the created entry while the control stays active", async () => {
    const creation = createDeferred<string>();
    mocks.createEntry.mockReturnValue(creation.promise);

    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Add new" }));
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    await act(async () => {
      creation.resolve("entry-active");
      await creation.promise;
    });

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/entries/entry-active"),
    );
    expect(mocks.markEntryCreatedInThisSession).toHaveBeenCalledWith(
      "entry-active",
    );
  });

  it("keeps the created entry but does not navigate after unmounting", async () => {
    const creation = createDeferred<string>();
    mocks.createEntry.mockReturnValue(creation.promise);

    const { unmount } = renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Add new" }));
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    unmount();
    await act(async () => {
      creation.resolve("entry-unmounted");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.markEntryCreatedInThisSession).toHaveBeenCalledWith(
      "entry-unmounted",
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("discards the navigation when the route changes before creation ends", async () => {
    const creation = createDeferred<string>();
    mocks.createEntry.mockReturnValue(creation.promise);

    const { rerender } = renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Add new" }));
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    mocks.pathname.current = "/entries/destination";
    rerender(
      <CreateEntryButton title="Add new">
        <span>Add new</span>
      </CreateEntryButton>,
    );

    await act(async () => {
      creation.resolve("entry-stale");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Add new" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(mocks.markEntryCreatedInThisSession).toHaveBeenCalledWith(
      "entry-stale",
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("shows an error and allows retrying when an active creation fails", async () => {
    mocks.createEntry.mockRejectedValueOnce(new Error("Creation failed"));

    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Add new" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not create the entry. Please try again.",
    );
    expect(
      screen
        .getByRole("button", { name: "Add new" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
