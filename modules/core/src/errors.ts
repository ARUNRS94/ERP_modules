/** An error whose message is safe to show to the person using the app. */
export class ErpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string,
    /** Also report it (to createHandler's onError): it points to an outage or a race, not a mistake in what was sent. */
    readonly report = false,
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

const DB_DOWN = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "57P01", "57P02", "57P03", "53300", "08000", "08001", "08003", "08006"]);

/** Turns Postgres errors into messages people can act on. Returns null for anything else. */
export function fromPgError(error: unknown): ErpError | null {
  const e = error as { code?: string; message?: string; cause?: { code?: string } } | null;
  const code = e?.code ?? e?.cause?.code;
  // Two changes to the same rows at once: trying again works.
  if (code === "40P01" || code === "40001") return new ErpError(409, "Someone else was changing this at the same moment. Try again.", undefined, true);
  if ((code && DB_DOWN.has(code)) || /timeout exceeded when trying to connect|Connection terminated|Query read timeout/i.test(e?.message ?? ""))
    return new ErpError(503, "The service isn't responding right now. Try again in a minute.", undefined, true);
  if (code === "23505") return new ErpError(409, "A record with the same number or code already exists.");
  if (code === "23503") return new ErpError(409, "This record is linked to other records, so it can't be removed.");
  if (code === "23514") return new ErpError(400, "A value is outside what is allowed.");
  return null;
}
