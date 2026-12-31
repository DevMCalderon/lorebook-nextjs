// Clasificación compartida de fallos de guardado en cliente: un error
// definitivo se descarta sin pausar la cola; los transitorios siguen en Retry.
export class NonRetryableSaveError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "NonRetryableSaveError";
    this.cause = cause;
  }
}

export function isRetryableSaveError(error: unknown): boolean {
  return !(error instanceof NonRetryableSaveError);
}
