import { describe, expect, test } from "vitest";
import { manifest as core, toDb } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createEnquiries, manifest } from "@erp/enquiries";
import { ctx, rejects, testDb } from "../../../test/db";

describe("enquiries", () => {
  test("type rules, comments, status and the quotation link", async () => {
    const pool = await testDb([core, customersManifest, manifest]);
    const customers = createCustomers({ db: pool });
    const enquiries = createEnquiries({ db: pool, customers: customers.directory() });
    const acme = await customers.create(ctx, { name: "Acme Labs" });
    const other = await customers.create(ctx, { name: "Other" });

    await rejects(enquiries.create(ctx, { type: "new_order", customerId: acme.id }), /at least one item/);
    await rejects(enquiries.create(ctx, { type: "service", customerId: acme.id }), /record this Service/);
    await rejects(enquiries.create(ctx, { type: "rental", customerId: acme.id }), /Choose one of/);

    const e = await enquiries.create(ctx, {
      type: "new_order",
      customerId: acme.id,
      subject: "Climatic chamber",
      items: [{ name: "Chamber 1000L", quantity: 1 }],
      comment: "Customer called",
    });
    expect(e).toMatchObject({ enquiryNo: "ENQ-00001", customerName: "Acme Labs", status: "open" });

    const link = enquiries.link();
    const db = toDb(pool);
    await rejects(db.tx((q) => link.quote(q, ctx, e.id, other.id)), /must be the enquiry's customer/);
    await db.tx((q) => link.quote(q, ctx, e.id, acme.id));
    expect((await enquiries.get(ctx, e.id)).status).toBe("quoted");

    await rejects(enquiries.setStatus(ctx, e.id, "lost"), /reason/);
    await enquiries.setStatus(ctx, e.id, "lost", "Went with a competitor");
    await enquiries.setStatus(ctx, e.id, "open");
    const full = await enquiries.get(ctx, e.id);
    expect(full.comments.map((c) => c.comment)).toEqual(["Customer called", "Marked lost: Went with a competitor", "Re-opened."]);

    const service = await enquiries.create(ctx, {
      type: "service",
      customerId: acme.id,
      referenceType: "sales-order",
      referenceId: "order-1",
      issue: "Not cooling",
    });
    await rejects(db.tx((q) => link.quote(q, ctx, service.id, acme.id)), /directly/);
  });
});
