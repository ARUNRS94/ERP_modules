"use client";

import { useState } from "react";
import { workspaceHeaders } from "./_lib/client";
import Link from "next/link";

interface Step {
  kind: string;
  no: string;
  detail: string;
}

interface Result {
  sell: Step[];
  buy: Step[];
  records: { label: string; path: string }[];
  ms: number;
}

/** What the chain looks like before anyone runs it: the numbers a new company's first documents get. */
const SAMPLE: Result = {
  sell: [
    { kind: "Lead", no: "L-00001", detail: "Meera Interiors, from Instagram" },
    { kind: "Enquiry", no: "E-00001-1", detail: "2 wardrobes, numbered from the lead" },
    { kind: "Quotation", no: "Rev 0", detail: "₹59,000 sent" },
    { kind: "Revision", no: "Rev 1", detail: "₹53,100 after ₹5,000 off, accepted" },
    { kind: "Sales order", no: "SO-00001", detail: "Made from E-00001-1 Rev 1" },
    { kind: "Receipt", no: "RCPT-00001", detail: "₹20,000 advance by UPI" },
    { kind: "Invoice", no: "INV-00001", detail: "CGST ₹4,050 + SGST ₹4,050, ₹33,100 still due" },
  ],
  buy: [
    { kind: "Purchase order", no: "PO-00001", detail: "10 plywood sheets, ₹25,960 with IGST" },
    { kind: "Goods receipt", no: "GRN-00001", detail: "10 arrived, 1 damaged" },
    { kind: "In stock", no: "9 sheets", detail: "Damaged sheets stay out of stock" },
    { kind: "Payout", no: "PAY-00001", detail: "₹15,000 to Plywood House" },
  ],
  records: [],
  ms: 0,
};

function Slips({ steps, fresh, label }: { steps: Step[]; fresh: boolean; label: string }) {
  return (
    <ol className="slips" aria-label={label}>
      {steps.map((s, i) => (
        <li key={`${s.kind}-${s.no}`} className={fresh ? "slip fresh" : "slip"} style={{ ["--i" as string]: i }}>
          <span className="kind">{s.kind}</span>
          <span className="docno">{s.no}</span>
          <span className="detail">{s.detail}</span>
        </li>
      ))}
    </ol>
  );
}

export function Chain() {
  const [result, setResult] = useState<Result>(SAMPLE);
  const [runs, setRuns] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/demo", { method: "POST", headers: workspaceHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
      setResult(data);
      setRuns((n) => n + 1);
    } catch (e) {
      setError(`The demo didn't run: ${(e as Error).message} Try again.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="chains" aria-live="polite">
        <section className="chain sell">
          <h2>A sale, from enquiry to invoice</h2>
          <Slips steps={result.sell} fresh={runs > 0} label="Documents made by the sale" key={`sell-${runs}`} />
        </section>
        <section className="chain buy">
          <h2>A purchase, from PO to payout</h2>
          <Slips steps={result.buy} fresh={runs > 0} label="Documents made by the purchase" key={`buy-${runs}`} />
        </section>
      </div>
      <div className="run">
        <button className="button" onClick={run} disabled={busy}>
          {busy ? "Running…" : runs ? "Run it again" : "Run it live"}
        </button>
        <p>
          {runs
            ? `The server made these ${[...result.sell, ...result.buy].filter((s) => /-\d|^Rev \d/.test(s.no)).length} documents in ${result.ms} ms. Each run issues the next numbers.`
            : "Runs both through the real modules on the server, with GST, stock and payment checks."}
        </p>
      </div>
      {error && <p className="error">{error}</p>}
      {result.records.length > 0 && (
        <p className="records">
          <span className="muted">Open in the API console:</span>
          {result.records.map((r) => (
            <Link key={r.path} href={`/playground?method=GET&path=${encodeURIComponent(r.path)}`}>
              {r.label}
            </Link>
          ))}
        </p>
      )}
    </>
  );
}
