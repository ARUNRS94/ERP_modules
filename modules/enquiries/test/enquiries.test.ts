import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCustomers, manifest as customersManifest } from "@erp/customers";
import { createEnquiries, enquiryNumberFromLead, enquiryRoutes, manifest, type QuotationHooks } from "@erp/enquiries";
import { createLeads, manifest as leadsManifest } from "@erp/leads";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

async function setup(hooks?: QuotationHooks) {
  const pool = await testDb([core, customersManifest, leadsManifest, manifest]);
  const customers = createCustomers({ db: pool });
  const leads = createLeads({ db: pool });
  const enquiries = createEnquiries({ db: pool, leads: leads.enquiryLink(), customers: customers.directory(), quotations: hooks });
  const lead = await leads.create(ctx, { name: "Meera & Arjun", phone: "9800000001" });
  return { pool, customers, leads, enquiries, lead };
}

const reception = { type: "Reception", aspects: ["Stage", "Flowers", "Light"], eventDate: "2027-02-14", venue: "Leela Palace", guests: "400", budget: 800000, seriousness: "S75" as const };

describe("enquiries", () => {
  test("numbers follow the lead", () => {
    expect(enquiryNumberFromLead("L-00001", 1)).toBe("E-00001-1");
    expect(enquiryNumberFromLead("PR-L-500", 2)).toBe("PR-E-500-2");
    expect(enquiryNumberFromLead("LEAD7", 1)).toBe("LEAD7-1");
  });

  test("a lead's enquiries are numbered from it, and the lead is qualified", async () => {
    const { leads, enquiries, lead } = await setup();
    const e1 = await enquiries.create(ctx, { leadId: lead.id, ...reception });
    const e2 = await enquiries.create(ctx, { leadId: lead.id, type: "Mehendi", eventDate: "2027-02-12" });
    expect(e1).toMatchObject({ enquiryNo: "E-00001-1", idx: 1, clientName: "Meera & Arjun", status: "ongoing", aspects: ["Stage", "Flowers", "Light"], budget: 800000 });
    expect(e2).toMatchObject({ enquiryNo: "E-00001-2", idx: 2 });
    expect((await leads.get(ctx, lead.id)).status).toBe("qualified");
    expect((await enquiries.get(ctx, e1.id)).siblings).toEqual([{ id: e2.id, enquiryNo: "E-00001-2", type: "Mehendi", status: "ongoing" }]);
    expect(await enquiries.list(ctx, { search: "leela" })).toHaveLength(1);
    expect(await enquiries.list(otherCtx)).toHaveLength(0);
  });

  test("without a lead it needs a customer and gets its own number", async () => {
    const { customers, enquiries } = await setup();
    await rejects(enquiries.create(ctx, { type: "Reception" }), /lead or the customer/);
    const c = await customers.create(ctx, { name: "Hotel Grand" });
    const e = await enquiries.create(ctx, { customerId: c.id, type: "Corporate" });
    expect(e).toMatchObject({ enquiryNo: "ENQ-00001", leadId: null, customerId: c.id, clientName: "Hotel Grand" });
  });

  test("losing every enquiry loses the lead; re-opening brings it back", async () => {
    const closed: string[] = [];
    const { leads, enquiries, lead } = await setup({ closed: async (_q, _ctx, id) => void closed.push(id) });
    const e1 = await enquiries.create(ctx, { leadId: lead.id, ...reception });
    const e2 = await enquiries.create(ctx, { leadId: lead.id, type: "Mehendi" });
    await rejects(enquiries.markLost(ctx, e1.id, { reason: " " }), /Give a reason/);
    const lost = await enquiries.markLost(ctx, e1.id, { reason: "Budget", remarks: "Went with a cheaper decorator" });
    expect(lost).toMatchObject({ status: "lost", lostReason: "Budget", lostRemarks: "Went with a cheaper decorator" });
    expect(closed).toEqual([e1.id]);
    expect((await leads.get(ctx, lead.id)).status).toBe("qualified");

    await enquiries.cancel(ctx, e2.id, { reason: "Event called off" });
    expect((await leads.get(ctx, lead.id)).status).toBe("lost");
    await rejects(enquiries.update(ctx, e2.id, { type: "Mehendi" }), /re-open it/);

    await enquiries.reopen(ctx, e1.id);
    expect((await enquiries.get(ctx, e1.id))).toMatchObject({ status: "ongoing", lostReason: null });
    expect((await leads.get(ctx, lead.id)).status).toBe("qualified");
    await rejects(enquiries.reopen(ctx, e1.id), /only lost, cancelled or on-hold/);
  });

  test("quoted, held and converted through the link", async () => {
    const { pool, leads, enquiries, lead } = await setup();
    const e = await enquiries.create(ctx, { leadId: lead.id, ...reception });
    const link = enquiries.link();
    await link.quoted(pool, ctx, e.id);
    expect((await enquiries.get(ctx, e.id)).status).toBe("quoted");
    await enquiries.hold(ctx, e.id);
    await link.converted(pool, ctx, e.id);
    expect((await enquiries.get(ctx, e.id)).status).toBe("converted");
    expect((await leads.get(ctx, lead.id)).status).toBe("won");
    await rejects(enquiries.markLost(ctx, e.id, { reason: "Budget" }), /already an order/);
    await rejects(enquiries.update(ctx, e.id, { leadId: "someone-else", type: "Reception" }), /re-open it/);
  });

  test("an enquiry can't move to another lead", async () => {
    const { leads, enquiries, lead } = await setup();
    const other = await leads.create(ctx, { name: "Priya" });
    const e = await enquiries.create(ctx, { leadId: lead.id, ...reception });
    await rejects(enquiries.update(ctx, e.id, { leadId: other.id, type: "Reception" }), /another lead/);
    const updated = await enquiries.update(ctx, e.id, { type: "Reception", seriousness: "S100", venue: "ITC Grand Chola" });
    expect(updated).toMatchObject({ enquiryNo: "E-00001-1", leadId: lead.id, seriousness: "S100", venue: "ITC Grand Chola" });
  });

  test("summary by type and seriousness", async () => {
    const { enquiries, lead } = await setup();
    const a = await enquiries.create(ctx, { leadId: lead.id, ...reception });
    await enquiries.create(ctx, { leadId: lead.id, type: "Reception", seriousness: "S25" });
    await enquiries.create(ctx, { leadId: lead.id, type: "Mehendi", seriousness: "S50" });
    await enquiries.markLost(ctx, a.id, { reason: "Date clash" });
    const s = await enquiries.summary(ctx);
    expect(s.total).toBe(3);
    expect(s.byType[0]).toMatchObject({ type: "Reception", total: 2, open: 1, lost: 1, lostPct: 50, conversionPct: 0 });
    expect(s.openBySeriousness).toMatchObject({ S25: 1, S50: 1, S75: 0, S100: 0 });
  });

  test("routes", () => {
    const { routes } = enquiryRoutes({} as never);
    expect(routes.map((r) => `${r.method} ${r.path}`)).toContain("POST :id/reopen");
    expect(routes.find((r) => r.path === ":id/reopen")!.permission).toBe("enquiries.reopen");
  });
});
