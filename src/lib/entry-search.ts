export type EntrySearchSnippet = {
  before: string;
  match: string;
  after: string;
};

export type TextMatch = {
  start: number;
  end: number;
};

// El servidor no devuelve el plainText completo: solo un fragmento por resultado.
export const CONTENT_SEARCH_LIMIT = 30;

const SNIPPET_RADIUS = 60;

function normalizeCharacter(character: string): string {
  return character
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

// Búsqueda insensible a mayúsculas y acentos: "cafe" debe encontrar "café".
export function normalizeSearchTerm(value: string): string {
  return normalizeCharacter(value).trim();
}

// Guarda un índice por cada carácter normalizado para poder volver al texto
// original y resaltar la coincidencia tal como está escrita.
function buildNormalizedIndex(plainText: string): {
  text: string;
  originalIndexes: number[];
} {
  const characters: string[] = [];
  const originalIndexes: number[] = [];

  for (let index = 0; index < plainText.length; index += 1) {
    const normalized = normalizeCharacter(plainText[index]);

    for (const character of normalized) {
      characters.push(character);
      originalIndexes.push(index);
    }
  }

  return { text: characters.join(""), originalIndexes };
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ");
}

export function buildSnippet(
  plainText: string,
  term: string,
  radius = SNIPPET_RADIUS,
): EntrySearchSnippet | null {
  const normalizedTerm = normalizeSearchTerm(term);
  if (!normalizedTerm) return null;

  const { text: normalizedText, originalIndexes } =
    buildNormalizedIndex(plainText);
  const matchStart = normalizedText.indexOf(normalizedTerm);
  if (matchStart === -1) return null;

  const matchEnd = matchStart + normalizedTerm.length;
  const originalStart = originalIndexes[matchStart];
  const originalEnd = originalIndexes[matchEnd - 1] + 1;

  let windowStart = Math.max(0, originalStart - radius);
  let windowEnd = Math.min(plainText.length, originalEnd + radius);

  // Recortamos en espacios para no partir palabras a la mitad.
  if (windowStart > 0) {
    const spaceIndex = plainText.indexOf(" ", windowStart);
    if (spaceIndex !== -1 && spaceIndex < originalStart) {
      windowStart = spaceIndex + 1;
    }
  }

  if (windowEnd < plainText.length) {
    const spaceIndex = plainText.lastIndexOf(" ", windowEnd);
    if (spaceIndex !== -1 && spaceIndex >= originalEnd) {
      windowEnd = spaceIndex;
    }
  }

  const before = collapseWhitespace(plainText.slice(windowStart, originalStart));
  const after = collapseWhitespace(plainText.slice(originalEnd, windowEnd));

  return {
    before: `${windowStart > 0 ? "…" : ""}${before}`,
    match: collapseWhitespace(plainText.slice(originalStart, originalEnd)),
    after: `${after}${windowEnd < plainText.length ? "…" : ""}`,
  };
}

// Devuelve todas las coincidencias sin solapar, con índices del texto original.
export function findTextMatches(text: string, term: string): TextMatch[] {
  const normalizedTerm = normalizeSearchTerm(term);
  if (!normalizedTerm) return [];

  const { text: normalizedText, originalIndexes } =
    buildNormalizedIndex(text);
  const matches: TextMatch[] = [];
  let searchFrom = 0;

  while (searchFrom <= normalizedText.length - normalizedTerm.length) {
    const matchStart = normalizedText.indexOf(normalizedTerm, searchFrom);
    if (matchStart === -1) break;

    const matchEnd = matchStart + normalizedTerm.length;
    matches.push({
      start: originalIndexes[matchStart],
      end: originalIndexes[matchEnd - 1] + 1,
    });
    searchFrom = matchEnd;
  }

  return matches;
}
