import { auth } from "@/auth";
import { NextResponse } from "next/server";

export default auth((request) => {
  if (request.auth) return;

  const signInUrl = new URL("/signin", request.nextUrl.origin);
  const callbackUrl = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  signInUrl.searchParams.set("callbackUrl", callbackUrl);

  return NextResponse.redirect(signInUrl);
});

export const config = {
  // /api/auth y /api/test-session deben ser públicos. Las estáticas tampoco
  // necesitan sesión. El proxy es solo una redirección temprana; la
  // autorización real está en las Server Actions.
  matcher: ["/((?!api|signin|_next/static|_next/image|favicon.ico).*)"],
};
