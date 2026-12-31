import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteLocalEntryPersistence } from "./client-session";

function deleteRequest(
  name: string,
  callbacks: {
    onBlocked?: (name: string) => void;
  } = {},
) {
  const request = {
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
    error: null as Error | null,
    result: undefined,
  };
  queueMicrotask(() => {
    if (callbacks.onBlocked) {
      callbacks.onBlocked(name);
      request.onblocked?.();
      return;
    }
    request.onsuccess?.();
  });
  return request;
}

const entryId = "11111111-1111-4111-8111-111111111111";
const baseName = `lorebook-entry:${entryId}:g0`;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("deleteLocalEntryPersistence", () => {
  it("borra todas las cachés del UUID y sus punteros sin tocar otras entries", async () => {
    const deleteDatabase = vi.fn((name: string) =>
      deleteRequest(name),
    );
    vi.stubGlobal("indexedDB", {
      databases: vi.fn(async () => [
        { name: baseName },
        { name: `${baseName}:c2` },
        { name: `${baseName}:recovery` },
        { name: "lorebook-entry:another:g0" },
      ]),
      deleteDatabase,
    });
    localStorage.setItem(`lorebook-collab-persistence:${entryId}`, "{}");
    localStorage.setItem("lorebook-collab-persistence:another", "{}");
    sessionStorage.setItem(`lorebook-collab-ack:${entryId}:g0`, "ack");
    sessionStorage.setItem("lorebook-collab-ack:another:g0", "ack");

    await deleteLocalEntryPersistence(entryId);

    expect(deleteDatabase.mock.calls.map(([name]) => name).sort()).toEqual(
      [baseName, `${baseName}:c2`, `${baseName}:recovery`].sort(),
    );
    expect(
      localStorage.getItem(`lorebook-collab-persistence:${entryId}`),
    ).toBeNull();
    expect(
      localStorage.getItem("lorebook-collab-persistence:another"),
    ).toBe("{}");
    expect(
      sessionStorage.getItem(`lorebook-collab-ack:${entryId}:g0`),
    ).toBeNull();
    expect(sessionStorage.getItem("lorebook-collab-ack:another:g0")).toBe(
      "ack",
    );
  });

  it("avisa si otra pestaña bloquea el borrado de la base Yjs", async () => {
    const deleteDatabase = vi.fn((name: string) =>
      deleteRequest(name, {
        onBlocked: () => {
          // Simula una conexión abierta en otra pestaña.
        },
      }),
    );
    vi.stubGlobal("indexedDB", {
      databases: vi.fn(async () => [{ name: baseName }]),
      deleteDatabase,
    });

    await expect(deleteLocalEntryPersistence(entryId)).rejects.toThrow(
      "another tab",
    );
    expect(deleteDatabase).toHaveBeenCalledWith(baseName);
  });
});
