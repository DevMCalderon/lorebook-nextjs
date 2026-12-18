// Verifica que requireUserId resuelva la sesión una sola vez por petición y
// mantenga la redirección cuando no hay usuario autenticado.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, redirectMock, clearCaches } = vi.hoisted(() => {
  const clearCaches: Array<() => void> = [];
  return {
    authMock: vi.fn(),
    redirectMock: vi.fn(),
    clearCaches,
  };
});

vi.mock("@/auth", () => ({ auth: authMock }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    cache: <TArgs extends unknown[], TResult>(
      fn: (...args: TArgs) => TResult,
    ) => {
      const results = new Map<TArgs[0], TResult>();
      clearCaches.push(() => results.clear());

      return (...args: TArgs): TResult => {
        if (!results.has(args[0])) {
          results.set(args[0], fn(...args));
        }
        return results.get(args[0]) as TResult;
      };
    },
  };
});

import { requireUserId } from "./require-user-id";

describe("requireUserId", () => {
  beforeEach(() => {
    authMock.mockReset();
    redirectMock.mockReset();
    for (const clear of clearCaches) {
      clear();
    }
  });

  it("returns the user id and resolves the session once per request", async () => {
    authMock.mockResolvedValue({ user: { id: "user-1" } });

    await expect(requireUserId()).resolves.toBe("user-1");
    await expect(requireUserId()).resolves.toBe("user-1");
    expect(authMock).toHaveBeenCalledTimes(1);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("redirects to signin when there is no session", async () => {
    authMock.mockResolvedValue(null);
    redirectMock.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(requireUserId()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/signin");
  });
});
