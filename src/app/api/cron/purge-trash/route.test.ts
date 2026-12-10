/** @vitest-environment node */
// Prueba la autorización del cron: en producción no debe purgar sin CRON_SECRET.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { purgeExpiredTrashMock, revalidatePathMock } = vi.hoisted(() => ({
  purgeExpiredTrashMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/trash-purge", () => ({
  purgeExpiredTrash: purgeExpiredTrashMock,
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

import { GET } from "./route";

const cronUrl = "http://localhost/api/cron/purge-trash";

function callCron(authorization?: string) {
  return GET(
    new Request(cronUrl, {
      headers: authorization ? { authorization } : undefined,
    }),
  );
}

beforeEach(() => {
  purgeExpiredTrashMock.mockReset();
  purgeExpiredTrashMock.mockResolvedValue(0);
  revalidatePathMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/cron/purge-trash", () => {
  it("responde 500 sin purgar si falta CRON_SECRET en producción", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRON_SECRET", "");

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(purgeExpiredTrashMock).not.toHaveBeenCalled();
  });

  it("responde 401 sin purgar si el header no coincide", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRON_SECRET", "secret");

    const response = await callCron("Bearer incorrecto");

    expect(response.status).toBe(401);
    expect(purgeExpiredTrashMock).not.toHaveBeenCalled();
  });

  it("purga y revalida la papelera con el header correcto", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRON_SECRET", "secret");
    purgeExpiredTrashMock.mockResolvedValue(2);

    const response = await callCron("Bearer secret");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      purgedEntries: 2,
    });
    expect(purgeExpiredTrashMock).toHaveBeenCalledOnce();
    expect(revalidatePathMock).toHaveBeenCalledWith("/trash");
  });

  it("permite purgar sin secreto fuera de producción", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CRON_SECRET", "");

    const response = await callCron();

    expect(response.status).toBe(200);
    expect(purgeExpiredTrashMock).toHaveBeenCalledOnce();
  });
});
