/**
 * Who is acting, and for which company. Every service call takes one.
 * Build it from your session, never from the request's URL or body.
 */
export interface Ctx {
  /** The company, branch or tenant whose records these are. */
  workspaceId: string;
  /** The signed-in person's name, email or id, recorded in the audit log. */
  actor?: string | null;
  /** IANA time zone used for "today" when a date is left out, e.g. "Asia/Kolkata". Defaults to UTC. */
  timeZone?: string;
  /** Role or approval-stage keys the person holds (used by approval chains such as indents). */
  roles?: readonly string[];
}

/** Today's date as YYYY-MM-DD in the context's time zone. */
export function today(ctx?: Pick<Ctx, "timeZone">, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ctx?.timeZone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export const actorOf = (ctx: Ctx) => ctx.actor ?? null;
