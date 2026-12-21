import { z } from "zod";
import { defineTable, invalid, notFound, route, toDb, zText, type Ctx, type Db, type ModuleManifest, type Pool, type RouteGroup } from "@erp/core";

/**
 * Notifications: "PO-00012 is waiting for your approval", "Your leave was approved". Each goes to one
 * person (by their actor id, usually their email), shows in the app until read, and can also go out
 * by email or SMS through channels the host app provides. People choose, per kind, how they hear.
 */
export interface Notification {
  id: string;
  workspaceId: string;
  recipient: string;
  /** What it is about, for preferences: "approval", "leave", "stock", "system"… */
  kind: string;
  title: string;
  body: string | null;
  /** Where to go in the app, e.g. "/purchasing/orders/…". */
  link: string | null;
  /** Higher shows first and can't be muted in the app. */
  urgent: boolean;
  sender: string | null;
  readAt: string | null;
  createdAt: string;
  /** Channels it was sent through besides the app, and any that failed. */
  delivery: Record<string, "sent" | "failed" | "off"> | null;
}

const notes = defineTable<Notification>("nt_notifications", {
  id: "text",
  workspaceId: "text",
  recipient: "text",
  kind: "text",
  title: "text",
  body: "text",
  link: "text",
  urgent: "bool",
  sender: "text",
  readAt: "time",
  createdAt: "time",
  delivery: "json",
});

export const manifest: ModuleManifest = {
  name: "notifications",
  dependsOn: ["core"],
  permissions: { "notifications.send": "Send notifications to people" },
  migrations: [
    {
      name: "001_init",
      sql: `
create table nt_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  recipient text not null,
  kind text not null,
  title text not null,
  body text,
  link text,
  urgent boolean not null default false,
  sender text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  delivery jsonb
);
create index nt_inbox_idx on nt_notifications (workspace_id, recipient, created_at desc);
create index nt_unread_idx on nt_notifications (workspace_id, recipient) where read_at is null;

-- What each person wants per kind of notification: in the app, and through each extra channel.
create table nt_preferences (
  workspace_id text not null,
  recipient text not null,
  kind text not null,
  in_app boolean not null default true,
  channels jsonb not null default '{}'::jsonb,
  primary key (workspace_id, recipient, kind)
);
`,
    },
  ],
};

/** A way out besides the app: email, SMS, WhatsApp… The host app writes it. */
export interface Channel {
  send(to: { workspaceId: string; recipient: string }, message: { title: string; body: string | null; link: string | null; kind: string }): Promise<void> | void;
}

export interface NotificationsOptions {
  db: Pool | Db;
  /** Extra channels by name, e.g. { email: … }. */
  channels?: Record<string, Channel>;
  /** Kinds people can't switch off in the app (they can still turn off email). Default ["system"]. */
  required?: string[];
  /** Channels a kind uses until the person chooses. Default: none (app only). */
  defaults?: Record<string, string[]>;
}

export const zSend = z.object({
  to: z.array(z.string().trim().min(1).max(200)).min(1, "Choose who to tell.").max(500, "Send to up to 500 people at once."),
  kind: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Use a short lowercase kind such as approval.").default("general"),
  title: z.string().trim().min(1, "Enter a title.").max(160),
  body: zText(2000).nullish(),
  link: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v.startsWith("/"), "Use a link inside the app, starting with /.")
    .nullish(),
  urgent: z.boolean().default(false),
});
export type SendInput = z.input<typeof zSend>;

export type Notifications = ReturnType<typeof createNotifications>;

export function createNotifications(options: NotificationsOptions) {
  const db = toDb(options.db);
  const channels = options.channels ?? {};
  const required = new Set(options.required ?? ["system"]);

  async function prefsFor(workspaceId: string, recipients: string[], kind: string) {
    const { rows } = await db.query("select recipient, in_app, channels from nt_preferences where workspace_id = $1 and kind = $2 and recipient = any($3::text[])", [workspaceId, kind, recipients]);
    return new Map(rows.map((r) => [r.recipient as string, { inApp: r.in_app as boolean, channels: r.channels as Record<string, boolean> }]));
  }

  const service = {
    /** Tells people something. Returns how many got it in the app. Channel failures are noted, never thrown. */
    async send(ctx: Ctx, input: SendInput) {
      const d = zSend.parse(input);
      const to = [...new Set(d.to.map((t) => t.toLowerCase()))];
      const prefs = await prefsFor(ctx.workspaceId, to, d.kind);
      let shown = 0;
      for (const recipient of to) {
        const p = prefs.get(recipient);
        const wanted = Object.keys(channels).filter((c) => (p?.channels[c] ?? (options.defaults?.[d.kind] ?? []).includes(c)) === true);
        const delivery: Record<string, "sent" | "failed" | "off"> = {};
        for (const c of wanted) {
          try {
            await channels[c]!.send({ workspaceId: ctx.workspaceId, recipient }, { title: d.title, body: d.body ?? null, link: d.link ?? null, kind: d.kind });
            delivery[c] = "sent";
          } catch {
            delivery[c] = "failed";
          }
        }
        const inApp = d.urgent || required.has(d.kind) || p?.inApp !== false;
        await notes.insert(db, {
          workspaceId: ctx.workspaceId,
          recipient,
          kind: d.kind,
          title: d.title,
          body: d.body ?? null,
          link: d.link ?? null,
          urgent: d.urgent,
          sender: ctx.actor ?? null,
          // Turned off in the app: kept as read, so it's in the history but doesn't nag.
          readAt: inApp ? null : new Date().toISOString(),
          delivery: Object.keys(delivery).length ? delivery : null,
        });
        if (inApp) shown++;
      }
      return { sent: to.length, shownInApp: shown };
    },

    /** The signed-in person's notifications: unread first, then newest. */
    async inbox(ctx: Ctx, query: { unread?: boolean; kind?: string; limit?: number } = {}) {
      if (!ctx.actor) throw invalid("Sign in to see your notifications.");
      const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
      const { rows } = await db.query(
        `select ${notes.cols("n")} from nt_notifications n where n.workspace_id = $1 and n.recipient = $2
           and ($3::boolean is not true or n.read_at is null) and ($4::text is null or n.kind = $4)
         order by (n.read_at is null) desc, n.urgent desc, n.created_at desc limit $5`,
        [ctx.workspaceId, ctx.actor.toLowerCase(), query.unread ?? null, query.kind ?? null, limit],
      );
      const { rows: count } = await db.query("select count(*)::int as n from nt_notifications where workspace_id = $1 and recipient = $2 and read_at is null", [ctx.workspaceId, ctx.actor.toLowerCase()]);
      return { unread: count[0].n as number, notifications: rows.map(notes.map) };
    },

    async markRead(ctx: Ctx, id: string, read = true) {
      if (!z.uuid().safeParse(id).success) throw notFound("Notification");
      const [n] = await notes.update(db, { workspaceId: ctx.workspaceId, id, recipient: (ctx.actor ?? "").toLowerCase() }, { readAt: read ? new Date().toISOString() : null });
      if (!n) throw notFound("Notification");
      return n;
    },

    async markAllRead(ctx: Ctx) {
      const { rows } = await db.query("update nt_notifications set read_at = now() where workspace_id = $1 and recipient = $2 and read_at is null returning 1", [ctx.workspaceId, (ctx.actor ?? "").toLowerCase()]);
      return { marked: rows.length };
    },

    /** The person's choices per kind, with the channels available. */
    async preferences(ctx: Ctx) {
      const { rows } = await db.query("select kind, in_app, channels from nt_preferences where workspace_id = $1 and recipient = $2 order by kind", [ctx.workspaceId, (ctx.actor ?? "").toLowerCase()]);
      return { channels: Object.keys(channels), required: [...required], preferences: rows.map((r) => ({ kind: r.kind, inApp: r.in_app, channels: r.channels })) };
    },

    async setPreference(ctx: Ctx, input: { kind: string; inApp?: boolean; channels?: Record<string, boolean> }) {
      if (!ctx.actor) throw invalid("Sign in to choose how you hear about things.");
      const d = z.object({ kind: zSend.shape.kind, inApp: z.boolean().default(true), channels: z.record(z.string(), z.boolean()).default({}) }).parse(input);
      const unknown = Object.keys(d.channels).filter((c) => !(c in channels));
      if (unknown.length) throw invalid(`There is no ${unknown.join(", ")} channel here.`, "channels");
      if (!d.inApp && required.has(d.kind)) throw invalid(`“${d.kind}” notifications always show in the app.`, "inApp");
      await db.query(
        `insert into nt_preferences (workspace_id, recipient, kind, in_app, channels) values ($1, $2, $3, $4, $5::jsonb)
         on conflict (workspace_id, recipient, kind) do update set in_app = excluded.in_app, channels = excluded.channels`,
        [ctx.workspaceId, ctx.actor.toLowerCase(), d.kind, d.inApp, JSON.stringify(d.channels)],
      );
      return service.preferences(ctx);
    },

    /** For other modules: a function that tells people, e.g. approvals → "waiting for you". */
    notifier: () => ({ notify: (ctx: Ctx, input: SendInput) => service.send(ctx, input) }),
  };
  return service;
}

export function notificationRoutes(service: Notifications): RouteGroup {
  return {
    prefix: "notifications",
    routes: [
      route.get("", null, (ctx, { query }) => service.inbox(ctx, { unread: query.unread === "true" ? true : undefined, kind: query.kind || undefined, limit: query.limit ? Number(query.limit) : undefined })),
      route.post("", "notifications.send", (ctx, { body }) => service.send(ctx, body as SendInput)),
      route.post("read-all", null, (ctx) => service.markAllRead(ctx)),
      route.post(":id/read", null, (ctx, { params, body }) => service.markRead(ctx, params.id!, (body as { read?: boolean } | undefined)?.read !== false)),
      route.get("preferences", null, (ctx) => service.preferences(ctx)),
      route.put("preferences", null, (ctx, { body }) => service.setPreference(ctx, body as { kind: string })),
    ],
  };
}
