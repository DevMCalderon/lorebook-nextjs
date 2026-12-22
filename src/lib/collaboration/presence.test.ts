import { describe, expect, it } from "vitest";
import {
  buildPresenceName,
  createPresenceAlias,
  createPresenceIdentity,
  getDeviceLabel,
  getPresenceColor,
} from "./presence";

describe("getDeviceLabel", () => {
  it("detects common browsers", () => {
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
      ),
    ).toBe("Chrome");
    expect(
      getDeviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Firefox/120.0"),
    ).toBe("Firefox");
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (Macintosh) AppleWebKit/605.1 Version/17 Safari/605.1",
      ),
    ).toBe("Safari");
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Edg/120.0",
      ),
    ).toBe("Edge");
  });

  it("detects iOS browser tokens before Safari", () => {
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Chrome");
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/120.0 Mobile/15E148 Safari/605.1.15",
      ),
    ).toBe("Firefox");
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0.2210.126 Version/17.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Edge");
    expect(
      getDeviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari");
  });

  it("falls back when the user agent is missing or unknown", () => {
    expect(getDeviceLabel(null)).toBe("Unknown device");
    expect(getDeviceLabel("")).toBe("Unknown device");
    expect(getDeviceLabel("curl/8.0")).toBe("Unknown device");
  });
});

describe("buildPresenceName", () => {
  it("combines the account name with the device label", () => {
    expect(buildPresenceName("  Ana  ", "Chrome")).toBe("Ana (Chrome)");
  });

  it("trims the device label and omits it when empty", () => {
    expect(buildPresenceName("Ana", "  ")).toBe("Ana");
    expect(buildPresenceName("Ana", null)).toBe("Ana");
  });

  it("returns null when there is no account name", () => {
    expect(buildPresenceName(null, "Chrome")).toBeNull();
    expect(buildPresenceName("   ", "Chrome")).toBeNull();
  });
});

describe("createPresenceAlias", () => {
  it("is deterministic with an injected random source", () => {
    expect(createPresenceAlias(() => 0)).toBe("Amber Badger");
    expect(createPresenceAlias(() => 0.999999)).toBe("Witty Wren");
  });

  it("clamps out-of-range random values", () => {
    expect(createPresenceAlias(() => -1)).toBe("Amber Badger");
    expect(createPresenceAlias(() => Number.NaN)).toBe("Amber Badger");
    expect(createPresenceAlias(() => 42)).toBe("Witty Wren");
  });
});

describe("getPresenceColor", () => {
  it("returns a stable hex color for the same seed", () => {
    const first = getPresenceColor("session-123");
    const second = getPresenceColor("session-123");

    expect(first).toBe(second);
    expect(first).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("only returns palette colors", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(getPresenceColor(`session-${index}`)).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe("createPresenceIdentity", () => {
  it("uses the account name and device label when available", () => {
    const identity = createPresenceIdentity({
      accountName: "Ana",
      deviceLabel: "Firefox",
      sessionId: "session-a",
    });

    expect(identity).toEqual({
      sessionId: "session-a",
      name: "Ana (Firefox)",
      color: getPresenceColor("session-a"),
    });
  });

  it("falls back to a random alias when the account name is missing", () => {
    const identity = createPresenceIdentity({
      accountName: null,
      deviceLabel: "Chrome",
      sessionId: "session-b",
      random: () => 0,
    });

    expect(identity.name).toBe("Amber Badger");
    expect(identity.color).toBe(getPresenceColor("session-b"));
  });
});
