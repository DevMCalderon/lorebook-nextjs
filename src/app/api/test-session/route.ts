import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
const testSessionSchema = z.object({ userId: z.string().min(1) });

function isTestSessionEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "production" && process.env.E2E_TEST_MODE === "1"
  );
}

function getAllowedTestUserIds(): string[] {
  return (process.env.E2E_TEST_USER_IDS ?? "")
    .split(",")
    .map((userId) => userId.trim())
    .filter(Boolean);
}

// Auth.js usa el protocolo de AUTH_URL/NEXTAUTH_URL cuando está configurado;
// si no, usa el del request. La cookie debe llevar exactamente el mismo nombre.
function usesSecureCookies(request: Request): boolean {
  const configuredUrl = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;

  if (configuredUrl) {
    try {
      return new URL(configuredUrl).protocol === "https:";
    } catch {
      // Si la URL está mal formada, Auth.js también cae al request.
    }
  }

  return new URL(request.url).protocol === "https:";
}

// Endpoint exclusivo de Playwright. Crea una sesión real en la misma tabla que
// usa Auth.js, sin activar un provider de credenciales en producción.
export async function POST(request: Request) {
  if (!isTestSessionEnabled()) {
    return new NextResponse(null, { status: 404 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsedBody = testSessionSchema.safeParse(body);

  if (
    !parsedBody.success ||
    !getAllowedTestUserIds().includes(parsedBody.data.userId)
  ) {
    return NextResponse.json(
      { ok: false, error: "Invalid test user." },
      { status: 400 },
    );
  }

  const userId = parsedBody.data.userId;
  const user = await prisma.user.upsert({
    where: { id: userId },
    update: {},
    create: {
      id: userId,
      email: `${userId}@lorebook.test`,
      name: userId,
    },
  });

  // Evita acumular sesiones de pruebas entre ejecuciones.
  await prisma.session.deleteMany({ where: { userId: user.id } });

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      sessionToken: randomUUID(),
      expires: new Date(Date.now() + SESSION_DURATION_MS),
    },
  });

  const isSecure = usesSecureCookies(request);
  const response = NextResponse.json({ ok: true, userId: user.id });

  response.cookies.set({
    name: isSecure ? "__Secure-authjs.session-token" : "authjs.session-token",
    value: session.sessionToken,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isSecure,
    expires: session.expires,
  });

  return response;
}
