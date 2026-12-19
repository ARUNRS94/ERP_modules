import { describe, expect, test } from "vitest";
import { createHandler, manifest as core, type RequestContext } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createEnquiries, manifest as enquiriesManifest } from "@erp/enquiries";
import { createLeads, manifest as leadsManifest } from "@erp/leads";
import { createQuotations, diffItems, manifest, quotationRoutes, revisionLabel, totals, type Quotations } from "@erp/quotations";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

async function setup() {
  const pool = await testDb([core, customersManifest, leadsManifest, enquiriesManifest, manifest]);
  const customers = createCustomers({ db: pool });
  const leads = createLeads({ db: pool });
  let quotations!: Quotations;
  const enquiries = createEnquiries({
    db: pool,
    leads: leads.enquiryLink(),
    customers: customers.directory(),
    quotations: { closed: (...a) => quotations.enquiryHooks().closed(...a) },
  });
  quotations = createQuotations({ db: pool, enquiries: enquiries.link(), customers: customers.directory(), validityDays: 10 });
  const acme = await customers.create(ctx, { name: "Meera Rao" });
  const lead = await leads.create(ctx, { name: "Meera & Arjun", customerId: acme.id });
  const enquiry = await enquiries.create(ctx, { leadId: lead.id, type: "Reception", aspects: ["Stage", "Flowers"] });
  return { pool, customers, leads, enquiries, quotations, acme, lead, enquiry };
}

const stage = { aspect: "Stage", element: "Backdrop", subItem: "Floral arch", size: "20 x 10 ft", qty: 1, rate: 120000, cost: 80000 };
const flowers = { aspect: "Flowers", element: "Table centrepieces", qty: 40, rate: 1500, cost: 900, unit: "nos" };

describe("quotations", () => {
  test("totals: discount capped at the subtotal, GST on the rest", () => {
    expect(totals([{ qty: 2, rate: 100, cost: 60 }], { discountType: "percent", discountValue: 10, taxRate: 18 })).toEqual({
      subtotal: 200,
      discountAmount: 20,
      taxAmount: 32.4,
      total: 212.4,
      costTotal: 120,
    });
    expect(totals([{ qty: 1, rate: 100, cost: 0 }], { discountType: "amount", discountValue: 500, taxRate: 18 })).toMatchObject({ discountAmount: 100, total: 0 });
  });

  test("Rev 0 shares the enquiry's number; sending locks it and marks the enquiry quoted", async () => {
    const { enquiries, quotations, enquiry } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    expect(qt).toMatchObject({ quoteNo: "E-00001-1", clientName: "Meera Rao", enquiryId: enquiry.id });
    expect((await quotations.create(ctx, { enquiryId: enquiry.id })).id).toBe(qt.id);

    const q = await quotations.get(ctx, qt.id);
    expect(q.status).toBe("draft");
    const rev0 = q.draft!;
    expect(rev0).toMatchObject({ revNo: 0, label: "E-00001-1 Rev 0", taxRate: 18, changeSummary: "Initial quotation" });
    expect(rev0.validUntil).not.toBeNull();

    await rejects(quotations.send(ctx, rev0.id), /at least one item/);
    const saved = await quotations.saveRevision(ctx, rev0.id, { items: [stage, flowers], discountType: "amount", discountValue: 10000 });
    expect(saved).toMatchObject({ subtotal: 180000, discountAmount: 10000, taxAmount: 30600, total: 200600, costTotal: 116000, margin: 54000 });
    expect(saved.items.map((i) => i.amount)).toEqual([120000, 60000]);

    await quotations.send(ctx, rev0.id);
    expect((await enquiries.get(ctx, enquiry.id)).status).toBe("quoted");
    await rejects(quotations.saveRevision(ctx, rev0.id, { items: [stage] }), /locked/);
    await rejects(quotations.send(ctx, rev0.id), /Only a draft/);
    expect(await quotations.list(ctx, { status: "sent" })).toHaveLength(1);
    expect(await quotations.list(otherCtx)).toHaveLength(0);
    await rejects(quotations.revision(otherCtx, rev0.id), /Revision not found/);
  });

  test("revisions copy the latest, one draft at a time, with a diff and the negotiation report", async () => {
    const { quotations, enquiry } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [stage, flowers] });
    await rejects(quotations.revise(ctx, qt.id), /draft revision already exists/);
    await quotations.send(ctx, rev0.id);

    const rev1 = await quotations.revise(ctx, qt.id, "Client cut the flower budget");
    expect(rev1).toMatchObject({ revNo: 1, status: "draft", changeSummary: "Client cut the flower budget", subtotal: 180000 });
    expect(rev1.items).toHaveLength(2);
    await quotations.saveRevision(ctx, rev1.id, {
      items: [{ ...stage, rate: 110000 }, { aspect: "Light", element: "Fairy lights", qty: 1, rate: 15000, cost: 8000 }],
    });
    const d = await quotations.diff(ctx, rev1.id);
    expect(d).toMatchObject({ from: "E-00001-1 Rev 0", to: "E-00001-1 Rev 1", totalBefore: 212400, totalAfter: 147500, change: -64900 });
    expect(d.rows.map((r) => [r.kind, r.item.element, r.kind === "changed" ? r.fields : []])).toEqual([
      ["changed", "Backdrop", ["rate"]],
      ["added", "Fairy lights", []],
      ["removed", "Table centrepieces", []],
    ]);

    await quotations.send(ctx, rev1.id);
    const q = await quotations.get(ctx, qt.id);
    expect(q.revisions.map((r) => [r.revNo, r.status])).toEqual([
      [1, "sent"],
      [0, "superseded"],
    ]);
    const n = await quotations.negotiation(ctx);
    expect(n.quotations[0]).toMatchObject({ firstValue: 212400, finalValue: 147500, finalRev: 1, accepted: false });

    const rev2 = await quotations.revise(ctx, qt.id, "Try again");
    await rejects(quotations.discardDraft(ctx, rev0.id), /Only a draft/);
    await quotations.discardDraft(ctx, rev2.id);
    expect((await quotations.get(ctx, qt.id)).draft).toBeNull();
  });

  test("diffItems matches by aspect, element and sub item", () => {
    const a = { aspect: "Stage", element: "Backdrop", subItem: null, details: null, size: "10ft", qty: 1, unit: "nos", rate: 10 };
    expect(diffItems([a], [{ ...a, size: "12ft", qty: 2 }])).toEqual([{ kind: "changed", item: { ...a, size: "12ft", qty: 2 }, before: a, fields: ["size", "qty"] }]);
    expect(diffItems([a], [{ ...a, aspect: "Decor" }]).map((r) => r.kind)).toEqual(["added", "removed"]);
    expect(diffItems([a], [a])).toEqual([]);
  });

  test("converting accepts a revision and spreads the discount over the lines", async () => {
    const { pool, enquiries, leads, quotations, enquiry, lead } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [stage, flowers, { element: "Spare", qty: 0, rate: 0 }], discountType: "amount", discountValue: 9000 });
    await quotations.send(ctx, rev0.id);
    const rev1 = await quotations.revise(ctx, qt.id, "Second option");
    await quotations.send(ctx, rev1.id);

    const source = quotations.orderSource();
    const { quotation, lines } = await source.take(pool, ctx, qt.id);
    expect(quotation).toMatchObject({ customerId: expect.any(String), quoteNo: "E-00001-1 Rev 1", revision: 1, enquiryId: enquiry.id });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ name: "Backdrop – Floral arch", attributes: { Aspect: "Stage", Size: "20 x 10 ft" }, discountValue: 6000, taxRate: 18, taxableValue: 114000 });
    expect(lines[1]).toMatchObject({ name: "Table centrepieces", quantity: 40, discountValue: 3000, taxableValue: 57000 });
    expect(lines[0]!.lineTotal + lines[1]!.lineTotal).toBe(201780);

    await source.ordered(pool, ctx, qt.id, "order-1");
    const q = await quotations.get(ctx, qt.id);
    expect(q).toMatchObject({ status: "accepted", orderId: "order-1" });
    expect(q.revisions.map((r) => r.status)).toEqual(["accepted", "superseded"]);
    expect((await enquiries.get(ctx, enquiry.id)).status).toBe("converted");
    expect((await leads.get(ctx, lead.id)).status).toBe("won");
    await rejects(source.take(pool, ctx, qt.id), /already an order/);
    await rejects(quotations.revise(ctx, qt.id), /re-open it first/);
  });

  test("an older sent revision can be the one converted", async () => {
    const { pool, quotations, enquiry } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [stage] });
    await quotations.send(ctx, rev0.id);
    const rev1 = await quotations.revise(ctx, qt.id);
    await quotations.send(ctx, rev1.id);
    await rejects(quotations.orderSource().take(pool, ctx, qt.id, rev0.id), /superseded and can't be converted/);
    const { quotation } = await quotations.orderSource().take(pool, ctx, qt.id, rev1.id);
    expect(quotation.revision).toBe(1);
  });

  test("a lost enquiry rejects its open revisions and can't be quoted until re-opened", async () => {
    const { pool, enquiries, quotations, enquiry } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [stage] });
    await quotations.send(ctx, rev0.id);
    await enquiries.markLost(ctx, enquiry.id, { reason: "Budget" });
    expect((await quotations.get(ctx, qt.id)).revisions.map((r) => r.status)).toEqual(["rejected"]);
    await rejects(quotations.revise(ctx, qt.id), /is lost: re-open it first/);
    await rejects(quotations.orderSource().take(pool, ctx, qt.id), /no draft or sent revision/);
    await enquiries.reopen(ctx, enquiry.id);
    const rev1 = await quotations.revise(ctx, qt.id, "Client came back");
    expect(rev1.items).toHaveLength(1);
  });

  test("a lead without a customer can be quoted but not ordered", async () => {
    const { pool, leads, enquiries, quotations } = await setup();
    const walkIn = await leads.create(ctx, { name: "Walk-in" });
    const e = await enquiries.create(ctx, { leadId: walkIn.id, type: "Birthday" });
    const qt = await quotations.create(ctx, { enquiryId: e.id });
    expect(qt).toMatchObject({ quoteNo: "E-00002-1", customerId: null, clientName: "Walk-in" });
    await quotations.saveRevision(ctx, (await quotations.get(ctx, qt.id)).draft!.id, { items: [flowers] });
    await rejects(quotations.orderSource().take(pool, ctx, qt.id), /Link Walk-in to a customer/);
  });

  test("without an enquiry it gets its own number", async () => {
    const { quotations, acme } = await setup();
    const qt = await quotations.create(ctx, { customerId: acme.id });
    expect(qt.quoteNo).toBe("QT-00001");
    expect(revisionLabel(qt.quoteNo, 0)).toBe("QT-00001 Rev 0");
    await rejects(quotations.create(ctx, {}), /Choose the enquiry/);
  });

  test("routes hide costs without quotations.cost", async () => {
    const { quotations, enquiry } = await setup();
    const qt = await quotations.create(ctx, { enquiryId: enquiry.id });
    const rev0 = (await quotations.get(ctx, qt.id)).draft!;
    await quotations.saveRevision(ctx, rev0.id, { items: [stage] });
    const handle = (permissions: string[]) =>
      createHandler({ basePath: "/api", groups: [quotationRoutes(quotations)], getContext: async () => ({ ...ctx, permissions }) as RequestContext });
    const get = (permissions: string[]) => handle(permissions)(new Request(`http://x/api/quotations/${qt.id}`)).then((r) => r.json());
    const seller = await get(["quotations.view"]);
    expect(seller.revisions[0].total).toBe(141600);
    expect(seller.revisions[0].costTotal).toBeUndefined();
    expect(seller.revisions[0].items[0].cost).toBeUndefined();
    const owner = await get(["quotations.*"]);
    expect(owner.revisions[0]).toMatchObject({ costTotal: 80000, margin: 40000 });
  });
});
