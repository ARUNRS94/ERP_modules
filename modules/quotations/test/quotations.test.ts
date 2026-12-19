import { describe, expect, test } from "vitest";
import { manifest as core, toDb } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createEnquiries, manifest as enquiriesManifest } from "@erp/enquiries";
import { createQuotations, manifest, quoteLabel } from "@erp/quotations";
import { ctx, rejects, testDb } from "../../../test/db";

async function setup() {
  const pool = await testDb([core, customersManifest, enquiriesManifest, manifest]);
  const customers = createCustomers({ db: pool });
  const enquiries = createEnquiries({ db: pool, customers: customers.directory() });
  const quotations = createQuotations({
    db: pool,
    customers: customers.directory(),
    enquiries: enquiries.link(),
    company: () => ({ state: "Tamil Nadu" }),
  });
  const acme = await customers.create(ctx, { name: "Acme Labs", state: "Karnataka" });
  return { pool, customers, enquiries, quotations, acme };
}

const chamber = { name: "Chamber 1000L", quantity: 1, unitPrice: 500000, taxRate: 18, costPrice: 350000 };

describe("quotations", () => {
  test("from enquiry to order-confirmed, with revisions and a diff", async () => {
    const { pool, enquiries, quotations, acme } = await setup();
    const e = await enquiries.create(ctx, { type: "new_order", customerId: acme.id, items: [{ name: "Chamber", quantity: 1 }] });
    const q0 = await quotations.create(ctx, { enquiryId: e.id, customerId: acme.id, lines: [chamber] });
    expect(q0).toMatchObject({ quoteNo: "QT-00001", status: "draft", grandTotal: 590000, isInterState: true, customerName: "Acme Labs" });
    expect((await enquiries.get(ctx, e.id)).status).toBe("quoted");
    await rejects(quotations.create(ctx, { enquiryId: e.id, customerId: acme.id, lines: [chamber] }), /already has quotation QT-00001/);

    await rejects(quotations.confirm(ctx, q0.id), /can't go from "Draft" to "Confirmed"/);
    await quotations.markSent(ctx, q0.id);
    await rejects(quotations.update(ctx, q0.id, { customerId: acme.id, lines: [chamber] }), /Revise it/);

    const q1 = await quotations.revise(ctx, q0.id, "Customer asked for a discount");
    expect(quoteLabel(q1)).toBe("QT-00001-R1");
    await rejects(quotations.revise(ctx, q0.id), /can't go from "Revised/);
    await quotations.update(ctx, q1.id, {
      customerId: acme.id,
      lines: [{ ...chamber, discountType: "percent", discountValue: 5 }, { name: "Installation", quantity: 1, unitPrice: 20000, taxRate: 18 }],
    });
    const diff = await quotations.diff(ctx, q1.id);
    expect(diff.changes.map((c) => [c.name, c.change])).toEqual([
      ["Chamber 1000L", "changed"],
      ["Installation", "added"],
    ]);

    await quotations.markSent(ctx, q1.id);
    await quotations.attachCustomerPo(ctx, q1.id, {
      poNo: "PO-7781",
      file: { name: "po.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4").toString("base64") },
    });
    const full = await quotations.get(ctx, q1.id);
    expect(full).toMatchObject({ status: "order_confirmed", customerPoNo: "PO-7781", attachmentName: "po.pdf" });
    expect(full.versions.map((v) => v.label)).toEqual(["QT-00001", "QT-00001-R1"]);
    expect(full.margin.amount).toBe(495000 - 350000);
    expect((await quotations.attachment(ctx, q1.id))!.type).toBe("application/pdf");

    // A sales order takes it and marks it ordered; the enquiry becomes converted.
    const source = quotations.orderSource();
    const db = toDb(pool);
    const taken = await db.tx((q) => source.take(q, ctx, q1.id));
    expect(taken.lines).toHaveLength(2);
    await db.tx((q) => source.ordered(q, ctx, q1.id, "order-1"));
    expect((await enquiries.get(ctx, e.id))).toMatchObject({ status: "converted", orderId: "order-1" });
    await rejects(db.tx((q) => source.take(q, ctx, q1.id)), /already been saved/);
  });

  test("losing a quotation loses its enquiry", async () => {
    const { enquiries, quotations, acme } = await setup();
    const e = await enquiries.create(ctx, { type: "amc", customerId: acme.id });
    const qt = await quotations.create(ctx, { enquiryId: e.id, customerId: acme.id, lines: [chamber] });
    await rejects(quotations.markLost(ctx, qt.id, " "), /reason/);
    await quotations.markLost(ctx, qt.id, "Price");
    expect(await enquiries.get(ctx, e.id)).toMatchObject({ status: "lost", closeReason: "Price" });
    // A lost quotation frees the enquiry for a fresh quotation once it is re-opened.
    await enquiries.setStatus(ctx, e.id, "open");
    expect((await quotations.create(ctx, { enquiryId: e.id, customerId: acme.id, lines: [chamber] })).quoteNo).toBe("QT-00002");
  });
});
