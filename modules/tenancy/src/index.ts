import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  assertTransition,
  audit,
  conflict,
  defineTable,
  forbidden,
  inTransaction,
  invalid,
  notFound,
  route,
  toDb,
  zName,
  zOptText,
  type Ctx,
  type Db,
  type ModuleManifest,
  type Pool,
  type Queryable,
  type RouteGroup,
  type StatusMachine,
} from "@erp/core";

/**
 * Organizations on one installation (multi-tenancy). Each organization is a tenant: its id is the
 * workspace id every other module keeps its rows under, so one database serves many companies
 * without mixing their data. This module keeps who belongs to which organization, with a simple
 * role (owner, admin, member), invitations by link, ownership transfer, and suspending or closing.
 *
 * What a member may do inside the organization's data stays with the access module's roles.
 */

export const ORG_ROLES = ["owner", "admin", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];
const RANK: Record<OrgRole, number> = { owner: 3, admin: 2, member: 1 };

export const ORG_STATUSES = ["active", "suspended", "closed"] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];
export const ORG_FLOW: StatusMachine<OrgStatus> = {
  active: ["suspended", "closed"],
  suspended: ["active", "closed"],
  closed: ["active"],
};

export const INVITE_STATES = ["pending", "accepted", "expired", "revoked"] as const;
export type InviteState = (typeof INVITE_STATES)[number];

/** Web addresses nobody may take, because the app uses them itself. */
export const RESERVED_SLUGS = ["www", "app", "api", "admin", "auth", "login", "signup", "billing", "help", "support", "status", "mail", "static", "assets", "docs", "blog"];

export interface Organization {
  id: string;
  /** Which installation or product the organization belongs to. Usually one; the demo gives each visitor their own. */
  realm: string;
  /** Its web address: acme → acme.yourapp.com. */
  slug: string;
  name: string;
  status: OrgStatus;
  statusReason: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  orgId: string;
  /** The person's sign-in name, usually their email. */
  member: string;
  role: OrgRole;
  joinedAt: string;
  invitedBy: string | null;
}

export interface Invite {
  id: string;
  orgId: string;
  email: string;
  role: OrgRole;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

const orgs = defineTable<Organization>("tn_orgs", {
  id: "text", realm: "text", slug: "text", name: "text", status: "text", statusReason: "text", createdBy: "text", createdAt: "time", updatedAt: "time",
});
const members = defineTable<Member>("tn_members", { orgId: "text", member: "text", role: "text", joinedAt: "time", invitedBy: "text" });
const invites = defineTable<Invite & { tokenHash: string }>("tn_invites", {
  id: "text", orgId: "text", email: "text", role: "text", tokenHash: "text", invitedBy: "text", createdAt: "time", expiresAt: "time", acceptedAt: "time", revokedAt: "time",
});

export const manifest: ModuleManifest = {
  name: "tenancy",
  dependsOn: ["core"],
  permissions: { "tenancy.admin": "Run the installation: see every organization, suspend and reopen them" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table tn_orgs (
  id uuid primary key default gen_random_uuid(),
  realm text not null,
  slug text not null,
  name text not null,
  status text not null default 'active',
  status_reason text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (realm, slug)
);

create table tn_members (
  org_id uuid not null references tn_orgs(id),
  member text not null,
  role text not null,
  joined_at timestamptz not null default now(),
  invited_by text,
  primary key (org_id, member)
);
create index tn_members_member_idx on tn_members (member);

-- Only a hash of each invitation link is kept.
create table tn_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references tn_orgs(id),
  email text not null,
  role text not null,
  token_hash text not null unique,
  invited_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz
);
create index tn_invites_org_idx on tn_invites (org_id);
`,
    },
  ],
};

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A web address made from a name: "Kaveri Foods Pvt. Ltd." → "kaveri-foods-pvt-ltd". */
export const slugify = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

/** The organization part of a host name: ("acme.yourapp.com", "yourapp.com") → "acme". */
export function slugFromHost(host: string, baseDomain: string) {
  const h = host.toLowerCase().split(":")[0]!.replace(/\.$/, "");
  const base = baseDomain.toLowerCase().replace(/^\./, "");
  if (!h.endsWith(`.${base}`)) return null;
  const sub = h.slice(0, -(base.length + 1));
  return /^[a-z0-9-]+$/.test(sub) ? sub : null;
}

export const inviteState = (i: Pick<Invite, "acceptedAt" | "revokedAt" | "expiresAt">, now = Date.now()): InviteState =>
  i.acceptedAt ? "accepted" : i.revokedAt ? "revoked" : new Date(i.expiresAt).getTime() <= now ? "expired" : "pending";

const zSlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, "Use 3–40 lowercase letters, digits and dashes, not starting or ending with a dash.");
const zPerson = z.string("Enter their email.").trim().toLowerCase().regex(/^[^\s@]{1,64}@[^\s@]{1,120}$/, "Enter an email address.");
export const zOrg = z.object({ name: zName(120), slug: zSlug.optional() });

export interface TenancyOptions {
  db: Pool | Db;
  /** Which realm a request belongs to. Default: one realm, "main". */
  realmOf?: (ctx: Ctx) => string;
  /** How long an invitation link works. Default 7 days. */
  inviteDays?: number;
  /** Organizations one person may create. Default 10. */
  maxOwned?: number;
  /** Sends an invitation (by email…). Without it, the link is only returned to whoever invited. */
  deliverInvite?(to: { email: string; org: Organization; role: OrgRole; invitedBy: string }, token: string, expiresAt: string): void | Promise<void>;
}

export type Tenancy = ReturnType<typeof createTenancy>;

export function createTenancy(options: TenancyOptions) {
  const db = toDb(options.db);
  const realmOf = options.realmOf ?? (() => "main");
  const inviteMs = (options.inviteDays ?? 7) * 86_400_000;
  const maxOwned = options.maxOwned ?? 10;

  const me = (ctx: Ctx) => {
    if (!ctx.actor) throw forbidden("Sign in first.");
    return ctx.actor.trim().toLowerCase();
  };
  /** The organization's own audit log: its id is its workspace. */
  const log = (q: Queryable, ctx: Ctx, org: Organization, entity: string, action: string, details?: Record<string, unknown>) =>
    audit(q, { ...ctx, workspaceId: org.id }, { module: "tenancy", entity, entityId: org.id, ref: org.slug, action, details });

  const findOrg = async (q: Queryable, ctx: Ctx, id: string, lock = false) => {
    if (!z.uuid().safeParse(id).success) throw notFound("Organization");
    const o = await orgs.one(q, { realm: realmOf(ctx), id }, { lock });
    if (!o) throw notFound("Organization");
    return o;
  };

  /** The organization and your role in it. Someone who isn't a member is told it doesn't exist. */
  async function asMember(q: Queryable, ctx: Ctx, id: string, least: OrgRole = "member", lock = false) {
    const org = await findOrg(q, ctx, id, lock);
    const m = await members.one(q, { orgId: id, member: me(ctx) });
    if (!m) throw notFound("Organization");
    if (RANK[m.role] < RANK[least]) throw forbidden(`Only ${least === "owner" ? "an owner" : "an owner or admin"} can do that.`);
    return { org, role: m.role };
  }
  const assertActive = (org: Organization) => {
    if (org.status !== "active") throw conflict(`${org.name} is ${org.status}. ${org.status === "suspended" ? "Ask the people who run the app to reopen it." : "Reopen it first."}`);
  };
  const owners = async (q: Queryable, orgId: string) =>
    Number((await q.query("select count(*)::int as n from tn_members where org_id = $1 and role = 'owner'", [orgId])).rows[0].n);

  async function freeSlug(q: Queryable, realm: string, slug: string) {
    if (RESERVED_SLUGS.includes(slug)) return false;
    const { rows } = await q.query("select 1 from tn_orgs where realm = $1 and slug = $2", [realm, slug]);
    return !rows.length;
  }

  const service = {
    /** Starts an organization; you become its owner. Its id is the workspace id for every other module. */
    async create(ctx: Ctx, input: z.input<typeof zOrg>) {
      const d = zOrg.parse(input);
      const who = me(ctx);
      const realm = realmOf(ctx);
      return db.tx(async (q) => {
        const { rows } = await q.query("select count(*)::int as n from tn_orgs where realm = $1 and created_by = $2 and status <> 'closed'", [realm, who]);
        if (rows[0].n >= maxOwned) throw conflict(`You already started ${maxOwned} organizations. Close one you no longer use first.`);
        let slug = d.slug;
        if (slug) {
          if (!(await freeSlug(q, realm, slug))) throw conflict(`The address "${slug}" is taken. Try another.`);
        } else {
          const base = slugify(d.name).padEnd(3, "0");
          slug = base;
          for (let i = 2; !(await freeSlug(q, realm, slug)); i++) slug = `${base.slice(0, 36)}-${i}`;
        }
        const org = await orgs.insert(q, { realm, slug, name: d.name, status: "active", createdBy: who });
        await members.insert(q, { orgId: org.id, member: who, role: "owner" });
        await log(q, ctx, org, "organization", "create", { name: org.name });
        return { ...org, role: "owner" as OrgRole };
      });
    },

    /** The organizations you belong to, with your role: for an organization switcher. */
    async mine(ctx: Ctx) {
      const { rows } = await db.query(
        `select ${orgs.cols("o")}, m.role, (select count(*)::int from tn_members x where x.org_id = o.id) as "memberCount"
         from tn_orgs o join tn_members m on m.org_id = o.id
         where o.realm = $1 and m.member = $2 and o.status <> 'closed' order by o.name`,
        [realmOf(ctx), me(ctx)],
      );
      return rows.map((r) => ({ ...orgs.map(r), role: r.role as OrgRole, memberCount: Number(r.memberCount) }));
    },

    /** One organization with its members; owners and admins also see open invitations. */
    async get(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const { org, role } = await asMember(q, ctx, id);
        const list = await members.find(q, { orgId: id }, { orderBy: "joined_at" });
        list.sort((a, b) => RANK[b.role] - RANK[a.role]);
        const open = RANK[role] >= RANK.admin
          ? (await invites.find(q, { orgId: id }, { orderBy: "created_at desc", limit: 50 })).map(({ tokenHash: _, ...i }) => ({ ...i, state: inviteState(i) })).filter((i) => i.state === "pending")
          : [];
        return { ...org, role, members: list, invites: open };
      });
    },

    async rename(ctx: Ctx, id: string, input: { name: string }) {
      const d = z.object({ name: zName(120) }).parse(input);
      return db.tx(async (q) => {
        const { org } = await asMember(q, ctx, id, "admin", true);
        assertActive(org);
        const [row] = await orgs.update(q, { id }, { name: d.name, updatedAt: new Date().toISOString() });
        await log(q, ctx, org, "organization", "rename", { from: org.name, to: d.name });
        return row!;
      });
    },

    /** Invites someone by email. Only an owner can invite another owner. Returns the link's token once. */
    async invite(ctx: Ctx, id: string, input: { email: string; role?: OrgRole }) {
      const d = z.object({ email: zPerson, role: z.enum(ORG_ROLES).default("member") }).parse(input);
      const sent = await db.tx(async (q) => {
        const { org, role } = await asMember(q, ctx, id, "admin", true);
        assertActive(org);
        if (d.role === "owner" && role !== "owner") throw forbidden("Only an owner can invite another owner.");
        if (await members.one(q, { orgId: id, member: d.email })) throw conflict(`${d.email} is already a member.`);
        // A new invitation replaces an open one to the same address.
        await q.query("update tn_invites set revoked_at = now() where org_id = $1 and lower(email) = $2 and accepted_at is null and revoked_at is null", [id, d.email]);
        const token = randomBytes(24).toString("base64url");
        const i = await invites.insert(q, { orgId: id, email: d.email, role: d.role, tokenHash: sha256(token), invitedBy: me(ctx), expiresAt: new Date(Date.now() + inviteMs).toISOString() });
        await log(q, ctx, org, "invite", "create", { email: d.email, role: d.role });
        const { tokenHash: _, ...invite } = i;
        return { org, invite: { ...invite, state: inviteState(i) }, token };
      });
      if (options.deliverInvite) await options.deliverInvite({ email: d.email, org: sent.org, role: d.role, invitedBy: me(ctx) }, sent.token, sent.invite.expiresAt);
      return { invite: sent.invite, token: sent.token };
    },

    async revokeInvite(ctx: Ctx, id: string, inviteId: string) {
      if (!z.uuid().safeParse(inviteId).success) throw notFound("Invitation");
      return db.tx(async (q) => {
        const { org } = await asMember(q, ctx, id, "admin");
        const i = await invites.one(q, { orgId: id, id: inviteId }, { lock: true });
        if (!i) throw notFound("Invitation");
        if (inviteState(i) !== "pending") throw conflict(`This invitation is already ${inviteState(i)}.`);
        const [row] = await invites.update(q, { id: inviteId }, { revokedAt: new Date().toISOString() });
        await log(q, ctx, org, "invite", "revoke", { email: i.email });
        const { tokenHash: _, ...invite } = row!;
        return { ...invite, state: inviteState(row!) };
      });
    },

    /** What an invitation link is for, to show before accepting. Says nothing about who else is a member. */
    async previewInvite(ctx: Ctx, token: string) {
      const t = z.string().min(20, "That invitation link isn't valid.").max(200).parse(token);
      const i = await invites.one(db, { tokenHash: sha256(t) });
      const org = i ? await orgs.one(db, { id: i.orgId, realm: realmOf(ctx) }) : null;
      if (!i || !org) throw notFound("Invitation");
      return { organization: org.name, role: i.role, email: i.email, expiresAt: i.expiresAt, state: inviteState(i) };
    },

    /** Joins the organization. You must be signed in with the address the invitation was sent to. */
    async accept(ctx: Ctx, token: string) {
      const t = z.string().min(20, "That invitation link isn't valid.").max(200).parse(token);
      const who = me(ctx);
      return db.tx(async (q) => {
        const i = await invites.one(q, { tokenHash: sha256(t) }, { lock: true });
        const org = i ? await orgs.one(q, { id: i.orgId, realm: realmOf(ctx) }) : null;
        if (!i || !org) throw notFound("Invitation");
        const state = inviteState(i);
        if (state !== "pending") throw conflict(state === "expired" ? "This invitation has expired. Ask for a new one." : `This invitation was ${state}.`);
        if (i.email.toLowerCase() !== who) throw forbidden("This invitation was sent to a different email address. Sign in with that address to accept it.");
        assertActive(org);
        await invites.update(q, { id: i.id }, { acceptedAt: new Date().toISOString() });
        const existing = await members.one(q, { orgId: org.id, member: who });
        const m = existing ?? (await members.insert(q, { orgId: org.id, member: who, role: i.role, invitedBy: i.invitedBy }));
        await log(q, ctx, org, "member", "join", { member: who, role: m.role });
        return { organization: org, member: m };
      });
    },

    /** Changes someone's role. Only owners make or unmake owners; there is always at least one owner. */
    async setRole(ctx: Ctx, id: string, input: { member: string; role: OrgRole }) {
      const d = z.object({ member: zPerson, role: z.enum(ORG_ROLES) }).parse(input);
      return db.tx(async (q) => {
        const { org, role } = await asMember(q, ctx, id, "admin", true);
        assertActive(org);
        const m = await members.one(q, { orgId: id, member: d.member });
        if (!m) throw notFound("Member");
        if ((m.role === "owner" || d.role === "owner") && role !== "owner") throw forbidden("Only an owner can make or change an owner.");
        if (m.role === "owner" && d.role !== "owner" && (await owners(q, id)) === 1) throw conflict("An organization needs at least one owner. Make someone else owner first.");
        const [row] = await members.update(q, { orgId: id, member: d.member }, { role: d.role });
        await log(q, ctx, org, "member", "role", { member: d.member, from: m.role, to: d.role });
        return row!;
      });
    },

    /** Removes a member. Admins can't remove owners; the last owner can't be removed. */
    async remove(ctx: Ctx, id: string, input: { member: string }) {
      const d = z.object({ member: zPerson }).parse(input);
      return db.tx(async (q) => {
        const self = d.member === me(ctx);
        const { org, role } = await asMember(q, ctx, id, self ? "member" : "admin", true);
        const m = await members.one(q, { orgId: id, member: d.member });
        if (!m) throw notFound("Member");
        if (m.role === "owner" && role !== "owner") throw forbidden("Only an owner can remove an owner.");
        if (m.role === "owner" && (await owners(q, id)) === 1) {
          throw conflict(self ? "You are the only owner. Make someone else owner first, or close the organization." : "An organization needs at least one owner.");
        }
        await members.remove(q, { orgId: id, member: d.member });
        await log(q, ctx, org, "member", self ? "leave" : "remove", { member: d.member, role: m.role });
        return { removed: d.member };
      });
    },

    leave: (ctx: Ctx, id: string) => service.remove(ctx, id, { member: me(ctx) }),

    /** Hands ownership to another member; you stay on as an admin. */
    async transfer(ctx: Ctx, id: string, input: { to: string }) {
      const d = z.object({ to: zPerson }).parse(input);
      return db.tx(async (q) => {
        const { org } = await asMember(q, ctx, id, "owner", true);
        assertActive(org);
        if (d.to === me(ctx)) throw invalid("Choose someone other than yourself.", "to");
        const m = await members.one(q, { orgId: id, member: d.to });
        if (!m) throw notFound("Member");
        await members.update(q, { orgId: id, member: d.to }, { role: "owner" });
        await members.update(q, { orgId: id, member: me(ctx) }, { role: "admin" });
        await log(q, ctx, org, "organization", "transfer", { from: me(ctx), to: d.to });
        return service.get(ctx, id);
      });
    },

    /** Closes the organization. Type its web address to confirm. The people who run the app can reopen it. */
    async close(ctx: Ctx, id: string, input: { confirm: string; reason?: string | null }) {
      const d = z.object({ confirm: z.string().trim().toLowerCase(), reason: zOptText(300) }).parse(input);
      return db.tx(async (q) => {
        const { org } = await asMember(q, ctx, id, "owner", true);
        if (d.confirm !== org.slug) throw invalid(`Type ${org.slug} to confirm.`, "confirm");
        assertTransition(ORG_FLOW, org.status, "closed", "organization");
        const [row] = await orgs.update(q, { id }, { status: "closed", statusReason: d.reason, updatedAt: new Date().toISOString() });
        await q.query("update tn_invites set revoked_at = now() where org_id = $1 and accepted_at is null and revoked_at is null", [id]);
        await log(q, ctx, org, "organization", "close", { reason: d.reason });
        return row!;
      });
    },

    /**
     * Finds the organization a request is for, by web address or host name ("acme.yourapp.com"),
     * before anyone signs in. Only open organizations are found.
     */
    async resolve(ctx: Ctx, input: { slug?: string; host?: string; baseDomain?: string }) {
      const slug = input.slug?.trim().toLowerCase() || (input.host && input.baseDomain ? slugFromHost(input.host, input.baseDomain) : null);
      if (!slug) throw invalid("Give a web address or host name.", "slug");
      const o = await orgs.one(db, { realm: realmOf(ctx), slug });
      if (!o || o.status !== "active") throw notFound("Organization");
      return { id: o.id, slug: o.slug, name: o.name };
    },

    /** The role someone has in an open organization, or null: check it before letting them into its workspace. */
    async membership(ctx: Ctx, orgId: string, member: string): Promise<OrgRole | null> {
      if (!z.uuid().safeParse(orgId).success) return null;
      const { rows } = await db.query(
        "select m.role from tn_members m join tn_orgs o on o.id = m.org_id where o.realm = $1 and o.id = $2 and o.status = 'active' and m.member = $3",
        [realmOf(ctx), orgId, member.trim().toLowerCase()],
      );
      return (rows[0]?.role as OrgRole | undefined) ?? null;
    },

    /* For the people who run the installation (permission tenancy.admin). */

    async all(ctx: Ctx, query: { status?: OrgStatus; search?: string } = {}) {
      const { rows } = await db.query(
        `select ${orgs.cols("o")}, (select count(*)::int from tn_members m where m.org_id = o.id) as "memberCount",
           (select string_agg(m.member, ', ' order by m.member) from tn_members m where m.org_id = o.id and m.role = 'owner') as owners
         from tn_orgs o where o.realm = $1 and ($2::text is null or o.status = $2)
           and ($3::text is null or o.name ilike '%' || $3 || '%' or o.slug ilike '%' || $3 || '%')
         order by o.created_at desc limit 500`,
        [realmOf(ctx), query.status ?? null, query.search || null],
      );
      return rows.map((r) => ({ ...orgs.map(r), memberCount: Number(r.memberCount), owners: (r.owners as string | null) ?? "" }));
    },

    /** Stops everyone using an organization (unpaid, abuse), keeping its data. */
    async suspend(ctx: Ctx, id: string, input: { reason: string }) {
      const d = z.object({ reason: z.string().trim().min(1, "Say why.").max(300) }).parse(input);
      return db.tx(async (q) => {
        const org = await findOrg(q, ctx, id, true);
        assertTransition(ORG_FLOW, org.status, "suspended", "organization");
        const [row] = await orgs.update(q, { id }, { status: "suspended", statusReason: d.reason, updatedAt: new Date().toISOString() });
        await log(q, ctx, org, "organization", "suspend", { reason: d.reason });
        return row!;
      });
    },

    async reopen(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const org = await findOrg(q, ctx, id, true);
        assertTransition(ORG_FLOW, org.status, "active", "organization");
        const [row] = await orgs.update(q, { id }, { status: "active", statusReason: null, updatedAt: new Date().toISOString() });
        await log(q, ctx, org, "organization", "reopen");
        return row!;
      });
    },

    withTx: (q: Queryable) => createTenancy({ ...options, db: inTransaction(q) }),
  };
  return service;
}

export function tenancyRoutes(service: Tenancy): RouteGroup {
  const token = (body: unknown) => z.object({ token: z.string("Paste the invitation link's code.") }).parse(body).token;
  return {
    prefix: "tenancy",
    routes: [
      // Member actions are checked against the person's role in that organization.
      route.get("orgs", null, (ctx) => service.mine(ctx)),
      route.post("orgs", null, (ctx, { body }) => service.create(ctx, body as z.input<typeof zOrg>)),
      route.get("orgs/:id", null, (ctx, { params }) => service.get(ctx, params.id!)),
      route.patch("orgs/:id", null, (ctx, { params, body }) => service.rename(ctx, params.id!, body as { name: string })),
      route.post("orgs/:id/invites", null, (ctx, { params, body }) => service.invite(ctx, params.id!, body as { email: string })),
      route.post("orgs/:id/invites/:inviteId/revoke", null, (ctx, { params }) => service.revokeInvite(ctx, params.id!, params.inviteId!)),
      route.post("orgs/:id/members/role", null, (ctx, { params, body }) => service.setRole(ctx, params.id!, body as { member: string; role: OrgRole })),
      route.post("orgs/:id/members/remove", null, (ctx, { params, body }) => service.remove(ctx, params.id!, body as { member: string })),
      route.post("orgs/:id/leave", null, (ctx, { params }) => service.leave(ctx, params.id!)),
      route.post("orgs/:id/transfer", null, (ctx, { params, body }) => service.transfer(ctx, params.id!, body as { to: string })),
      route.post("orgs/:id/close", null, (ctx, { params, body }) => service.close(ctx, params.id!, body as { confirm: string })),
      route.post("invites/preview", null, (ctx, { body }) => service.previewInvite(ctx, token(body))),
      route.post("invites/accept", null, (ctx, { body }) => service.accept(ctx, token(body))),
      route.get("resolve", null, (ctx, { query }) => service.resolve(ctx, { slug: query.slug, host: query.host, baseDomain: query.base })),
      route.get("admin/orgs", "tenancy.admin", (ctx, { query }) => service.all(ctx, { status: query.status ? z.enum(ORG_STATUSES).parse(query.status) : undefined, search: query.search })),
      route.post("admin/orgs/:id/suspend", "tenancy.admin", (ctx, { params, body }) => service.suspend(ctx, params.id!, body as { reason: string })),
      route.post("admin/orgs/:id/reopen", "tenancy.admin", (ctx, { params }) => service.reopen(ctx, params.id!)),
    ],
  };
}
