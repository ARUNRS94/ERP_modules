/**
 * Dashboard tiles for the modules in this repo. The dashboard module knows none of them: each tile
 * asks one module's service for a figure. Use these, drop some, or write your own the same way.
 */
import type { Tile } from "@erp/dashboard";
import type { Enquiries } from "@erp/enquiries";
import type { Expenses } from "@erp/expenses";
import type { Inventory } from "@erp/inventory";
import type { Invoicing } from "@erp/invoicing";
import type { Leads } from "@erp/leads";
import type { Purchasing } from "@erp/purchasing";
import type { SalesOrders } from "@erp/sales-orders";

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Orders still being worked on (not delivered, closed or cancelled). */
const ACTIVE_ORDERS = ["order_received", "advance_pending", "confirmed", "in_production", "production_done", "ready_for_dispatch"] as const;

export function erpTiles(s: { leads: Leads; enquiries: Enquiries; orders: SalesOrders; invoicing: Invoicing; purchasing: Purchasing; expenses: Expenses; inventory: Inventory }): Tile[] {
  return [
    {
      key: "leads.open",
      label: "Open leads",
      description: "Leads not yet won or lost.",
      module: "leads",
      permission: "leads.view",
      async read(ctx, range) {
        const f = await s.leads.funnel(ctx, { from: range.from ?? undefined, to: range.to ?? undefined });
        const open = Object.entries(f.byStatus).filter(([k]) => k !== "won" && k !== "lost").reduce((n, [, v]) => n + v, 0);
        return { value: open, hint: f.openValue ? `${inr(f.openValue)} expected` : null };
      },
    },
    {
      key: "leads.winRate",
      label: "Lead win rate",
      description: "Won leads out of those won or lost.",
      module: "leads",
      permission: "leads.view",
      async read(ctx, range) {
        const f = await s.leads.funnel(ctx, { from: range.from ?? undefined, to: range.to ?? undefined });
        return { value: f.winRate, unit: "percent", hint: `${f.byStatus.won} won, ${f.byStatus.lost} lost`, tone: f.winRate === null ? "neutral" : f.winRate >= 30 ? "good" : "warn" };
      },
    },
    {
      key: "enquiries.open",
      label: "Open enquiries",
      description: "Enquiries ongoing, quoted or on hold.",
      module: "enquiries",
      permission: "enquiries.view",
      async read(ctx, range) {
        const e = await s.enquiries.summary(ctx, { from: range.from ?? undefined, to: range.to ?? undefined });
        const open = e.byType.reduce((n, t) => n + t.open, 0);
        const sure = e.openBySeriousness.S100 + e.openBySeriousness.S75;
        return { value: open, hint: sure ? `${sure} likely to go ahead (S75+)` : null };
      },
    },
    {
      key: "sales-orders.active",
      label: "Orders in progress",
      description: "Orders not yet delivered, closed or cancelled.",
      module: "sales-orders",
      permission: "sales-orders.view",
      async read(ctx) {
        let count = 0;
        let value = 0;
        for (const status of ACTIVE_ORDERS) {
          const list = await s.orders.list(ctx, { status, limit: 500 });
          count += list.length;
          value += list.reduce((a, o) => a + o.grandTotal, 0);
        }
        return { value: count, hint: count ? `${inr(value)} of work` : null };
      },
    },
    {
      key: "invoicing.receivable",
      label: "Money to collect",
      description: "Unpaid balance on issued invoices.",
      module: "invoicing",
      permission: "invoicing.view",
      async read(ctx, range) {
        const a = await s.invoicing.aging(ctx, range.asOf);
        const overdue = a.total - (a.buckets.current ?? 0);
        return { value: a.total, unit: "money", hint: overdue > 0 ? `${inr(overdue)} overdue` : a.total ? "Nothing overdue" : null, tone: overdue > 0 ? "warn" : "good" };
      },
    },
    {
      key: "purchasing.payable",
      label: "Owed to vendors",
      description: "What approved purchase orders still need paying.",
      module: "purchasing",
      permission: "purchasing.view",
      async read(ctx) {
        const v = await s.purchasing.vendorBalances(ctx);
        const owed = v.reduce((a, r) => a + Math.max(r.outstanding, 0), 0);
        const vendors = v.filter((r) => r.outstanding > 0).length;
        return { value: owed, unit: "money", hint: vendors ? plural(vendors, "vendor") : null };
      },
    },
    {
      key: "expenses.pending",
      label: "Expenses waiting for approval",
      module: "expenses",
      permission: "expenses.view",
      async read(ctx, range) {
        const e = await s.expenses.summary(ctx, { from: range.from ?? undefined, to: range.to ?? undefined });
        return { value: e.pending.count, hint: e.pending.count ? inr(e.pending.total) : null, tone: e.pending.count ? "warn" : "neutral" };
      },
    },
    {
      key: "inventory.low",
      label: "Items running low",
      description: "Items at or below their reorder level.",
      module: "inventory",
      permission: "inventory.view",
      async read(ctx) {
        const low = await s.inventory.lowStock(ctx);
        return { value: low.length, tone: low.length ? "bad" : "good", hint: low[0]?.item ? `Lowest: ${low[0].item.name}` : null };
      },
    },
    {
      key: "inventory.value",
      label: "Stock value",
      description: "Stock on hand at moving average cost.",
      module: "inventory",
      permission: "inventory.view",
      async read(ctx) {
        const v = await s.inventory.valuation(ctx);
        return { value: v.total, unit: "money", hint: v.locations.length ? plural(v.locations.length, "location") : null };
      },
    },
  ];
}
