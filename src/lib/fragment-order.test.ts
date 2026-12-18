import { describe, expect, it } from "vitest";
import { reconcileFragmentOrder } from "./fragment-order";

type TestFragment = {
  localId: string;
  createdAt: string | null;
};

function fragment(localId: string, createdAt: string | null): TestFragment {
  return { localId, createdAt };
}

describe("reconcileFragmentOrder", () => {
  it("orders persisted fragments by createdAt descending", () => {
    const older = fragment("older", "2026-01-01T00:00:01.000Z");
    const newer = fragment("newer", "2026-01-01T00:00:02.000Z");

    expect(reconcileFragmentOrder([older, newer])).toEqual([newer, older]);
  });

  it("moves a retried fragment according to its newer server timestamp", () => {
    const createdEarlier = fragment(
      "created-earlier",
      "2026-01-01T00:00:02.000Z",
    );
    const retried = fragment("retried", "2026-01-01T00:00:03.000Z");

    expect(reconcileFragmentOrder([createdEarlier, retried])).toEqual([
      retried,
      createdEarlier,
    ]);
  });

  it("keeps pending fragments in their current positions", () => {
    const older = fragment("older", "2026-01-01T00:00:01.000Z");
    const pending = fragment("pending", null);
    const newer = fragment("newer", "2026-01-01T00:00:02.000Z");

    expect(reconcileFragmentOrder([older, pending, newer])).toEqual([
      newer,
      pending,
      older,
    ]);
  });

  it("preserves relative order for equal timestamps", () => {
    const first = fragment("first", "2026-01-01T00:00:01.000Z");
    const second = fragment("second", "2026-01-01T00:00:01.000Z");

    expect(reconcileFragmentOrder([first, second])).toEqual([first, second]);
  });
});
