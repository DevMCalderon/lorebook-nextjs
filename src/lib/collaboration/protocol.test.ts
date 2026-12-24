import { describe, expect, it } from "vitest";
import {
  MAX_SYNC_DOCUMENTS,
  MAX_SYNC_SEED_BLOCKS,
  MAX_SYNC_UPDATE_CHUNKS,
  MAX_SYNC_UPDATE_CHUNK_BYTES,
  MAX_SYNC_UPDATE_BYTES,
  DOCUMENT_TOO_LARGE_MESSAGE,
  assertUpdateWithinLimit,
  decodeBase64,
  decodeUpdateChunks,
  decodeUpdatePayload,
  encodeBase64,
  encodeUpdateChunks,
  encodeUpdatePayload,
  presencePeerSchema,
  syncRequestSchema,
  syncResponseSchema,
} from "./protocol";

function makeDocument(overrides: Record<string, unknown> = {}) {
  return {
    documentId: "entry-1",
    version: 0,
    generation: 0,
    stateVector: encodeBase64(new Uint8Array([1, 2, 3])),
    ...overrides,
  };
}

describe("base64 helpers", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
    expect(decodeBase64(encodeBase64(bytes))).toEqual(bytes);
  });

  it("round-trips empty bytes", () => {
    expect(encodeBase64(new Uint8Array())).toBe("");
    expect(decodeBase64("")).toEqual(new Uint8Array());
  });

  it("round-trips bytes larger than the internal chunk size", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 3);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = index % 256;
    }

    expect(decodeBase64(encodeBase64(bytes))).toEqual(bytes);
  });

  it("rejects invalid base64", () => {
    expect(() => decodeBase64("not base64!")).toThrow("Invalid base64");
    expect(() => decodeBase64("abc")).toThrow("Invalid base64");
    expect(() => decodeBase64("YW Jj")).toThrow("Invalid base64");
  });
});

describe("update chunks", () => {
  it("round-trips bytes that span several chunks", () => {
    const bytes = new Uint8Array(MAX_SYNC_UPDATE_CHUNK_BYTES + 5);
    bytes[0] = 1;
    bytes[MAX_SYNC_UPDATE_CHUNK_BYTES - 1] = 2;
    bytes[MAX_SYNC_UPDATE_CHUNK_BYTES] = 3;
    bytes[bytes.length - 1] = 4;

    const chunks = encodeUpdateChunks(bytes);
    expect(chunks).toHaveLength(2);
    const decoded = decodeUpdateChunks(chunks);
    expect(decoded.length).toBe(bytes.length);
    expect(decoded[0]).toBe(1);
    expect(decoded[MAX_SYNC_UPDATE_CHUNK_BYTES - 1]).toBe(2);
    expect(decoded[MAX_SYNC_UPDATE_CHUNK_BYTES]).toBe(3);
    expect(decoded[bytes.length - 1]).toBe(4);
    const payloadDecoded = decodeUpdatePayload(chunks);
    expect(payloadDecoded.length).toBe(bytes.length);
    expect(payloadDecoded[0]).toBe(1);
    expect(payloadDecoded[bytes.length - 1]).toBe(4);
  });

  it("keeps small updates as a single base64 string", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const payload = encodeUpdatePayload(bytes);

    expect(typeof payload).toBe("string");
    expect(decodeUpdatePayload(payload)).toEqual(bytes);
  });

  it("represents empty bytes without chunks", () => {
    expect(encodeUpdateChunks(new Uint8Array())).toEqual([]);
    expect(decodeUpdateChunks([])).toEqual(new Uint8Array());
  });

  it("rejects updates over the total limit", () => {
    expect(() =>
      assertUpdateWithinLimit(new Uint8Array(MAX_SYNC_UPDATE_BYTES + 1)),
    ).toThrow(DOCUMENT_TOO_LARGE_MESSAGE);
    expect(() =>
      assertUpdateWithinLimit(new Uint8Array(MAX_SYNC_UPDATE_BYTES)),
    ).not.toThrow();
    expect(() =>
      encodeUpdateChunks(new Uint8Array(MAX_SYNC_UPDATE_BYTES + 1)),
    ).toThrow(RangeError);
  });
});

describe("syncRequestSchema", () => {
  it("accepts a valid request with optional fields", () => {
    const result = syncRequestSchema.safeParse({
      sessionId: "session-1",
      documents: [
        makeDocument({
          update: [encodeBase64(new Uint8Array([4, 5, 6]))],
          seed: [{ type: "paragraph" }],
        }),
      ],
      awareness: encodeBase64(new Uint8Array([7, 8])),
    });

    expect(result.success).toBe(true);
  });

  it("accepts a document without update, seed or awareness", () => {
    const result = syncRequestSchema.safeParse({
      sessionId: "session-1",
      documents: [makeDocument()],
    });

    expect(result.success).toBe(true);
  });

  it("rejects missing or empty required fields", () => {
    expect(
      syncRequestSchema.safeParse({
        sessionId: "",
        documents: [makeDocument()],
      }).success,
    ).toBe(false);
    expect(
      syncRequestSchema.safeParse({ sessionId: "s", documents: [] }).success,
    ).toBe(false);
    expect(
      syncRequestSchema.safeParse({
        sessionId: "s",
        documents: [makeDocument({ stateVector: "not base64!" })],
      }).success,
    ).toBe(false);
  });

  it("rejects negative versions and generations", () => {
    expect(
      syncRequestSchema.safeParse({
        sessionId: "s",
        documents: [makeDocument({ version: -1 })],
      }).success,
    ).toBe(false);
    expect(
      syncRequestSchema.safeParse({
        sessionId: "s",
        documents: [makeDocument({ generation: -1 })],
      }).success,
    ).toBe(false);
  });

  it("rejects a chunk larger than the limit", () => {
    const oversized = new Uint8Array(MAX_SYNC_UPDATE_CHUNK_BYTES + 1);
    const result = syncRequestSchema.safeParse({
      sessionId: "s",
      documents: [makeDocument({ update: [encodeBase64(oversized)] })],
    });

    expect(result.success).toBe(false);
  });

  it("accepts a chunk exactly at the limit", () => {
    const exact = new Uint8Array(MAX_SYNC_UPDATE_CHUNK_BYTES);
    const result = syncRequestSchema.safeParse({
      sessionId: "s",
      documents: [makeDocument({ update: [encodeBase64(exact)] })],
    });

    expect(result.success).toBe(true);
  });

  it("rejects more chunks than allowed", () => {
    const update = Array.from({ length: MAX_SYNC_UPDATE_CHUNKS + 1 }, () =>
      encodeBase64(new Uint8Array([1])),
    );
    const result = syncRequestSchema.safeParse({
      sessionId: "s",
      documents: [makeDocument({ update })],
    });

    expect(result.success).toBe(false);
  });

  it("accepts an update split across several chunks", () => {
    const result = syncRequestSchema.safeParse({
      sessionId: "s",
      documents: [
        makeDocument({
          update: [
            encodeBase64(new Uint8Array([1, 2])),
            encodeBase64(new Uint8Array([3, 4])),
          ],
        }),
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects more documents than allowed", () => {
    const documents = Array.from({ length: MAX_SYNC_DOCUMENTS + 1 }, (_, i) =>
      makeDocument({ documentId: `doc-${i}` }),
    );

    expect(
      syncRequestSchema.safeParse({ sessionId: "s", documents }).success,
    ).toBe(false);
  });

  it("rejects seeds with too many blocks", () => {
    const seed = Array.from({ length: MAX_SYNC_SEED_BLOCKS + 1 }, () => ({}));
    const result = syncRequestSchema.safeParse({
      sessionId: "s",
      documents: [makeDocument({ seed })],
    });

    expect(result.success).toBe(false);
  });
});

describe("syncResponseSchema", () => {
  it("accepts updates and resets", () => {
    const result = syncResponseSchema.safeParse({
      documents: [
        {
          documentId: "entry-1",
          version: 2,
          generation: 1,
          update: [encodeBase64(new Uint8Array([1]))],
          reset: true,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("accepts an empty update array", () => {
    const result = syncResponseSchema.safeParse({
      documents: [
        { documentId: "entry-1", version: 1, generation: 0, update: [] },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects invalid base64 updates", () => {
    const result = syncResponseSchema.safeParse({
      documents: [
        {
          documentId: "entry-1",
          version: 1,
          generation: 0,
          update: ["%%"],
        },
      ],
    });

    expect(result.success).toBe(false);
  });
});

describe("presencePeerSchema", () => {
  it("accepts a valid peer", () => {
    expect(
      presencePeerSchema.safeParse({
        sessionId: "session-1",
        name: "Ana (Chrome)",
        color: "#2563eb",
      }).success,
    ).toBe(true);
  });

  it("rejects invalid colors and empty names", () => {
    expect(
      presencePeerSchema.safeParse({
        sessionId: "session-1",
        name: "Ana",
        color: "blue",
      }).success,
    ).toBe(false);
    expect(
      presencePeerSchema.safeParse({
        sessionId: "session-1",
        name: "",
        color: "#2563eb",
      }).success,
    ).toBe(false);
  });
});
