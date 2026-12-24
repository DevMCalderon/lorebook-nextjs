// Identidad efímera para la presencia: nombre visible (cuenta + dispositivo o
// alias aleatorio) y color estable derivado de la sesión.
const PRESENCE_COLOR_PALETTE = [
  "#e11d48",
  "#c026d3",
  "#7c3aed",
  "#2563eb",
  "#0891b2",
  "#059669",
  "#ca8a04",
  "#ea580c",
  "#db2777",
  "#4f46e5",
] as const;

const ALIAS_ADJECTIVES = [
  "Amber",
  "Brave",
  "Calm",
  "Clever",
  "Dusty",
  "Eager",
  "Frosty",
  "Gentle",
  "Golden",
  "Happy",
  "Lucky",
  "Misty",
  "Nimble",
  "Quiet",
  "Rapid",
  "Silver",
  "Sunny",
  "Swift",
  "Warm",
  "Witty",
] as const;

const ALIAS_NOUNS = [
  "Badger",
  "Comet",
  "Dolphin",
  "Falcon",
  "Fox",
  "Heron",
  "Lynx",
  "Maple",
  "Otter",
  "Owl",
  "Panda",
  "River",
  "Sparrow",
  "Tiger",
  "Willow",
  "Wolf",
  "Wren",
] as const;

export type PresenceIdentity = {
  sessionId: string;
  name: string;
  color: string;
};

export type PresenceIdentityInput = {
  accountName: string | null | undefined;
  deviceLabel?: string | null;
  sessionId: string;
  random?: () => number;
};

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(0.999999, Math.max(0, value));
}

function pick<T>(items: readonly T[], random: () => number): T {
  const index = Math.floor(clampRandom(random()) * items.length);
  return items[index];
}

export function getDeviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent) return "Unknown device";
  if (/Edg\/|EdgiOS\//.test(userAgent)) return "Edge";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Unknown device";
}

export function buildPresenceName(
  accountName: string | null | undefined,
  deviceLabel?: string | null,
): string | null {
  const normalizedAccountName = accountName?.trim();
  if (!normalizedAccountName) return null;

  const normalizedDeviceLabel = deviceLabel?.trim();
  return normalizedDeviceLabel
    ? `${normalizedAccountName} (${normalizedDeviceLabel})`
    : normalizedAccountName;
}

export function createPresenceAlias(
  random: () => number = Math.random,
): string {
  return `${pick(ALIAS_ADJECTIVES, random)} ${pick(ALIAS_NOUNS, random)}`;
}

export function getPresenceColor(seed: string): string {
  // FNV-1a de 32 bits para que el color no dependa del orden de conexión.
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return PRESENCE_COLOR_PALETTE[(hash >>> 0) % PRESENCE_COLOR_PALETTE.length];
}

export function createPresenceIdentity({
  accountName,
  deviceLabel,
  sessionId,
  random = Math.random,
}: PresenceIdentityInput): PresenceIdentity {
  const name =
    buildPresenceName(accountName, deviceLabel) ?? createPresenceAlias(random);

  return {
    sessionId,
    name,
    color: getPresenceColor(sessionId),
  };
}
