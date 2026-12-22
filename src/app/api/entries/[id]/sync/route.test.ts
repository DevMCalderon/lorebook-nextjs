/** @vitest-environment node */
// Prueba la capa HTTP del endpoint de sincronización: mismo origen, sesión,
// límites del cuerpo, validación Zod y traducción de errores del servicio.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_SYNC_REQUEST_BYTES,
  MAX_SYNC_UPDATE_CHUNK_BYTES,
  encodeBase64,
} from "@/lib/collaboration/protocol";

const { authMock, synchronizeEntryMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  synchronizeEntryMock: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: authMock,
}));

vi.mock("@/lib/collaboration/sync-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/collaboration/sync-service")>();
  return {
    ...actual,
    synchronizeEntry: synchronizeEntryMock,
  };
});

import { SyncRequestError } from "@/lib/collaboration/sync-service";
import { POST } from "./route";

const entryId = "entry-1";
const url = `http://localhost:3000/api/entries/${entryId}/sync`;

const validRequest = {
  sessionId: "session-1",
  documents: [
    {
      documentId: entryId,
      version: 0,
      generation: 0,
      stateVector: encodeBase64(new Uint8Array([0])),
    },
  ],
};

const validResponse = {
  documents: [
    {
      documentId: entryId,
      version: 1,
      generation: 0,
      update: [encodeBase64(new Uint8Array([1, 2, 3]))],
    },
  ],
};

function callRoute({
  body = JSON.stringify(validRequest),
  headers = {},
}: {
  body?: string;
  headers?: Record<string, string>;
} = {}) {
  return POST(
    new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
        "user-agent": "TestBrowser/1.0",
        ...headers,
      },
      body,
    }),
    { params: Promise.resolve({ id: entryId }) },
  );
}

beforeEach(() => {
  authMock.mockReset();
  authMock.mockResolvedValue({ user: { id: "user-1" } });
  synchronizeEntryMock.mockReset();
  synchronizeEntryMock.mockResolvedValue(validResponse);
});

describe("POST /api/entries/[id]/sync", () => {
  it("rechaza peticiones de otro origen antes de autenticar", async () => {
    const response = await callRoute({
      headers: { origin: "http://evil.example" },
    });

    expect(response.status).toBe(403);
    expect(authMock).not.toHaveBeenCalled();
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("rechaza sec-fetch-site que no sea same-origin", async () => {
    const response = await callRoute({
      headers: { origin: "", "sec-fetch-site": "cross-site" },
    });

    expect(response.status).toBe(403);
    expect(authMock).not.toHaveBeenCalled();
  });

  it("responde 415 si el content-type no es JSON", async () => {
    const response = await callRoute({
      headers: { "content-type": "text/plain" },
    });

    expect(response.status).toBe(415);
    expect(authMock).not.toHaveBeenCalled();
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("responde 401 sin sesión", async () => {
    authMock.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(401);
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("responde 400 si el cuerpo no es JSON", async () => {
    const response = await callRoute({ body: "{no-json" });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Invalid JSON body",
    });
  });

  it("responde 400 si el payload no cumple el esquema", async () => {
    const response = await callRoute({
      body: JSON.stringify({ sessionId: "", documents: [] }),
    });

    expect(response.status).toBe(400);
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("responde 413 si el cuerpo excede el máximo declarado", async () => {
    const response = await callRoute({
      headers: {
        "content-length": String(MAX_SYNC_REQUEST_BYTES + 1),
      },
    });

    expect(response.status).toBe(413);
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("responde 413 si el cuerpo excede el máximo al leerlo", async () => {
    const response = await callRoute({
      body: " ".repeat(MAX_SYNC_REQUEST_BYTES + 1),
    });

    expect(response.status).toBe(413);
    expect(synchronizeEntryMock).not.toHaveBeenCalled();
  });

  it("traduce los errores del servicio a su estado HTTP", async () => {
    synchronizeEntryMock.mockRejectedValue(
      new SyncRequestError(404, "Entry not found"),
    );

    const response = await callRoute();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Entry not found",
    });
  });

  it("oculta el detalle de errores inesperados con 500", async () => {
    synchronizeEntryMock.mockRejectedValue(new Error("database exploded"));

    const response = await callRoute();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Could not synchronize the document",
    });
  });

  it("responde 200 y delega con el usuario y el payload validado", async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(validResponse);
    expect(synchronizeEntryMock).toHaveBeenCalledWith({
      userId: "user-1",
      entryId,
      request: validRequest,
      userAgent: "TestBrowser/1.0",
    });
  });

  it("transmite respuestas grandes en streaming", async () => {
    const largeUpdate = encodeBase64(
      new Uint8Array(MAX_SYNC_UPDATE_CHUNK_BYTES),
    );
    const largeResponse = {
      documents: [
        {
          documentId: entryId,
          version: 1,
          generation: 0,
          update: largeUpdate,
        },
      ],
    };
    synchronizeEntryMock.mockResolvedValue(largeResponse);

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual(largeResponse);
  });
});
