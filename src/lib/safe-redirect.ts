const DEFAULT_REDIRECT_PATH = "/";

// Solo aceptamos rutas internas. Rechazamos URLs absolutas, rutas
// protocol-relative ("//evil.com") y barras invertidas, que algunos navegadores
// interpretan como parte del host.
export function getSafeRedirectPath(
  value: unknown,
  fallback: string = DEFAULT_REDIRECT_PATH,
): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//")) return fallback;
  if (value.includes("\\")) return fallback;

  return value;
}
