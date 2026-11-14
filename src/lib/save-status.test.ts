import { describe, expect, it } from "vitest";
import { combineSaveStatuses, hasPendingSave } from "./save-status";

describe("combineSaveStatuses", () => {
  it("prioriza saving sobre cualquier otro estado", () => {
    expect(
      combineSaveStatuses(["idle", "unsaved", "saving", "saved"]),
    ).toBe("saving");
  });

  it("prioriza unsaved sobre saved e idle", () => {
    expect(combineSaveStatuses(["idle", "saved", "unsaved"])).toBe("unsaved");
  });

  it("muestra saved cuando no hay nada pendiente", () => {
    expect(combineSaveStatuses(["idle", "saved"])).toBe("saved");
  });

  it("mantiene idle cuando todos están idle", () => {
    expect(combineSaveStatuses(["idle", "idle"])).toBe("idle");
  });

  it("trata una lista vacía como idle", () => {
    expect(combineSaveStatuses([])).toBe("idle");
  });
});

describe("hasPendingSave", () => {
  it("considera pendientes unsaved y saving", () => {
    expect(hasPendingSave("unsaved")).toBe(true);
    expect(hasPendingSave("saving")).toBe(true);
  });

  it("no considera pendientes idle ni saved", () => {
    expect(hasPendingSave("idle")).toBe(false);
    expect(hasPendingSave("saved")).toBe(false);
  });
});
