// Endpoint de polling/sincronización de una entry. Valida sesión, mismo origen,
// tamaño del cuerpo y delega el merge Yjs en el servicio de sincronización.
import { auth } from "@/auth";
import {
  MAX_SYNC_REQUEST_BYTES,
  syncRequestSchema,
  type SyncRequest,
} from "@/lib/collaboration/protocol";
import {
  SyncRequestError,
  synchronizeEntry,
} from "@/lib/collaboration/sync-service";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin !== null) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return false;
    } catch {
      return false;
    }
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") return false;

  return true;
}

function hasJsonContentType(request: Request): boolean {
  const contentType = request.headers.get("content-type");
  return contentType?.toLowerCase().startsWith("application/json") ?? false;
}

async function readLimitedJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_SYNC_REQUEST_BYTES
  ) {
    throw new SyncRequestError(413, "Request body is too large");
  }

  if (!request.body) {
    throw new SyncRequestError(400, "Missing request body");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_SYNC_REQUEST_BYTES) {
      await reader.cancel();
      throw new SyncRequestError(413, "Request body is too large");
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw new SyncRequestError(400, "Invalid JSON body");
  }
}

function errorResponse(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isSameOriginRequest(request)) {
      return errorResponse(403, "Cross-origin request rejected");
    }
    if (!hasJsonContentType(request)) {
      return errorResponse(415, "Unsupported content type");
    }

    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) {
      return errorResponse(401, "Unauthorized");
    }

    const { id: entryId } = await params;
    const body = await readLimitedJson(request);
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(400, "Invalid sync request");
    }

    const response = await synchronizeEntry({
      userId,
      entryId,
      request: parsed.data as SyncRequest,
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json(response);
  } catch (error) {
    if (error instanceof SyncRequestError) {
      return errorResponse(error.status, error.message);
    }
    return errorResponse(500, "Could not synchronize the document");
  }
}
