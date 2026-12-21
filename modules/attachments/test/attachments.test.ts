import { beforeEach, describe, expect, it } from "vitest";
import { createHandler, listAudit, manifest as core, toDb, type Pool } from "@erp/core";
import { attachmentRoutes, createAttachments, manifest } from "@erp/attachments";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

const b64 = (bytes: number[] | string) => Buffer.from(typeof bytes === "string" ? bytes : Uint8Array.from(bytes)).toString("base64");
const jpeg = b64([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const pdf = b64("%PDF-1.7\n...");

describe("attachments", () => {
  let pool: Pool;
  let at: ReturnType<typeof createAttachments>;
  const on = { entity: "purchase-order", entityId: "po-1" };

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    at = createAttachments({ db: pool, maxBytes: 1000, maxPerRecord: 2 });
  });

  it("adds, lists, downloads and removes a file on a record", async () => {
    const a = await at.add(ctx, { ...on, fileName: "grn photo.jpg", contentType: "image/jpeg", data: `data:image/jpeg;base64,${jpeg}`, note: "Damaged box" });
    expect(a).toMatchObject({ size: 8, contentType: "image/jpeg", uploadedBy: ctx.actor, note: "Damaged box" });
    expect((await at.list(ctx, on.entity, on.entityId)).map((f) => f.fileName)).toEqual(["grn photo.jpg"]);
    expect(await at.list(otherCtx, on.entity, on.entityId)).toEqual([]);
    const { data } = await at.download(ctx, a.id);
    expect([...data]).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    expect(await at.counts(ctx, on.entity, ["po-1", "po-2"])).toEqual({ "po-1": 1 });
    await at.remove(ctx, a.id);
    expect(await at.list(ctx, on.entity, on.entityId)).toEqual([]);
    await rejects(at.download(ctx, a.id), /File not found/);
    expect((await listAudit(toDb(pool), ctx, { module: "attachments" })).map((e) => e.action)).toEqual(["detach", "attach"]);
  });

  it("checks the file by its bytes, not only its name", async () => {
    await rejects(at.add(ctx, { ...on, fileName: "x.jpg", contentType: "image/jpeg", data: b64("<script>alert(1)</script>") }), /isn't really a JPG/);
    await rejects(at.add(ctx, { ...on, fileName: "x.pdf", contentType: "image/jpeg", data: jpeg }), /should end in \.jpg/);
    await rejects(at.add(ctx, { ...on, fileName: "x.exe", contentType: "application/x-msdownload", data: b64("MZ") }), /can't be added/);
    await rejects(at.add(ctx, { ...on, fileName: "x.html", contentType: "text/html", data: b64("<html>") }), /can't be added/);
    await rejects(at.add(ctx, { ...on, fileName: "x.csv", contentType: "text/csv", data: b64([0x61, 0, 0x62]) }), /isn't really a CSV/);
    await rejects(at.add(ctx, { ...on, fileName: "x.pdf", contentType: "application/pdf", data: "not base64!!" }), /couldn't be read/);
  });

  it("limits size, count and duplicates", async () => {
    await rejects(at.add(ctx, { ...on, fileName: "big.pdf", contentType: "application/pdf", data: b64(`%PDF-${"x".repeat(2000)}`) }), /up to 0\.0 MB|Files can be up to/);
    await at.add(ctx, { ...on, fileName: "a.pdf", contentType: "application/pdf", data: pdf });
    await rejects(at.add(ctx, { ...on, fileName: "again.pdf", contentType: "application/pdf", data: pdf }), /already on the record/);
    await at.add(ctx, { ...on, fileName: "b.jpg", contentType: "image/jpeg", data: jpeg });
    await rejects(at.add(ctx, { ...on, fileName: "c.txt", contentType: "text/plain", data: b64("hello") }), /up to 2 files/);
  });

  it("serves a download that a browser won't run", async () => {
    const a = await at.add(ctx, { ...on, fileName: "bill (1).pdf", contentType: "application/pdf", data: pdf });
    const handle = createHandler({ basePath: "/api", getContext: () => ctx, groups: [attachmentRoutes(at)] });
    const res = await handle(new Request(`http://x/api/attachments/${a.id}/download?inline=true`));
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe("inline; filename*=UTF-8''bill%20(1).pdf");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("%PDF-1.7\n...");
    expect((await handle(new Request("http://x/api/attachments?entity=purchase-order"))).status).toBe(400);
  });
});
