"use client";

import { useState, type ReactNode } from "react";
import { Accordion, Button, Card, CountUp, DataTable, Drawer, EmptyState, Field, Illustration, inr, Look, LOOKS, Modal, Pill, Progress, Pulse, Skeleton, Stamp, Steps, Switch, Tabs, Tick, Timeline, Toaster, Tooltip, useToast, type Art, type LookName } from "@erp/ui";
import { KINDS, PIECES, type Kind, type Piece } from "@erp/ui/gallery";
import { MicroDemo } from "./Micro";

const FLOW = [
  { key: "draft", label: "Draft" },
  { key: "approved", label: "Approved" },
  { key: "paid", label: "Paid" },
];

const ORDERS = [
  { id: "1", number: "SO-0041", customer: "Meera Interiors", total: 35400, status: "confirmed" },
  { id: "2", number: "SO-0042", customer: "Ravi Traders", total: 11800, status: "pending" },
  { id: "3", number: "SO-0043", customer: "Anand Kumar", total: 4720, status: "delivered" },
];

/** A live example of each piece. `n` changes when someone presses "Play again", re-running its motion. */
function Demo({ piece, n }: { piece: Piece; n: number }): ReactNode {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("runs");
  const [step, setStep] = useState(0);
  const [value, setValue] = useState(48250);
  const [flash, setFlash] = useState(new Set<string>());
  const [on, setOn] = useState(true);
  if (piece.kind === "interaction") return <MicroDemo id={piece.key} />;
  if (piece.kind === "look") {
    return (
      <Look name={piece.key.replace("look-", "") as LookName} className="kit-look">
        <Card>
          <span className="kit-look-label">Due this week</span>
          <strong className="kit-big">{inr(148250)}</strong>
          <span className="kit-row">
            <Pill status="pending" /> <Pill status="paid" /> <Pill status="overdue" />
          </span>
        </Card>
        <Field label="Customer">{(id) => <input id={id} className="ui-input" defaultValue="Meera Interiors" />}</Field>
        <Switch checked={on} onChange={setOn} label="Email the invoice" />
        <div className="kit-row">
          <Button>Send invoice</Button>
          <Button variant="secondary">Save draft</Button>
          <Button variant="danger">Cancel</Button>
        </div>
      </Look>
    );
  }
  switch (piece.key) {
    case "button":
      return (
        <div className="kit-row">
          <Button>Save order</Button>
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger">Cancel invoice</Button>
          <Button variant="ghost">More</Button>
          <Button busy>Saving</Button>
        </div>
      );
    case "pill":
      return (
        <div className="kit-row" key={n}>
          {["draft", "pending", "confirmed", "approved", "on_notice", "overdue", "cancelled"].map((s) => (
            <Pill key={s} status={s} />
          ))}
        </div>
      );
    case "steps":
    case "pillchange":
      return (
        <div className="kit-stack">
          <Steps steps={FLOW} current={FLOW[step % 3]!.key} />
          <div className="kit-row">
            <Pill key={step} status={FLOW[step % 3]!.key} />
            <Button size="small" variant="secondary" onClick={() => setStep(step + 1)}>
              Move it on
            </Button>
          </div>
        </div>
      );
    case "table":
    case "flash":
      return (
        <div className="kit-stack">
          <DataTable
            caption="Orders"
            rows={ORDERS}
            flash={flash}
            onOpen={(r) => toast(`Open ${r.number}`)}
            columns={[
              { key: "number", label: "Order" },
              { key: "customer", label: "Customer" },
              { key: "total", label: "Total", num: true, render: (r) => inr(r.total) },
              { key: "status", label: "Status", render: (r) => <Pill status={r.status} /> },
            ]}
          />
          <div>
            <Button size="small" variant="secondary" onClick={() => setFlash(new Set([String(1 + (Date.now() % 3))]))}>
              Change a row
            </Button>
          </div>
        </div>
      );
    case "field":
    case "shake":
      return (
        <div className="ui-form" key={n}>
          <Field label="GSTIN" hint="15 characters, starting with your state code">
            {(id) => <input id={id} className="ui-input" defaultValue="33AABCM1234F1Z5" />}
          </Field>
          <Field label="Amount" error={piece.key === "shake" || n > 0 ? "Only ₹6,800 is still due." : null}>
            {(id) => <input id={id} className="ui-input" defaultValue="10000" inputMode="decimal" />}
          </Field>
        </div>
      );
    case "tabs":
    case "underline":
    case "view":
      return (
        <div className="kit-stack">
          <Tabs label="Payroll" value={tab} onChange={setTab} tabs={[{ key: "runs", label: "Salary runs" }, { key: "leave", label: "Leave" }, { key: "attendance", label: "Attendance" }]} />
          <div key={tab} className="ui-enter--right kit-pane">
            {tab === "runs" ? "November: 12 people, ₹3,48,200 take-home." : tab === "leave" ? "2 requests waiting." : "Marked for 18 of 22 days."}
          </div>
        </div>
      );
    case "modal":
    case "rise":
      return (
        <>
          <Button onClick={() => setOpen(true)}>Reject request</Button>
          <Modal
            open={open}
            onClose={() => setOpen(false)}
            title="Reject PO-0012"
            footer={
              <>
                <Button variant="ghost" onClick={() => setOpen(false)}>
                  Never mind
                </Button>
                <Button variant="danger" onClick={() => setOpen(false)}>
                  Reject
                </Button>
              </>
            }
          >
            <Field label="Why?">{(id) => <textarea id={id} className="ui-input" defaultValue="We have 2,000 cups left." />}</Field>
          </Modal>
        </>
      );
    case "drawer":
    case "slide":
      return (
        <>
          <Button onClick={() => setOpen(true)}>Open SO-0041</Button>
          <Drawer open={open} onClose={() => setOpen(false)} title="SO-0041">
            <Steps steps={[{ key: "received", label: "Received" }, { key: "confirmed", label: "Confirmed" }, { key: "delivered", label: "Delivered" }]} current="confirmed" />
            <p>Meera Interiors · 2 baby cribs · {inr(35400)}</p>
          </Drawer>
        </>
      );
    case "toast":
      return (
        <div className="kit-row">
          <Button onClick={() => toast("Invoice INV-0042 saved", "good")}>Say it worked</Button>
          <Button variant="danger" onClick={() => toast("Only ₹6,800 is still due.", "bad")}>
            Say it was refused
          </Button>
        </div>
      );
    case "card":
      return (
        <Card copies>
          <strong className="docno">INV-0042</strong>
          <p>Meera Interiors · {inr(17700)}</p>
        </Card>
      );
    case "empty":
      return <EmptyState art="box" title="No bins yet" action={<Button size="small">Add a bin</Button>}>Add the racks and shelves first.</EmptyState>;
    case "skeleton":
    case "shimmer":
      return <Skeleton lines={4} />;
    case "progress":
      return (
        <div className="kit-stack" key={n}>
          <Progress label="Importing" value={(n * 23 + 40) % 100} />
          <Progress label="Working" />
        </div>
      );
    case "accordion":
    case "grow":
      return (
        <div>
          <Accordion title="How PF is worked out">12% of basic pay, on basic up to ₹15,000. The company pays the same again.</Accordion>
          <Accordion title="When ESI applies">When monthly gross is ₹21,000 or less: 0.75% from the employee, 3.25% from the company.</Accordion>
        </div>
      );
    case "timeline":
      return <Timeline items={[{ title: "Asked by Ravi", meta: "22 Dec, 10:02" }, { title: "Approved by Accounts", meta: "22 Dec, 10:40" }, { title: "Approved by the owner", meta: "22 Dec, 11:15" }]} />;
    case "switch":
      return (
        <div className="kit-stack">
          <Switch checked={on} onChange={setOn} label="Email the invoice" />
          <Switch checked={!on} onChange={(v) => setOn(!v)} label="Send a WhatsApp reminder" />
        </div>
      );
    case "tooltip":
      return (
        <p>
          Two days of{" "}
          <Tooltip label="Loss of pay: days not paid for">
            <abbr tabIndex={0}>LOP</abbr>
          </Tooltip>{" "}
          this month.
        </p>
      );
    case "stamp":
      return (
        <div className="kit-row kit-stamps" key={n}>
          <Stamp>APPROVED</Stamp>
          <Stamp tone="info">PAID</Stamp>
          <Stamp tone="bad">CANCELLED</Stamp>
        </div>
      );
    case "tick":
      return <Tick key={n} size={64} label="Imported" />;
    case "countup":
      return (
        <div className="kit-row">
          <strong className="kit-big">
            <CountUp value={value} format={(x) => inr(Math.round(x))} />
          </strong>
          <Button size="small" variant="secondary" onClick={() => setValue(Math.round(20000 + Math.random() * 300000))}>
            New total
          </Button>
        </div>
      );
    case "pulse":
      return (
        <p className="kit-row">
          <Pulse label="3 waiting for you" /> 3 approvals waiting for you
        </p>
      );
    case "press":
      return <Button>Post journal</Button>;
    case "stagger":
      return (
        <ul className="ui-stagger kit-list" key={n}>
          {["GSTR-1 due 11 Jan", "TDS due 7 Jan", "PF due 15 Jan", "GSTR-3B due 20 Jan"].map((t, i) => (
            <li key={t} style={{ ["--i" as string]: i }}>
              {t}
            </li>
          ))}
        </ul>
      );
    default:
      if (piece.kind === "illustration") return <div className="kit-art">{<Illustration name={piece.key.replace("art-", "") as Art} title={piece.name} />}</div>;
      return null;
  }
}

function Entry({ piece }: { piece: Piece }) {
  const [n, setN] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const replay = piece.kind === "effect" || piece.kind === "transition" || ["pill", "progress", "field"].includes(piece.key);
  return (
    <article className="kit-entry" id={piece.key}>
      <div className="kit-demo" aria-label={`${piece.name}, live`}>
        <Demo piece={piece} n={n} />
      </div>
      <div className="kit-text">
        <h3>{piece.name}</h3>
        <p>{piece.what}</p>
        <p className="muted">
          <strong>Use it:</strong> {piece.when}
        </p>
        <div className="kit-row">
          {replay && (
            <Button size="small" variant="secondary" onClick={() => setN(n + 1)}>
              Play again
            </Button>
          )}
          <Button size="small" variant="ghost" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>
            {showCode ? "Hide code" : "Show code"}
          </Button>
        </div>
        {showCode && <pre className="kit-code">{piece.code}</pre>}
      </div>
    </article>
  );
}

export function Gallery() {
  const [kind, setKind] = useState<Kind | "all">("all");
  const [look, setLook] = useState<LookName | "">("");
  const kinds = KINDS.filter((k) => kind === "all" || k.key === kind);
  return (
    <Toaster>
      <Tabs label="Show" value={kind} onChange={setKind} tabs={[{ key: "all", label: `Everything (${PIECES.length})` }, ...KINDS.map((k) => ({ key: k.key, label: `${k.name} (${PIECES.filter((p) => p.kind === k.key).length})` }))]} />
      <p className="kit-row kit-look-pick">
        <label htmlFor="kit-look">See every piece in a look</label>
        <select id="kit-look" className="ui-input" value={look} onChange={(e) => setLook(e.target.value as LookName | "")}>
          <option value="">The kit as it ships</option>
          {LOOKS.map((l) => (
            <option key={l} value={l}>
              {PIECES.find((p) => p.key === `look-${l}`)?.name ?? l}
            </option>
          ))}
        </select>
      </p>
      {look ? (
        <>
          {/* The looks' own demos stay outside, since looks don't nest. */}
          {sections(kinds.filter((k) => k.key === "look"))}
          <Look name={look}>{sections(kinds.filter((k) => k.key !== "look"))}</Look>
        </>
      ) : (
        sections(kinds)
      )}
    </Toaster>
  );
}

function sections(kinds: typeof KINDS) {
  return kinds.map((k) => (
        <section key={k.key} className="kit-section" aria-labelledby={`kit-${k.key}`}>
          <div className="group-head">
            <h2 id={`kit-${k.key}`}>{k.name}</h2>
            <p>{k.blurb}</p>
          </div>
          <div className="kit-list-entries">
            {PIECES.filter((p) => p.kind === k.key).map((p) => (
              <Entry key={p.key} piece={p} />
            ))}
          </div>
        </section>
  ));
}
