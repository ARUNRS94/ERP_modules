import { ZodError } from "zod";
import type { Ctx } from "./context";
import { ErpError, forbidden, fromPgError } from "./errors";

/** The signed-in person, as the host app's `getContext` describes them. */
export interface RequestContext extends Ctx {
  /** Permission keys such as "quotations.manage" or "quotations.*", or "*" for everything. */
  permissions: readonly string[] | "*";
}

/**
 * Whether `permissions` grants `permission`. "sales.*" grants every "sales." key and "*.view" every
 * ".view" key, so a read-only role is one line.
 */
export function can(permissions: RequestContext["permissions"], permission: string): boolean {
  if (permissions === "*") return true;
  return permissions.some(
    (p) =>
      p === "*" ||
      p === permission ||
      (p.endsWith(".*") && permission.startsWith(p.slice(0, -1))) ||
      (p.startsWith("*.") && permission.endsWith(p.slice(1))),
  );
}

export function assertCan(ctx: RequestContext, permission: string) {
  if (!can(ctx.permissions, permission)) throw forbidden();
}

export interface RouteInput {
  params: Record<string, string>;
  query: Record<string, string>;
  /** The parsed JSON body. Validate it with a zod schema before use. */
  body: unknown;
  request: Request;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface Route {
  method: Method;
  /** Relative to the group's prefix, e.g. "" or ":id/revise". */
  path: string;
  /** Checked before `run`. Null means any signed-in person may call it. */
  permission: string | null;
  /** Return data to send as JSON, or a Response (e.g. a file download) to send as it is. */
  run(ctx: RequestContext, input: RouteInput): unknown;
}

/** One module's routes, mounted under `prefix` (usually the module name). */
export interface RouteGroup {
  prefix: string;
  routes: Route[];
}

const make =
  (method: Method) =>
  (path: string, permission: string | null, run: Route["run"]): Route => ({ method, path, permission, run });
export const route = { get: make("GET"), post: make("POST"), put: make("PUT"), patch: make("PATCH"), del: make("DELETE") };

export interface HandlerOptions {
  /** Where the handler is mounted, e.g. "/api/erp". */
  basePath: string;
  /** Identifies the signed-in person. Return null to refuse the request with 401. */
  getContext(request: Request): RequestContext | null | Promise<RequestContext | null>;
  groups: readonly RouteGroup[];
  /** Called with unexpected errors (not validation or permission errors). Defaults to console.error. */
  onError?(error: unknown): void;
}

const json = (body: unknown, status = 200) =>
  Response.json(body ?? { ok: true }, { status, headers: { "cache-control": "private, no-store" } });

function match(pattern: string, parts: string[]): Record<string, string> | null {
  const want = pattern.split("/").filter(Boolean);
  if (want.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const w = want[i]!;
    const p = parts[i]!;
    if (w.startsWith(":")) params[w.slice(1)] = decodeURIComponent(p);
    else if (w !== p) return null;
  }
  return params;
}

/** Turns any thrown error into a JSON response with a message people can act on. */
export function errorResponse(error: unknown, onError: (error: unknown) => void = console.error): Response {
  if (error instanceof ErpError) {
    if (error.report) onError(error);
    return json({ error: error.message, field: error.field }, error.status);
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0]!;
    return json({ error: issue.message, field: issue.path.join(".") }, 400);
  }
  const pg = fromPgError(error);
  if (pg) {
    if (pg.report) onError(error);
    return json({ error: pg.message }, pg.status);
  }
  onError(error);
  return json({ error: "Something went wrong on the server. Try again." }, 500);
}

/**
 * One handler from the standard Request to Response for any number of modules, so it works in
 * Next.js, Remix, Hono, SvelteKit and plain Node alike.
 */
export function createHandler({ basePath, getContext, groups, onError }: HandlerOptions) {
  const base = basePath.replace(/\/$/, "");
  return async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith(`${base}/`)) return json({ error: "Not found." }, 404);
      const parts = url.pathname.slice(base.length + 1).split("/").filter(Boolean);
      const group = groups.find((g) => g.prefix === parts[0]);
      const rest = parts.slice(1);
      let found: { route: Route; params: Record<string, string> } | null = null;
      let pathExists = false;
      for (const r of group?.routes ?? []) {
        const params = match(r.path, rest);
        if (!params) continue;
        pathExists = true;
        if (r.method === request.method) {
          found = { route: r, params };
          break;
        }
      }
      if (!found) return json({ error: pathExists ? "Method not allowed." : "Not found." }, pathExists ? 405 : 404);

      // A cross-site form can't send JSON, so requiring it also blocks forged requests.
      let body: unknown = undefined;
      if (["POST", "PUT", "PATCH"].includes(request.method)) {
        if (!request.headers.get("content-type")?.startsWith("application/json")) {
          return json({ error: "Send the request as application/json." }, 415);
        }
        body = await request.json().catch(() => {
          throw new ErpError(400, "The request body is not valid JSON.");
        });
      }

      const ctx = await getContext(request);
      if (!ctx) return json({ error: "Sign in again to continue." }, 401);
      if (found.route.permission && !can(ctx.permissions, found.route.permission)) throw forbidden();

      const result = await found.route.run(ctx, {
        params: found.params,
        query: Object.fromEntries(url.searchParams),
        body,
        request,
      });
      return result instanceof Response ? result : json(result);
    } catch (error) {
      return errorResponse(error, onError);
    }
  };
}
