// Contrato de sincronización: helpers base64 y validación Zod de los payloads
// que viajan entre el cliente y los endpoints de polling.
import { z } from "zod";

export const MAX_SYNC_DOCUMENTS = 50;
export const MAX_SYNC_UPDATE_CHUNK_BYTES = 1024 * 1024;
// Vercel rechaza por defecto cuerpos de más de 4,5 MB. Tres trozos (3 MiB)
// dejan el base64 en ~4 MiB y el resto de campos dentro del límite.
export const MAX_SYNC_UPDATE_CHUNKS = 3;
export const MAX_SYNC_UPDATE_BYTES =
  MAX_SYNC_UPDATE_CHUNK_BYTES * MAX_SYNC_UPDATE_CHUNKS;
export const MAX_SYNC_STATE_VECTOR_BYTES = 64 * 1024;
export const MAX_SYNC_SEED_BLOCKS = 10_000;
export const MAX_AWARENESS_BYTES = 64 * 1024;
// El cuerpo debe admitir el update máximo en base64 más los demás campos.
export const MAX_SYNC_REQUEST_BYTES =
  Math.ceil(MAX_SYNC_UPDATE_BYTES / 3) * 4 + 256 * 1024;
export const DOCUMENT_TOO_LARGE_MESSAGE =
  "Document exceeds the maximum sync size";

const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

export function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  if (!BASE64_PATTERN.test(value)) {
    throw new Error("Invalid base64 value");
  }

  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function isValidBase64(value: string): boolean {
  if (!BASE64_PATTERN.test(value)) return false;
  try {
    decodeBase64(value);
    return true;
  } catch {
    return false;
  }
}

function getDecodedByteLength(value: string): number {
  if (value.length === 0) return 0;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return (value.length * 3) / 4 - padding;
}

function base64BytesSchema(maxBytes: number) {
  return z
    .string()
    .max(Math.ceil(maxBytes / 3) * 4)
    .refine(isValidBase64, "Invalid base64")
    .refine(
      (value) => getDecodedByteLength(value) <= maxBytes,
      `Payload exceeds ${maxBytes} bytes`,
    );
}

// Un update de Yjs se parte en trozos antes de codificarlo para que un estado
// completo grande no choque con el límite de un solo campo base64. Los updates
// pequeños siguen viajando como cadena para no romper pestañas abiertas durante
// un despliegue.

// Se aplica también antes de guardar cualquier Y.Doc: si un documento supera
// este límite, un cliente obsoleto no podría recibir su estado completo.
export function assertUpdateWithinLimit(bytes: Uint8Array): void {
  if (bytes.length > MAX_SYNC_UPDATE_BYTES) {
    throw new RangeError(DOCUMENT_TOO_LARGE_MESSAGE);
  }
}

export function encodeUpdateChunks(bytes: Uint8Array): string[] {
  assertUpdateWithinLimit(bytes);
  const chunks: string[] = [];
  for (
    let offset = 0;
    offset < bytes.length;
    offset += MAX_SYNC_UPDATE_CHUNK_BYTES
  ) {
    chunks.push(
      encodeBase64(
        bytes.subarray(offset, offset + MAX_SYNC_UPDATE_CHUNK_BYTES),
      ),
    );
  }
  return chunks;
}

export function decodeUpdateChunks(
  chunks: readonly string[],
): Uint8Array<ArrayBuffer> {
  const decodedChunks = chunks.map((chunk) => decodeBase64(chunk));
  const totalLength = decodedChunks.reduce(
    (total, chunk) => total + chunk.length,
    0,
  );
  const bytes = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of decodedChunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export function encodeUpdatePayload(bytes: Uint8Array): string | string[] {
  assertUpdateWithinLimit(bytes);
  return bytes.length <= MAX_SYNC_UPDATE_CHUNK_BYTES
    ? encodeBase64(bytes)
    : encodeUpdateChunks(bytes);
}

export function decodeUpdatePayload(
  value: string | readonly string[],
): Uint8Array<ArrayBuffer> {
  return typeof value === "string"
    ? decodeBase64(value)
    : decodeUpdateChunks(value);
}

const legacyUpdateSchema = base64BytesSchema(MAX_SYNC_UPDATE_CHUNK_BYTES);
const updateChunksSchema = z
  .array(base64BytesSchema(MAX_SYNC_UPDATE_CHUNK_BYTES))
  .max(MAX_SYNC_UPDATE_CHUNKS);
const updatePayloadSchema = z.union([legacyUpdateSchema, updateChunksSchema]);

export const syncDocumentRequestSchema = z.object({
  documentId: z.string().min(1).max(64),
  version: z.number().int().nonnegative(),
  generation: z.number().int().nonnegative(),
  stateVector: base64BytesSchema(MAX_SYNC_STATE_VECTOR_BYTES),
  update: updatePayloadSchema.optional(),
  // Bloques de BlockNote usados solo cuando el servidor aún no tiene Yjs.
  // Su forma se valida al convertirlos, no aquí.
  seed: z.array(z.unknown()).max(MAX_SYNC_SEED_BLOCKS).optional(),
});

export const syncRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  documents: z
    .array(syncDocumentRequestSchema)
    .min(1)
    .max(MAX_SYNC_DOCUMENTS),
  awareness: base64BytesSchema(MAX_AWARENESS_BYTES).optional(),
});

export const presencePeerSchema = z.object({
  sessionId: z.string().min(1).max(128),
  name: z.string().min(1).max(160),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  awareness: base64BytesSchema(MAX_AWARENESS_BYTES).optional(),
});

export const syncDocumentResponseSchema = z.object({
  documentId: z.string().min(1).max(64),
  version: z.number().int().nonnegative(),
  generation: z.number().int().nonnegative(),
  update: updatePayloadSchema.optional(),
  reset: z.boolean().optional(),
});

export const syncResponseSchema = z.object({
  documents: z.array(syncDocumentResponseSchema),
  peers: z.array(presencePeerSchema).optional(),
  entryName: z.string().optional(),
});

export type SyncDocumentRequest = z.infer<typeof syncDocumentRequestSchema>;
export type SyncRequest = z.infer<typeof syncRequestSchema>;
export type SyncDocumentResponse = z.infer<typeof syncDocumentResponseSchema>;
export type SyncResponse = z.infer<typeof syncResponseSchema>;
export type PresencePeer = z.infer<typeof presencePeerSchema>;
