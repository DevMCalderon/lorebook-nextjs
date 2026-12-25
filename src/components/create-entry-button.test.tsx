// Comprueba que una creación lanzada desde un control desmontado, obsoleto o
// desplazado por otra navegación no sustituya la navegación actual.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GuardedLink,
  NavigationGuardProvider,
  useRegisterNavigationGuard,
} from "@/components/navigation-guard";
import { CreateEntryButton } from "./create-entry-button";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  pathname: { current: "/" },
  createEntry: vi.fn(),
  getEntryTitle: vi.fn(),
  markEntryCreatedInThisSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => mocks.pathname.current,
}));

vi.mock("next/link", () => ({
  default: function MockLink({
    href,
    onNavigate,
    children,
    ...props
  }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick"> & {
    href: string;
    onNavigate?: (event: { preventDefault: () => void }) => void;
    children?: ReactNode;
  }) {
    return (
      <a
        href={href}
        {...props}
        onClick={(event) => {
          event.preventDefault();
          let navigatePrevented = false;
          onNavigate?.({
            preventDefault: () => {
              navigatePrevented = true;
              event.preventDefault();
            },
          });
          if (!navigatePrevented) {
            mocks.push(href);
          }
        }}
      >
        {children}
      </a>
    );
  },
}));

vi.mock("@/app/entries/actions/entry-actions", () => ({
  createEntry: mocks.createEntry,
  getEntryTitle: mocks.getEntryTitle,
}));

vi.mock("@/components/entry-editor-session", () => ({
  markEntryCreatedInThisSession: mocks.markEntryCreatedInThisSession,
}));

type GuardOptions = {
  isDirty: boolean;
  flush: () => Promise<void>;
  onError: (message: string) => void;
};

function TestNavigationGuard({ isDirty, flush, onError }: GuardOptions) {
  useRegisterNavigationGuard({ isDirty, flush, onError });
  return null;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function renderHarness(initialGuard: Partial<GuardOptions> = {}) {
  const guard: GuardOptions = {
    isDirty: false,
    flush: async () => {},
    onError: vi.fn(),
    ...initialGuard,
  };
  const renderTree = () => (
    <NavigationGuardProvider>
      <TestNavigationGuard {...guard} />
      <CreateEntryButton title="Add new">
        <span>Add new</span>
      </CreateEntryButton>
      <GuardedLink href="/entries/destination">Open destination</GuardedLink>
    </NavigationGuardProvider>
  );
  const result = render(renderTree());

  return {
    ...result,
    guard,
    updateGuard(patch: Partial<GuardOptions>) {
      Object.assign(guard, patch);
      result.rerender(renderTree());
    },
  };
}

function getAddButton() {
  return screen.getByRole("button", { name: "Add new" });
}

function getDestinationLink() {
  return screen.getByRole("link", { name: "Open destination" });
}

let pathSequence = 0;

beforeEach(() => {
  vi.resetAllMocks();
  pathSequence += 1;
  mocks.pathname.current = `/entries/origin-${pathSequence}`;
  mocks.getEntryTitle.mockResolvedValue(null);
});

afterEach(cleanup);

describe("CreateEntryButton", () => {
  it("navigates to the created entry while the control stays active", async () => {
    const creation = createDeferred<string>();
    mocks.createEntry.mockReturnValue(creation.promise);

    renderHarness();
    fireEvent.click(getAddButton());
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    await act(async () => {
      creation.resolve("entry-active");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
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

    const { unmount } = renderHarness();
    fireEvent.click(getAddButton());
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

    const harness = renderHarness();
    fireEvent.click(getAddButton());
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    mocks.pathname.current = "/entries/destination";
    harness.updateGuard({});

    await act(async () => {
      creation.resolve("entry-stale");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() =>
      expect(getAddButton().hasAttribute("disabled")).toBe(false),
    );
    expect(mocks.markEntryCreatedInThisSession).toHaveBeenCalledWith(
      "entry-stale",
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("cancels a pending creation when a guarded link waits for edits to save", async () => {
    const creation = createDeferred<string>();
    const save = createDeferred<void>();
    const flush = vi.fn(() => save.promise);
    mocks.createEntry.mockReturnValue(creation.promise);

    const harness = renderHarness({ flush });
    fireEvent.click(getAddButton());
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    harness.updateGuard({ isDirty: true });
    fireEvent.click(getDestinationLink());
    await waitFor(() => expect(flush).toHaveBeenCalledTimes(1));

    // La creación termina mientras el guardado de la otra navegación sigue
    // pendiente: debe conservar la ficha, pero no encolar su navegación.
    await act(async () => {
      creation.resolve("entry-stale");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.push).not.toHaveBeenCalled();

    await act(async () => {
      save.resolve();
      await save.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/entries/destination"),
    );
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalledWith("/entries/entry-stale");
    expect(flush).toHaveBeenCalledTimes(1);
    expect(mocks.markEntryCreatedInThisSession).toHaveBeenCalledWith(
      "entry-stale",
    );
    await waitFor(() =>
      expect(getAddButton().hasAttribute("disabled")).toBe(false),
    );
  });

  it("cancels a pending creation as soon as another guarded navigation starts", async () => {
    const creation = createDeferred<string>();
    mocks.createEntry.mockReturnValue(creation.promise);

    renderHarness();
    fireEvent.click(getAddButton());
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    fireEvent.click(getDestinationLink());
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/entries/destination"),
    );

    await act(async () => {
      creation.resolve("entry-stale");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalledWith("/entries/entry-stale");
    await waitFor(() =>
      expect(getAddButton().hasAttribute("disabled")).toBe(false),
    );
  });

  it("keeps a stale creation retryable when the guarded save fails", async () => {
    const creation = createDeferred<string>();
    const save = createDeferred<void>();
    const flush = vi.fn(() => save.promise);
    const onError = vi.fn();
    mocks.createEntry.mockReturnValue(creation.promise);
    mocks.getEntryTitle.mockResolvedValue("Recovered entry");

    const harness = renderHarness({ flush, onError });
    fireEvent.click(getAddButton());
    await waitFor(() =>
      expect(mocks.createEntry).toHaveBeenCalledWith("", [], null),
    );

    harness.updateGuard({ isDirty: true });
    fireEvent.click(getDestinationLink());
    await waitFor(() => expect(flush).toHaveBeenCalledTimes(1));

    await act(async () => {
      save.reject(new Error("Save failed"));
      await save.promise.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        "Could not save your changes. Please try again.",
      ),
    );

    await act(async () => {
      creation.resolve("entry-pending");
      await creation.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await waitFor(() =>
      expect(getAddButton().hasAttribute("disabled")).toBe(false),
    );
    expect(mocks.push).not.toHaveBeenCalled();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);

    harness.updateGuard({ isDirty: false });
    fireEvent.click(getAddButton());

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/entries/entry-pending"),
    );
    expect(mocks.getEntryTitle).toHaveBeenCalledWith("entry-pending");
    expect(mocks.createEntry).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("shows an error and allows retrying when an active creation fails", async () => {
    mocks.createEntry.mockRejectedValueOnce(new Error("Creation failed"));

    renderHarness();
    fireEvent.click(getAddButton());

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not create the entry. Please try again.",
    );
    expect(getAddButton().hasAttribute("disabled")).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
