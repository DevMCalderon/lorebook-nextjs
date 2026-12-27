// Clasificación compartida de fallos de guardado en cliente: un error
// definitivo se descarta sin pausar la cola; los transitorios siguen en Retry.
export class NonRetryableSaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableSaveError";
  }
}

export function isRetryableSaveError(error: unknown): boolean {
  return !(error instanceof NonRetryableSaveError);
}
