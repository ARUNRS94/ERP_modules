/** An error whose message is safe to show to the person using the app. */
export class ErpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "ErpError";
  }
}

export const notFound = (what: string) => new ErpError(404, `${what} not found.`);
export const invalid = (message: string, field?: string) => new ErpError(400, message, field);
/** The record is in a state that doesn't allow the change (wrong status, already paid…). */
export const conflict = (message: string) => new ErpError(409, message);
export const forbidden = (message = "You don't have permission to do that.") => new ErpError(403, message);

/** Turns Postgres constraint errors into messages people can act on. Returns null for anything else. */
export function fromPgError(error: unknown): ErpError | null {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  const code = e?.code ?? e?.cause?.code;
  if (code === "23505") return new ErpError(409, "A record with the same number or code already exists.");
  if (code === "23503") return new ErpError(409, "This record is linked to other records, so it can't be removed.");
  if (code === "23514") return new ErpError(400, "A value is outside what is allowed.");
  return null;
}
