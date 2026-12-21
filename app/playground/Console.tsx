"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWorkspace, workspaceHeaders } from "../_lib/client";

interface RouteInfo {
  method: string;
  path: string;
  permission: string | null;
}

interface Group {
  name: string;
  title: string;
  routes: RouteInfo[];
}

interface Reply {
  status: number;
  ms: number;
  body: string;
}

/** Ids from the sample data, substituted for these placeholders in paths and bodies. */
type Ids = Record<"customer" | "vendor" | "order" | "invoice" | "po" | "quotation", string>;

/** Bodies that work as they are (after the sample data is made) for the common writes. */
const SAMPLES: Record<string, unknown> = {
  "POST /api/erp/customers": { name: "Ravi Traders", state: "Karnataka", mobile: "9845000000", paymentTermsDays: 15 },
  "POST /api/erp/vendors": { name: "Sri Balaji Hardware", state: "Tamil Nadu", upiId: "balaji@upi" },
  "POST /api/erp/leads": { name: "Anand Kumar", phone: "9840011122", source: "Instagram", expectedValue: 180000 },
  "POST /api/erp/enquiries": { customerId: "{customer}", type: "Kitchen", aspects: ["Cabinets", "Countertop"], budget: 250000, seriousness: "S50" },
  "POST /api/erp/sales-orders": { customerId: "{customer}", lines: [{ name: "Study table", quantity: 1, unitPrice: 14000, taxRate: 18 }] },
  "POST /api/erp/invoicing/direct": { customerId: "{customer}", lines: [{ name: "Design fee", quantity: 1, unitPrice: 10000, taxRate: 18 }] },
  "POST /api/erp/invoicing": { sourceType: "sales-order", sourceId: "{order}" },
  "POST /api/erp/payments/receipts": { against: { type: "invoice", id: "{invoice}" }, amount: 5000, mode: "cash" },
  "POST /api/erp/purchasing/orders": { vendorId: "{vendor}", lines: [{ itemId: "hinge", name: "Soft-close hinge", quantity: 40, unitPrice: 180, taxRate: 18 }] },
  "POST /api/erp/expenses": { payeeName: "Auto fare", lines: [{ description: "Site visit", rate: 350 }] },
  "POST /api/erp/inventory/receive": { itemId: "hinge", quantity: 20, unitCost: 175 },
  "POST /api/erp/inventory/issue": { itemId: "ply-18mm", quantity: 2, reason: "For site" },
  "POST /api/erp/indents": { requesterUnitName: "Site 4", lines: [{ itemId: "ply-18mm", name: "Plywood 18 mm", uom: "sheet", requestedQty: 3 }] },
  "POST /api/erp/projects": { name: "Meera flat interiors", customerId: "{customer}", budget: 300000, status: "active" },
  "POST /api/erp/purchasing/orders/:id/cancel": { reason: "Ordered by mistake" },
  "POST /api/erp/invoicing/:id/cancel": { reason: "Wrong address" },
  "POST /api/erp/auth/users": { email: "ravi@example.com", name: "Ravi", password: "first-pass1" },
  "POST /api/erp/auth/login": { email: "ravi@example.com", password: "first-pass1" },
  "POST /api/erp/logs": { level: "error", source: "browser", message: "Chart failed to draw" },
  "PUT /api/erp/settings": { "company.name": "Meera Interiors", "company.gstin": "33AABCM1234F1Z5" },
  "PUT /api/erp/settings/mine": { "person.pageSize": 50 },
  "PUT /api/erp/dashboard/layout": { tiles: ["invoicing.receivable", "sales-orders.active"] },
};

const PLACEHOLDER = /\{(customer|vendor|order|invoice|po|quotation)\}/g;

const bodyFor = (method: string, path: string) => {
  if (method === "GET" || method === "DELETE") return "";
  const sample = SAMPLES[`${method} ${path}`];
  return JSON.stringify(sample ?? {}, null, 2);
};

export function Console({ groups }: { groups: Group[] }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState("");
  const [method, setMethod] = useState(params.get("method") ?? "GET");
  const [path, setPath] = useState(params.get("path") ?? "/api/erp/sales-orders");
  const [body, setBody] = useState(() => bodyFor(params.get("method") ?? "GET", params.get("path") ?? ""));
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  const [ids, setIds] = useState<Partial<Ids>>({});
  const [seeding, setSeeding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { workspace, fresh } = useWorkspace();

  // Following a "Try" link from a module page.
  useEffect(() => {
    const m = params.get("method");
    const p = params.get("path");
    if (m && p) {
      setMethod(m);
      setPath(p);
      setBody(bodyFor(m, p));
    }
  }, [params]);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return groups
      .map((g) => ({ ...g, routes: g.routes.filter((r) => !f || `${r.method} ${r.path} ${g.title}`.toLowerCase().includes(f)) }))
      .filter((g) => g.routes.length);
  }, [groups, filter]);

  const fill = (text: string) => text.replace(PLACEHOLDER, (all, key: keyof Ids) => ids[key] ?? all);

  function pick(r: RouteInfo) {
    setMethod(r.method);
    setPath(r.path);
    setBody(bodyFor(r.method, r.path));
    setReply(null);
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const url = fill(path);
    if (url.includes("/:")) {
      setReply({ status: 0, ms: 0, body: "Replace each :name in the path with a real id (make the sample data to get some)." });
      return;
    }
    const hasBody = method !== "GET" && method !== "DELETE";
    let payload: string | undefined;
    if (hasBody) {
      payload = fill(body.trim() || "{}");
      try {
        JSON.parse(payload);
      } catch {
        setReply({ status: 0, ms: 0, body: "The body isn't valid JSON. Check for a missing comma or quote." });
        return;
      }
    }
    setBusy(true);
    const started = performance.now();
    try {
      const res = await fetch(url, { method, headers: { ...workspaceHeaders(), ...(hasBody ? { "content-type": "application/json" } : {}) }, body: payload });
      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      setReply({ status: res.status, ms: Math.round(performance.now() - started), body: pretty });
    } catch (e) {
      setReply({ status: 0, ms: 0, body: `The request didn't reach the server: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  async function seed() {
    setSeeding(true);
    setNote(null);
    try {
      const res = await fetch("/api/demo", { method: "POST", headers: workspaceHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const find = (prefix: string) => data.records.find((r: { label: string }) => r.label.startsWith(prefix))?.id as string | undefined;
      const vendorRes = await fetch("/api/erp/vendors?search=Plywood", { headers: workspaceHeaders() });
      const vendors = await vendorRes.json();
      setIds({ customer: find("Customer"), order: find("Order"), invoice: find("Invoice"), po: find("PO"), quotation: find("Quotation"), vendor: vendors[0]?.id });
      setNote(`Made ${[...data.sell, ...data.buy].filter((s: { no: string }) => /\d{4}/.test(s.no)).map((s: { no: string }) => s.no).join(", ")}. Sample bodies now use these records.`);
    } catch (e) {
      setNote(`The sample data wasn't made: ${(e as Error).message}`);
    } finally {
      setSeeding(false);
    }
  }

  const known = Object.entries(ids).filter(([, v]) => v) as [keyof Ids, string][];

  return (
    <div className="play">
      <nav className="picker" aria-label="API routes">
        <input type="search" placeholder="Find a route" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a route" />
        <div className="picker-list">
          {shown.map((g) => (
            <div key={g.name}>
              <h3>{g.title}</h3>
              {g.routes.map((r) => (
                <button key={`${r.method} ${r.path}`} type="button" onClick={() => pick(r)} aria-current={r.method === method && r.path === path}>
                  <span className={`method ${r.method}`}>{r.method}</span>
                  <span>{r.path.replace(`/api/erp/${g.name}`, "") || "/"}</span>
                </button>
              ))}
            </div>
          ))}
          {!shown.length && <p className="hint">No route matches “{filter}”.</p>}
        </div>
      </nav>

      <div className="request">
        <div className="run">
          <button type="button" className="button quiet" onClick={seed} disabled={seeding}>
            {seeding ? "Making sample data…" : "Make the sample sale and purchase"}
          </button>
          {note && <p>{note}</p>}
          <p className="workspace">
            Your test data: <code>{workspace ?? "…"}</code>{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                fresh();
                setIds({});
                setNote(null);
              }}
            >
              Start with empty data
            </button>
          </p>
        </div>
        {known.length > 0 && (
          <p className="hint">
            In paths and bodies, {known.map(([k]) => `{${k}}`).join(", ")} stand for the sample records. For example: <code>/api/erp/sales-orders/{"{order}"}</code>.
          </p>
        )}

        <form onSubmit={send} className="request">
          <div className="line">
            <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">
              {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Path" spellCheck={false} />
            <button className="button" disabled={busy}>
              {busy ? "Sending…" : "Send"}
            </button>
          </div>
          {method !== "GET" && method !== "DELETE" && (
            <label>
              JSON body
              <textarea value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
            </label>
          )}
        </form>

        {reply ? (
          <section className="response" aria-live="polite" aria-label="Response">
            <header>
              {reply.status > 0 && <span className={`status ${reply.status < 400 ? "good" : "bad"}`}>{reply.status}</span>}
              {reply.ms > 0 && <span className="muted">{reply.ms} ms</span>}
            </header>
            <pre>{reply.body}</pre>
          </section>
        ) : (
          <p className="hint">Pick a route on the left, or type a path, then send it. Errors come back as the message a person using the app would see.</p>
        )}
      </div>
    </div>
  );
}
