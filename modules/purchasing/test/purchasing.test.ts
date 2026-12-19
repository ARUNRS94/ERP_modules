import { describe, expect, test } from "vitest";
import { manifest as core } from "@erp/core";
import { createCatalog, manifest as catalogManifest } from "@erp/catalog";
import { createPayments, manifest as paymentsManifest } from "@erp/payments";
import { createPurchasing, manifest } from "@erp/purchasing";
import { createVendors, manifest as vendorsManifest } from "@erp/vendors";
import { ctx, rejects, testDb } from "../../../test/db";

async function setup(opts: { autoApproveUpTo?: number; noSelfApproval?: boolean } = {}) {
  const pool = await testDb([core, vendorsManifest, catalogManifest, paymentsManifest, manifest]);
  const vendors = createVendors({ db: pool });
  const catalog = createCatalog({ db: pool });
  const received: string[] = [];
  let payments!: ReturnType<typeof createPayments>;
  const purchasing = createPurchasing({
    db: pool,
    vendors: vendors.directory(),
    categories: catalog.categoryDirectory(),
    paid: { paidAgainst: (...a) => payments.paidLookup().paidAgainst(...a) },
    company: () => ({ state: "Tamil Nadu" }),
    stock: {
      async receive(_q, _ctx, move) {
        received.push(`${move.itemId}:${move.quantity}@${move.unitCost}`);
      },
      async issue() {
        throw new Error("not used");
      },
      async available() {
        return new Map();
      },
    },
    ...opts,
  });
  payments = createPayments({ db: pool, documents: { "purchase-order": { direction: "out", source: purchasing.payable() } } });
  const vendor = await vendors.create(ctx, { name: "Steel Traders", state: "Karnataka" });
  return { pool, vendors, catalog, purchasing, payments, vendor, received };
}

describe("purchasing", () => {
  test("approval, references, receipts with damage, stock and payments", async () => {
    const { pool, catalog, purchasing, payments, vendor, received } = await setup();
    const site = await catalog.categories.create(ctx, { name: "Site material", requiresReference: true });
    const input = {
      vendorId: vendor.id,
      categoryId: site.id,
      projectId: "proj-1",
      costHead: "Civil",
      lines: [
        { itemId: "steel", name: "TMT bar", uom: "kg", quantity: 100, unitPrice: 60, taxRate: 18 },
        { name: "Transport", quantity: 1, unitPrice: 1000 },
      ],
    };
    await rejects(purchasing.create(ctx, input), /need a reference/);
    const po = await purchasing.create(ctx, { ...input, reference: "Villa 7" });
    expect(po).toMatchObject({ poNo: "PO-00001", status: "draft", isInterState: true, taxableTotal: 7000, igstTotal: 1080, grandTotal: 8080 });

    await rejects(payments.record(ctx, { direction: "out", against: { type: "purchase-order", id: po.id }, amount: 100, mode: "upi" }), /must be approved/);
    expect((await purchasing.submit(ctx, po.id)).status).toBe("pending_approval");
    await rejects(purchasing.receive(ctx, po.id, { lines: [{ orderLineId: "x", receivedQty: 1 }] }), /pending approval/);
    await purchasing.sendBack(ctx, po.id, "Add transport");
    await purchasing.update(ctx, po.id, { ...input, reference: "Villa 7" });
    await purchasing.submit(ctx, po.id);
    await purchasing.approve(ctx, po.id);
    await rejects(purchasing.update(ctx, po.id, { ...input, reference: "x" }), /only drafts/);

    const { lines } = await purchasing.get(ctx, po.id);
    const steel = lines[0]!.id;
    const transport = lines[1]!.id;
    await rejects(purchasing.receive(ctx, po.id, { lines: [{ orderLineId: steel, receivedQty: 120 }] }), /Only 100 kg/);
    const grn = await purchasing.receive(ctx, po.id, { vendorInvoiceNo: "ST/77", lines: [{ orderLineId: steel, receivedQty: 60, damagedQty: 5 }] });
    expect(grn).toMatchObject({ grnNo: "GRN-00001", orderStatus: "partially_received" });
    expect(received).toEqual(["steel:55@60"]);

    await payments.record(ctx, { direction: "out", against: { type: "purchase-order", id: po.id }, amount: 3000, mode: "bank_transfer" });
    await rejects(purchasing.cancel(ctx, po.id, "Vendor delayed"), /Void them/);

    const done = await purchasing.receive(ctx, po.id, { lines: [{ orderLineId: steel, receivedQty: 40 }, { orderLineId: transport, receivedQty: 1 }] });
    expect(done.orderStatus).toBe("received");
    const full = await purchasing.get(ctx, po.id);
    expect(full.lines[0]).toMatchObject({ receivedQty: 100, damagedQty: 5, acceptedQty: 95, pendingQty: 0 });
    expect(full).toMatchObject({ paid: 3000, outstanding: 5080 });

    expect(await purchasing.vendorBalances(ctx)).toEqual([{ vendorId: vendor.id, vendorName: "Steel Traders", orders: 1, ordered: 8080, paid: 3000, outstanding: 5080 }]);
    const costs = await purchasing.projectCosts().costs(pool, "acme", ["proj-1"]);
    expect(costs).toMatchObject([{ projectId: "proj-1", costHead: "Civil", kind: "commitment", amount: 7000, ref: "PO-00001" }]);
  });

  test("auto-approval, self-approval rule, short close and cancel", async () => {
    const { purchasing, vendor } = await setup({ autoApproveUpTo: 500, noSelfApproval: true });
    const small = await purchasing.create(ctx, { vendorId: vendor.id, lines: [{ name: "Gloves", quantity: 10, unitPrice: 40 }] });
    expect((await purchasing.submit(ctx, small.id)).status).toBe("approved");

    const big = await purchasing.create(ctx, { vendorId: vendor.id, lines: [{ itemId: "cement", name: "Cement", quantity: 10, unitPrice: 400 }] });
    await purchasing.submit(ctx, big.id);
    await rejects(purchasing.approve(ctx, big.id), /Someone else/);
    await purchasing.approve({ ...ctx, actor: "manager@acme.test" }, big.id);
    await purchasing.markSent(ctx, big.id);
    const line = (await purchasing.get(ctx, big.id)).lines[0]!.id;
    await purchasing.receive(ctx, big.id, { lines: [{ orderLineId: line, receivedQty: 4 }] });
    await rejects(purchasing.cancel(ctx, big.id, "x"), /short-close/);
    await rejects(purchasing.close(ctx, big.id), /Say why/);
    expect((await purchasing.close(ctx, big.id, "Vendor out of stock")).status).toBe("closed");
    expect((await purchasing.vendorBalances(ctx))[0]).toMatchObject({ orders: 2, ordered: 2000 });

    const copy = await purchasing.duplicate(ctx, small.id);
    expect(copy).toMatchObject({ poNo: "PO-00003", status: "draft", grandTotal: 400 });
    expect((await purchasing.cancel(ctx, copy.id, "Not needed")).status).toBe("cancelled");
  });
});

