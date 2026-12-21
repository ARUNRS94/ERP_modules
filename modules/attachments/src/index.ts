import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, defineTable, invalid, notFound, route, toDb, zText, type Ctx, type Db, type ModuleManifest, type Pool, type Queryable, type RouteGroup } from "@erp/core";

/**
 * Files on any record: GRN photos, a signed PO, a bill, an ID proof. From Freshmakers' GRN photos,
 * made general. A file is checked by its first bytes, not only its name, so a script renamed to
 * .jpg is refused. The bytes go to a storage port: the database by default (fine for photos and
 * PDFs of a few MB), or Vercel Blob / S3 written by the host app.
 */
export interface Attachment {
  id: string;
  workspaceId: string;
  /** The kind of record it belongs to, e.g. "purchase-order", and that record's id. */
  entity: string;
  entityId: string;
  fileName: string;
  contentType: string;
  size: number;
  /** A SHA-256 of the bytes, to spot the same file added twice. */
  sha256: string;
  storageKey: string;
  note: string | null;
  uploadedBy: string | null;
  createdAt: string;
  deletedAt: string | null;
  deletedBy: string | null;
}

const files = defineTable<Attachment>("at_files", {
  id: "text",
  workspaceId: "text",
  entity: "text",
  entityId: "text",
  fileName: "text",
  contentType: "text",
  size: "int",
  sha256: "text",
  storageKey: "text",
  note: "text",
  uploadedBy: "text",
  createdAt: "time",
  deletedAt: "time",
  deletedBy: "text",
});

export const manifest: ModuleManifest = {
  name: "attachments",
  dependsOn: ["core"],
  permissions: {
    "attachments.view": "See and download files on records",
    "attachments.add": "Add files to records",
    "attachments.remove": "Remove files from records",
  },
  migrations: [
    {
      name: "001_init",
      sql: `
create table at_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  entity text not null,
  entity_id text not null,
  file_name text not null,
  content_type text not null,
  size int not null,
  sha256 text not null,
  storage_key text not null,
  note text,
  uploaded_by text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text
);
create index at_files_record_idx on at_files (workspace_id, entity, entity_id) where deleted_at is null;

-- The default storage: the bytes in the database, apart from the list so listing stays fast.
create table at_blobs (
  key text primary key,
  data bytea not null
);
`,
    },
  ],
};

/** Where the bytes live. The default keeps them in at_blobs; write one for Vercel Blob or S3. */
export interface Storage {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
}

export function databaseStorage(source: Pool | Db): Storage {
  const db = toDb(source);
  return {
    put: async (key, data) => void (await db.query("insert into at_blobs (key, data) values ($1, $2)", [key, data])),
    async get(key) {
      const { rows } = await db.query("select data from at_blobs where key = $1", [key]);
      return rows[0] ? new Uint8Array(rows[0].data) : null;
    },
    remove: async (key) => void (await db.query("delete from at_blobs where key = $1", [key])),
  };
}

/** The types allowed by default, each with how to recognise its bytes. */
const TYPES: Record<string, { ext: string[]; sniff(b: Uint8Array): boolean }> = {
  "image/jpeg": { ext: ["jpg", "jpeg"], sniff: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: ["png"], sniff: (b) => [0x89, 0x50, 0x4e, 0x47].every((x, i) => b[i] === x) },
  "image/webp": { ext: ["webp"], sniff: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
  "application/pdf": { ext: ["pdf"], sniff: (b) => ascii(b, 0, 5) === "%PDF-" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: ["xlsx"], sniff: zip },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ["docx"], sniff: zip },
  "text/csv": { ext: ["csv"], sniff: text },
  "text/plain": { ext: ["txt"], sniff: text },
};
function ascii(b: Uint8Array, from: number, to: number) {
  return String.fromCharCode(...b.slice(from, to));
}
function zip(b: Uint8Array) {
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}
function text(b: Uint8Array) {
  if (b.slice(0, 4096).includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b.slice(0, 4096));
    return true;
  } catch {
    // A multi-byte character cut at 4096 bytes is fine; anything else isn't text.
    return b.length > 4096;
  }
}

export interface AttachmentsOptions {
  db: Pool | Db;
  storage?: Storage;
  /** Largest file, in bytes. Default 3 MB, which stays under Vercel's 4.5 MB request limit once base64 encoded. */
  maxBytes?: number;
  /** Most files on one record. Default 20. */
  maxPerRecord?: number;
  /** Content types allowed. Default: JPEG, PNG, WebP, PDF, XLSX, DOCX, CSV, TXT. */
  types?: string[];
}

export const zUpload = z.object({
  entity: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/, "Say what kind of record this is, e.g. purchase-order."),
  entityId: z.string().trim().min(1, "Choose the record.").max(100),
  fileName: z.string().trim().min(1, "The file needs a name.").max(200),
  contentType: z.string().trim().max(120),
  /** The file as base64 (a data: URL is fine). */
  data: z.string().min(1, "Choose a file."),
  note: zText(300).nullish(),
});
export type UploadInput = z.input<typeof zUpload>;

export type Attachments = ReturnType<typeof createAttachments>;

export function createAttachments(options: AttachmentsOptions) {
  const db = toDb(options.db);
  const storage = options.storage ?? databaseStorage(db);
  const maxBytes = options.maxBytes ?? 3 * 1024 * 1024;
  const maxPerRecord = options.maxPerRecord ?? 20;
  const allowed = new Set(options.types ?? Object.keys(TYPES));

  const sha = async (data: Uint8Array) => Buffer.from(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>)).toString("hex");
  const find = async (q: Queryable, ctx: Ctx, id: string) => {
    const a = z.uuid().safeParse(id).success ? await files.one(q, { workspaceId: ctx.workspaceId, id, deletedAt: null }) : null;
    if (!a) throw notFound("File");
    return a;
  };

  return {
    /** Adds a file to a record, after checking its type by its bytes and its size. */
    async add(ctx: Ctx, input: UploadInput) {
      const d = zUpload.parse(input);
      const type = d.contentType.split(";")[0]!.trim().toLowerCase();
      const spec = TYPES[type];
      if (!spec || !allowed.has(type)) throw invalid(`Files of this type can't be added. Use ${[...allowed].map((t) => TYPES[t]?.ext[0]).filter(Boolean).join(", ")}.`, "contentType");
      const ext = d.fileName.split(".").pop()!.toLowerCase();
      if (!spec.ext.includes(ext)) throw invalid(`The file name should end in .${spec.ext[0]} for this type of file.`, "fileName");
      const base64 = d.data.replace(/^data:[^;,]*;base64,/, "");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw invalid("The file couldn't be read. Add it again.", "data");
      const bytes = new Uint8Array(Buffer.from(base64, "base64"));
      if (!bytes.length) throw invalid("The file is empty.", "data");
      if (bytes.length > maxBytes) throw invalid(`The file is ${(bytes.length / 1048576).toFixed(1)} MB. Files can be up to ${(maxBytes / 1048576).toFixed(1)} MB.`, "data");
      if (!spec.sniff(bytes)) throw invalid(`This file isn't really a ${spec.ext[0]!.toUpperCase()}. Save it again as one and retry.`, "data");
      const hash = await sha(bytes);
      return db.tx(async (q) => {
        const { rows } = await q.query(
          "select count(*)::int as n, bool_or(sha256 = $4) as dup from at_files where workspace_id = $1 and entity = $2 and entity_id = $3 and deleted_at is null",
          [ctx.workspaceId, d.entity, d.entityId, hash],
        );
        if (rows[0].dup) throw invalid("This file is already on the record.", "data");
        if (rows[0].n >= maxPerRecord) throw invalid(`A record can have up to ${maxPerRecord} files. Remove one first.`);
        const key = `${ctx.workspaceId}/${d.entity}/${randomUUID()}`;
        await storage.put(key, bytes, type);
        const a = await files.insert(q, { workspaceId: ctx.workspaceId, entity: d.entity, entityId: d.entityId, fileName: d.fileName.replace(/[\\/\0]/g, "_"), contentType: type, size: bytes.length, sha256: hash, storageKey: key, note: d.note ?? null, uploadedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "attachments", entity: d.entity, entityId: d.entityId, ref: a.fileName, action: "attach", details: { fileId: a.id, size: a.size } });
        return a;
      });
    },

    /** The files on a record, newest first. */
    list: (ctx: Ctx, entity: string, entityId: string) => files.find(db, { workspaceId: ctx.workspaceId, entity, entityId, deletedAt: null }, { orderBy: "created_at desc" }),

    get: (ctx: Ctx, id: string) => find(db, ctx, id),

    /** The bytes and how to send them. */
    async download(ctx: Ctx, id: string) {
      const a = await find(db, ctx, id);
      const data = await storage.get(a.storageKey);
      if (!data) throw notFound("The file's contents");
      return { file: a, data };
    },

    /** Removes a file from its record. The entry stays in the audit log; the bytes are deleted. */
    async remove(ctx: Ctx, id: string) {
      return db.tx(async (q) => {
        const a = await find(q, ctx, id);
        await files.update(q, { id }, { deletedAt: new Date().toISOString(), deletedBy: ctx.actor ?? null });
        await audit(q, ctx, { module: "attachments", entity: a.entity, entityId: a.entityId, ref: a.fileName, action: "detach", details: { fileId: a.id } });
        await storage.remove(a.storageKey);
        return { removed: true };
      });
    },

    /** How many files each record has, for showing a paper-clip count in lists. */
    async counts(ctx: Ctx, entity: string, entityIds: string[]) {
      const { rows } = await db.query(
        "select entity_id, count(*)::int as n from at_files where workspace_id = $1 and entity = $2 and entity_id = any($3::text[]) and deleted_at is null group by entity_id",
        [ctx.workspaceId, entity, entityIds],
      );
      return Object.fromEntries(rows.map((r) => [r.entity_id, r.n])) as Record<string, number>;
    },
  };
}

export function attachmentRoutes(service: Attachments): RouteGroup {
  return {
    prefix: "attachments",
    routes: [
      route.get("", "attachments.view", (ctx, { query }) => {
        const d = z.object({ entity: z.string().min(1, "Say which kind of record."), entityId: z.string().min(1, "Say which record.") }).parse(query);
        return service.list(ctx, d.entity, d.entityId);
      }),
      route.post("", "attachments.add", (ctx, { body }) => service.add(ctx, body as UploadInput)),
      route.get(":id", "attachments.view", (ctx, { params }) => service.get(ctx, params.id!)),
      route.get(":id/download", "attachments.view", async (ctx, { params, query }) => {
        const { file, data } = await service.download(ctx, params.id!);
        // Images and PDFs can open in the browser; everything else downloads. nosniff stops a browser guessing otherwise.
        const inline = query.inline === "true" && /^(image\/|application\/pdf)/.test(file.contentType);
        return new Response(data as Uint8Array<ArrayBuffer>, {
          headers: {
            "content-type": file.contentType,
            "content-length": String(data.length),
            "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
            "cache-control": "private, max-age=3600",
          },
        });
      }),
      route.del(":id", "attachments.remove", (ctx, { params }) => service.remove(ctx, params.id!)),
    ],
  };
}
