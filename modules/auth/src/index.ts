import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  audit,
  conflict,
  defineTable,
  ErpError,
  inTransaction,
  invalid,
  listAudit,
  notFound,
  route,
  toDb,
  zListQuery,
  zName,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
} from "@erp/core";

/**
 * Sign-in, taken from t3test and magu (bcrypt password hashes, a signed session token in an
 * http-only cookie) and made reusable: accounts per workspace, sessions that can be signed out,
 * lockout after repeated wrong passwords, and one-time password reset links.
 *
 * It answers "who is this?". What they may do stays with the access module: pass the session's
 * user id to access.contextFor().
 */
export interface User {
  id: string;
  workspaceId: string;
  email: string;
  name: string;
  active: boolean;
  /** Set when an administrator gave them a password: they should pick their own after signing in. */
  mustChangePassword: boolean;
  failedLogins: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface UserRow extends User {
  passwordHash: string;
}

export interface Session {
  id: string;
  workspaceId: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  ip: string | null;
  userAgent: string | null;
}

const users = defineTable<UserRow>("auth_users", {
  id: "text",
  workspaceId: "text",
  email: "text",
  name: "text",
  passwordHash: "text",
  active: "bool",
  mustChangePassword: "bool",
  failedLogins: "int",
  lockedUntil: "time",
  lastLoginAt: "time",
  passwordChangedAt: "time",
  createdAt: "time",
  updatedAt: "time",
});

const sessions = defineTable<Session>("auth_sessions", {
  id: "text",
  workspaceId: "text",
  userId: "text",
  createdAt: "time",
  expiresAt: "time",
  lastSeenAt: "time",
  revokedAt: "time",
  ip: "text",
  userAgent: "text",
});

export const manifest: ModuleManifest = {
  name: "auth",
  dependsOn: ["core"],
  permissions: {
    "auth.view": "See people's accounts and sign-in history",
    "auth.manage": "Add people, switch accounts off, unlock them and issue reset links",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table auth_users (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  email text not null,
  name text not null,
  password_hash text not null,
  active boolean not null default true,
  must_change_password boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  password_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index auth_users_email_idx on auth_users (workspace_id, lower(email));

create table auth_sessions (
  id uuid primary key,
  workspace_id text not null,
  user_id uuid not null references auth_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create index auth_sessions_user_idx on auth_sessions (user_id) where revoked_at is null;

-- Only a hash of each reset token is kept, so a copy of the database can't be used to take over accounts.
create table auth_reset_tokens (
  token_hash text primary key,
  workspace_id text not null,
  user_id uuid not null references auth_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
`,
    },
  ],
};

/** The account states a person sees, in order of how often they happen. */
export const ACCOUNT_STATES = ["active", "locked", "inactive"] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export const accountState = (u: Pick<User, "active" | "lockedUntil">, now = Date.now()): AccountState =>
  !u.active ? "inactive" : u.lockedUntil && new Date(u.lockedUntil).getTime() > now ? "locked" : "active";

/** At least 8 characters with a letter and a digit, as the source apps asked. */
export const zPassword = z
  .string("Enter a password.")
  .min(8, "Use at least 8 characters.")
  .max(72, "Use 72 characters or fewer.") // bcrypt reads only the first 72 bytes
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "Use at least one letter and one digit.");

const zLoginEmail = z.string("Enter your email.").trim().toLowerCase().email("Enter a valid email.").max(160);

export const zUserInput = z.object({
  email: zLoginEmail,
  name: zName(120),
  password: zPassword,
  /** Ask them to choose their own password after the first sign-in. Default true. */
  mustChangePassword: z.boolean().default(true),
});
export type UserInput = z.input<typeof zUserInput>;

export const zUserUpdate = z.object({ email: zLoginEmail.optional(), name: zName(120).optional() });

export interface AuthOptions {
  db: Pool | Db;
  /** Signs session tokens. At least 32 characters; keep it in an environment variable. */
  secret: string;
  /** How long a session lasts. Default 12 hours, as in t3test. */
  sessionHours?: number;
  /** Wrong passwords in a row before the account locks. Default 5. */
  maxAttempts?: number;
  /** How long a lock lasts. Default 15 minutes. */
  lockMinutes?: number;
  /** How long a reset link works. Default 60 minutes. */
  resetMinutes?: number;
  /** bcrypt cost. Default 10; lower it only in tests. */
  bcryptCost?: number;
  /**
   * Sends a reset link to someone who asked for one (by email, SMS…). Without it, only an
   * administrator can issue reset links.
   */
  deliverReset?(to: { email: string; name: string; workspaceId: string }, token: string, expiresAt: string): void | Promise<void>;
}

/** Where a sign-in came from, for the sessions list. */
export interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
}

export interface SignedIn {
  token: string;
  expiresAt: string;
  user: User;
  mustChangePassword: boolean;
}

export interface SessionInfo {
  sessionId: string;
  workspaceId: string;
  userId: string;
  expiresAt: string;
  user: User;
}

/** The same message for an unknown email and a wrong password, so the form can't be used to find accounts. */
const WRONG = "That email and password don't match.";
const unauthorized = (message = WRONG) => new ErpError(401, message);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const publicUser = ({ passwordHash: _, ...u }: UserRow): User => u;

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(options: AuthOptions) {
  const db = toDb(options.db);
  if (!options.secret || options.secret.length < 32) throw new Error("Auth needs a secret of at least 32 characters.");
  const key = new TextEncoder().encode(options.secret);
  const sessionMs = (options.sessionHours ?? 12) * 3600_000;
  const maxAttempts = options.maxAttempts ?? 5;
  const lockMs = (options.lockMinutes ?? 15) * 60_000;
  const resetMs = (options.resetMinutes ?? 60) * 60_000;
  const cost = options.bcryptCost ?? 10;
  // Compared against when the email is unknown, so both answers take the same time.
  const dummy = bcrypt.hashSync("not-a-real-password-1", cost);

  const hash = (password: string) => bcrypt.hash(password, cost);
  const byEmail = async (q: Queryable, workspaceId: string, email: string, lock = false) => {
    const { rows } = await q.query(
      `select ${users.cols("u")} from auth_users u where u.workspace_id = $1 and lower(u.email) = lower($2)${lock ? " for update" : ""}`,
      [workspaceId, email],
    );
    return rows[0] ? users.map(rows[0]) : null;
  };
  const getUser = async (q: Queryable, ctx: Pick<Ctx, "workspaceId">, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Account");
    const u = await users.one(q, { workspaceId: ctx.workspaceId, id }, { lock });
    if (!u) throw notFound("Account");
    return u;
  };
  const sys = (workspaceId: string, actor?: string | null): Ctx => ({ workspaceId, actor: actor ?? null });
  const revokeAll = (q: Queryable, userId: string, keep?: string) =>
    q.query("update auth_sessions set revoked_at = now() where user_id = $1 and revoked_at is null and ($2::uuid is null or id <> $2)", [userId, keep ?? null]);

  async function startSession(q: Queryable, u: UserRow, client: ClientInfo): Promise<SignedIn> {
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + sessionMs).toISOString();
    await sessions.insert(q, { id, workspaceId: u.workspaceId, userId: u.id, expiresAt, ip: client.ip?.slice(0, 64) ?? null, userAgent: client.userAgent?.slice(0, 300) ?? null });
    const token = await new SignJWT({ ws: u.workspaceId, uid: u.id })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(id)
      .setIssuedAt()
      .setExpirationTime(new Date(expiresAt))
      .sign(key);
    return { token, expiresAt, user: publicUser(u), mustChangePassword: u.mustChangePassword };
  }

  async function verify(token: string | null | undefined): Promise<SessionInfo | null> {
    if (!token) return null;
    let claims: { jti?: string; ws?: unknown; uid?: unknown };
    try {
      ({ payload: claims } = await jwtVerify(token, key, { algorithms: ["HS256"] }));
    } catch {
      return null;
    }
    if (!claims.jti || typeof claims.uid !== "string" || typeof claims.ws !== "string") return null;
    const { rows } = await db.query(
      `select s.id as "sessionId", s.expires_at as "expiresAt", s.last_seen_at as "lastSeenAt", ${users.cols("u")}
       from auth_sessions s join auth_users u on u.id = s.user_id
       where s.id = $1 and s.user_id = $2 and s.workspace_id = $3 and s.revoked_at is null and s.expires_at > now() and u.active`,
      [claims.jti, claims.uid, claims.ws],
    );
    const r = rows[0];
    if (!r) return null;
    // Note activity at most every five minutes, so reading a session stays a read.
    if (Date.now() - new Date(r.lastSeenAt).getTime() > 5 * 60_000) {
      await db.query("update auth_sessions set last_seen_at = now() where id = $1", [claims.jti]);
    }
    const user = publicUser(users.map(r));
    return { sessionId: r.sessionId, workspaceId: user.workspaceId, userId: user.id, expiresAt: new Date(r.expiresAt).toISOString(), user };
  }

  async function setPassword(q: Queryable, u: UserRow, password: string, mustChange: boolean) {
    const [row] = await users.update(q, { id: u.id }, {
      passwordHash: await hash(password),
      mustChangePassword: mustChange,
      failedLogins: 0,
      lockedUntil: null,
      passwordChangedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return row!;
  }

  async function newResetToken(q: Queryable, u: UserRow) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + resetMs).toISOString();
    // A new link replaces any earlier one.
    await q.query("update auth_reset_tokens set used_at = now() where user_id = $1 and used_at is null", [u.id]);
    await q.query("insert into auth_reset_tokens (token_hash, workspace_id, user_id, expires_at) values ($1, $2, $3, $4)", [sha256(token), u.workspaceId, u.id, expiresAt]);
    return { token, expiresAt };
  }

  const service = {
    /** Checks an email and password and starts a session. Wrong passwords count towards a lock. */
    async login(workspaceId: string, input: { email: string; password: string }, client: ClientInfo = {}): Promise<SignedIn> {
      const d = z.object({ email: zLoginEmail, password: z.string("Enter your password.").min(1, "Enter your password.").max(200) }).parse(input);
      const outcome = await db.tx(async (q): Promise<SignedIn | ErpError> => {
        const u = await byEmail(q, workspaceId, d.email, true);
        const fail = async (reason: string, ref = d.email, entityId: string | null = null) => {
          await audit(q, sys(workspaceId, d.email), { module: "auth", entity: "login", entityId, ref, action: "failed", details: { reason, ip: client.ip ?? null } });
        };
        if (!u) {
          await bcrypt.compare(d.password, dummy);
          await fail("unknown email");
          return unauthorized();
        }
        if (u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now()) {
          await fail("locked", u.email, u.id);
          const minutes = Math.ceil((new Date(u.lockedUntil).getTime() - Date.now()) / 60_000);
          return new ErpError(429, `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask an administrator to unlock the account.`);
        }
        if (!(await bcrypt.compare(d.password, u.passwordHash))) {
          const failed = u.failedLogins + 1;
          const locks = failed >= maxAttempts;
          await users.update(q, { id: u.id }, { failedLogins: locks ? 0 : failed, lockedUntil: locks ? new Date(Date.now() + lockMs).toISOString() : u.lockedUntil });
          await fail(locks ? "wrong password, account locked" : "wrong password", u.email, u.id);
          if (locks) return new ErpError(429, `Too many wrong passwords. The account is locked for ${Math.round(lockMs / 60_000)} minutes.`);
          // No "n tries left" hint: it would show which emails have accounts.
          return unauthorized();
        }
        if (!u.active) {
          await fail("account switched off", u.email, u.id);
          return unauthorized("This account is switched off. Ask an administrator.");
        }
        const [fresh] = await users.update(q, { id: u.id }, { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date().toISOString() });
        const signedIn = await startSession(q, fresh!, client);
        await audit(q, sys(workspaceId, u.email), { module: "auth", entity: "login", entityId: u.id, ref: u.email, action: "signed_in", details: { ip: client.ip ?? null } });
        return signedIn;
      });
      if (outcome instanceof ErpError) throw outcome;
      return outcome;
    },

    /** The session a token belongs to, or null if it is expired, signed out, forged or the account is off. */
    verify,

    /** Ends the session the token belongs to. Signing out twice is fine. */
    async logout(token: string | null | undefined) {
      const s = await verify(token);
      if (!s) return { signedOut: false };
      await db.tx(async (q) => {
        await q.query("update auth_sessions set revoked_at = now() where id = $1 and revoked_at is null", [s.sessionId]);
        await audit(q, sys(s.workspaceId, s.user.email), { module: "auth", entity: "login", entityId: s.userId, ref: s.user.email, action: "signed_out" });
      });
      return { signedOut: true };
    },

    /** Changes the signed-in person's own password, and signs out their other sessions. */
    async changePassword(token: string | null | undefined, input: { current: string; next: string }) {
      const s = await verify(token);
      if (!s) throw unauthorized("Sign in again to continue.");
      const d = z.object({ current: z.string().min(1, "Enter your current password."), next: zPassword }).parse(input);
      if (d.current === d.next) throw invalid("Choose a password different from the current one.", "next");
      return db.tx(async (q) => {
        const u = await getUser(q, s, s.userId, true);
        if (!(await bcrypt.compare(d.current, u.passwordHash))) throw invalid("Your current password isn't right.", "current");
        const row = await setPassword(q, u, d.next, false);
        await revokeAll(q, u.id, s.sessionId);
        await audit(q, sys(s.workspaceId, u.email), { module: "auth", entity: "user", entityId: u.id, ref: u.email, action: "password_changed" });
        return publicUser(row);
      });
    },

    /**
     * Someone forgot their password. Sends a link through `deliverReset` if the account exists and is
     * on; says nothing either way, so the form can't be used to find accounts.
     */
    async requestReset(workspaceId: string, email: string) {
      const address = zLoginEmail.parse(email);
      const sent = await db.tx(async (q) => {
        const u = await byEmail(q, workspaceId, address, true);
        if (!u || !u.active || !options.deliverReset) return null;
        const link = await newResetToken(q, u);
        await audit(q, sys(workspaceId, u.email), { module: "auth", entity: "user", entityId: u.id, ref: u.email, action: "reset_requested" });
        return { u, ...link };
      });
      if (sent) await options.deliverReset!({ email: sent.u.email, name: sent.u.name, workspaceId }, sent.token, sent.expiresAt);
      return { message: "If that email has an account, a link to reset the password is on its way." };
    },

    /** Sets a new password with a reset link's token. Each token works once; every session is signed out. */
    async resetPassword(workspaceId: string, input: { token: string; password: string }) {
      const d = z.object({ token: z.string().min(20, "That reset link isn't valid.").max(200), password: zPassword }).parse(input);
      return db.tx(async (q) => {
        const { rows } = await q.query(
          "select user_id, expires_at, used_at from auth_reset_tokens where token_hash = $1 and workspace_id = $2 for update",
          [sha256(d.token), workspaceId],
        );
        const t = rows[0];
        if (!t || t.used_at) throw invalid("That reset link isn't valid or was already used. Ask for a new one.", "token");
        if (new Date(t.expires_at).getTime() <= Date.now()) throw invalid("That reset link has expired. Ask for a new one.", "token");
        const u = await getUser(q, { workspaceId }, t.user_id, true);
        if (!u.active) throw conflict("This account is switched off. Ask an administrator.");
        await q.query("update auth_reset_tokens set used_at = now() where token_hash = $1", [sha256(d.token)]);
        const row = await setPassword(q, u, d.password, false);
        await revokeAll(q, u.id);
        await audit(q, sys(workspaceId, u.email), { module: "auth", entity: "user", entityId: u.id, ref: u.email, action: "password_reset" });
        return publicUser(row);
      });
    },

    /* Administration. */

    async listUsers(ctx: Ctx, query: z.input<typeof zListQuery> & { state?: AccountState } = {}) {
      const { search, limit, offset } = zListQuery.parse(query);
      const { rows } = await db.query(
        `select ${users.cols("u")} from auth_users u where u.workspace_id = $1
           and ($2::text is null or u.email ilike '%' || $2 || '%' or u.name ilike '%' || $2 || '%')
         order by u.name limit $3 offset $4`,
        [ctx.workspaceId, search || null, limit, offset],
      );
      const list = rows.map((r) => {
        const u = publicUser(users.map(r));
        return { ...u, state: accountState(u) };
      });
      return query.state ? list.filter((u) => u.state === query.state) : list;
    },

    async getUser(ctx: Ctx, id: string) {
      const u = publicUser(await getUser(db, ctx, id));
      const active = await sessions.find(db, { userId: id, revokedAt: null }, { orderBy: "created_at desc", limit: 20 });
      return { ...u, state: accountState(u), sessions: active.filter((s) => new Date(s.expiresAt).getTime() > Date.now()) };
    },

    async createUser(ctx: Ctx, input: UserInput) {
      const d = zUserInput.parse(input);
      return db.tx(async (q) => {
        if (await byEmail(q, ctx.workspaceId, d.email)) throw conflict(`${d.email} already has an account.`);
        const u = await users.insert(q, { workspaceId: ctx.workspaceId, email: d.email, name: d.name, passwordHash: await hash(d.password), mustChangePassword: d.mustChangePassword, passwordChangedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "auth", entity: "user", entityId: u.id, ref: u.email, action: "create", details: { name: u.name } });
        return { ...publicUser(u), state: accountState(u) };
      });
    },

    async updateUser(ctx: Ctx, id: string, input: z.input<typeof zUserUpdate>) {
      const d = zUserUpdate.parse(input);
      return db.tx(async (q) => {
        const u = await getUser(q, ctx, id, true);
        if (d.email && d.email !== u.email.toLowerCase()) {
          const other = await byEmail(q, ctx.workspaceId, d.email);
          if (other && other.id !== id) throw conflict(`${d.email} already has an account.`);
        }
        const [row] = await users.update(q, { id }, { ...d, updatedAt: new Date().toISOString() });
        await audit(q, ctx, { module: "auth", entity: "user", entityId: id, ref: row!.email, action: "update", details: { from: { email: u.email, name: u.name }, to: { email: row!.email, name: row!.name } } });
        return { ...publicUser(row!), state: accountState(row!) };
      });
    },

    /** Switches an account off (signing it out everywhere) or back on. You can't switch yourself off. */
    async setActive(ctx: Ctx, id: string, active: boolean) {
      return db.tx(async (q) => {
        const u = await getUser(q, ctx, id, true);
        if (!active && ctx.actor && u.email.toLowerCase() === ctx.actor.toLowerCase()) throw conflict("You can't switch off your own account.");
        const [row] = await users.update(q, { id }, { active, failedLogins: 0, lockedUntil: null, updatedAt: new Date().toISOString() });
        if (!active) await revokeAll(q, id);
        await audit(q, ctx, { module: "auth", entity: "user", entityId: id, ref: u.email, action: active ? "activate" : "deactivate" });
        return { ...publicUser(row!), state: accountState(row!) };
      });
    },

    async unlock(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const u = await getUser(q, ctx, id, true);
        const [row] = await users.update(q, { id }, { failedLogins: 0, lockedUntil: null });
        await audit(q, ctx, { module: "auth", entity: "user", entityId: id, ref: u.email, action: "unlock" });
        return { ...publicUser(row!), state: accountState(row!) };
      });
    },

    /** A one-time reset link token for an administrator to pass on. It replaces earlier links. */
    async issueReset(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const u = await getUser(q, ctx, id, true);
        if (!u.active) throw conflict("Switch the account on before resetting its password.");
        const link = await newResetToken(q, u);
        await audit(q, ctx, { module: "auth", entity: "user", entityId: id, ref: u.email, action: "reset_issued" });
        return { email: u.email, ...link };
      });
    },

    /** Signs someone out everywhere (a lost phone, someone leaving). */
    async signOutEverywhere(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const u = await getUser(q, ctx, id, true);
        const { rows } = await q.query("update auth_sessions set revoked_at = now() where user_id = $1 and revoked_at is null and expires_at > now() returning 1", [id]);
        await audit(q, ctx, { module: "auth", entity: "user", entityId: id, ref: u.email, action: "signed_out_everywhere", details: { sessions: rows.length } });
        return { sessionsEnded: rows.length };
      });
    },

    /** Recent sign-ins, sign-outs and failed attempts. */
    async loginHistory(ctx: Ctx, query: { limit?: number; before?: number } = {}) {
      const events = await listAudit(db, ctx, { module: "auth", entity: "login", limit: query.limit ?? 50, before: query.before });
      return events.map((e) => ({ id: e.id, at: e.at, email: e.ref, action: e.action, reason: (e.details?.reason as string | undefined) ?? null, ip: (e.details?.ip as string | undefined) ?? null }));
    },

    withTx: (q: Queryable) => createAuth({ ...options, db: inTransaction(q) }),
  };
  return service;
}

/** The session token from an `Authorization: Bearer …` header or the named cookie. */
export function tokenFrom(request: Request, cookieName = "erp_session"): string | null {
  const header = request.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) return header.slice(7).trim() || null;
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookieName) return decodeURIComponent(value.join("=")) || null;
  }
  return null;
}

/** A Set-Cookie value for the session: http-only, same-site, secure unless `secure` is false (local http). */
export function sessionCookie(token: string, expiresAt: string, { name = "erp_session", secure = true } = {}) {
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure ? "; Secure" : ""}`;
}

export const clearCookie = ({ name = "erp_session", secure = true } = {}) =>
  `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

export interface AuthRouteOptions {
  /** Also set and clear the session as an http-only cookie of this name. Leave out to use only the token in the response. */
  cookie?: { name?: string; secure?: boolean };
}

/**
 * Sign-in routes need no permission: mount them with a getContext that lets people who aren't
 * signed in through (with no permissions), and the workspace taken from the host name or app.
 * The token is read from the body, an Authorization header, or the cookie.
 */
export function authRoutes(service: Auth, options: AuthRouteOptions = {}): RouteGroup {
  const cookieName = options.cookie?.name ?? "erp_session";
  const token = (request: Request, body: unknown) => {
    const fromBody = (body as { token?: unknown } | undefined)?.token;
    return typeof fromBody === "string" && fromBody ? fromBody : tokenFrom(request, cookieName);
  };
  const client = (request: Request): ClientInfo => ({
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-real-ip"),
    userAgent: request.headers.get("user-agent"),
  });
  const withCookie = (data: unknown, cookie: string | null) =>
    Response.json(data, { headers: { "cache-control": "private, no-store", ...(cookie ? { "set-cookie": cookie } : {}) } });
  const session = async (request: Request, body?: unknown) => {
    const s = await service.verify(token(request, body));
    if (!s) throw unauthorized("You aren't signed in, or the session has ended. Sign in again.");
    return s;
  };

  return {
    prefix: "auth",
    routes: [
      route.post("login", null, async (ctx, { body, request }) => {
        const signedIn = await service.login(ctx.workspaceId, body as { email: string; password: string }, client(request));
        return options.cookie ? withCookie(signedIn, sessionCookie(signedIn.token, signedIn.expiresAt, { ...options.cookie, name: cookieName })) : signedIn;
      }),
      route.post("logout", null, async (_ctx, { body, request }) => {
        const result = await service.logout(token(request, body));
        return options.cookie ? withCookie(result, clearCookie({ ...options.cookie, name: cookieName })) : result;
      }),
      // GET reads the header or cookie; POST also takes { token } (for apps that keep it themselves).
      route.get("session", null, (_ctx, { request }) => session(request)),
      route.post("session", null, (_ctx, { body, request }) => session(request, body)),
      route.post("password", null, (_ctx, { body, request }) => service.changePassword(token(request, body), body as { current: string; next: string })),
      route.post("forgot", null, (ctx, { body }) => service.requestReset(ctx.workspaceId, z.object({ email: z.string() }).parse(body).email)),
      route.post("reset", null, (ctx, { body }) => service.resetPassword(ctx.workspaceId, body as { token: string; password: string })),

      route.get("users", "auth.view", (ctx, { query }) =>
        service.listUsers(ctx, { ...zListQuery.parse(query), state: z.enum(ACCOUNT_STATES).optional().parse(query.state || undefined) }),
      ),
      route.post("users", "auth.manage", (ctx, { body }) => service.createUser(ctx, body as UserInput)),
      route.get("logins", "auth.view", (ctx, { query }) =>
        service.loginHistory(ctx, z.object({ limit: z.coerce.number().int().min(1).max(500).optional(), before: z.coerce.number().int().positive().optional() }).parse(query)),
      ),
      route.get("users/:id", "auth.view", (ctx, { params }) => service.getUser(ctx, params.id!)),
      route.patch("users/:id", "auth.manage", (ctx, { params, body }) => service.updateUser(ctx, params.id!, body as z.input<typeof zUserUpdate>)),
      route.post("users/:id/active", "auth.manage", (ctx, { params, body }) => service.setActive(ctx, params.id!, z.object({ active: z.boolean() }).parse(body).active)),
      route.post("users/:id/unlock", "auth.manage", (ctx, { params }) => service.unlock(ctx, params.id!)),
      route.post("users/:id/reset-link", "auth.manage", (ctx, { params }) => service.issueReset(ctx, params.id!)),
      route.post("users/:id/sign-out", "auth.manage", (ctx, { params }) => service.signOutEverywhere(ctx, params.id!)),
    ],
  };
}
