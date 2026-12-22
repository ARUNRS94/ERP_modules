"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Accordion, Button, Card, CountUp, DataTable, Drawer, EmptyState, Field, Illustration, inr, Look, LOOKS, Modal, Pill, Progress, Pulse, RollingNumber, Skeleton, Stamp, SuccessButton, Steps, Switch, Tabs, Tick, Timeline, Toaster, Tooltip, useToast, type Art, type LookName } from "@erp/ui";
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

/* ---------- Layout: cards, sections, index, specimen ---------- */

/** Pieces whose demo needs the full width of the content column. */
const WIDE = new Set(["table", "flash", "shared", "drawer"]);
const LOOK_NAMES: Record<LookName, string> = Object.fromEntries(LOOKS.map((l) => [l, PIECES.find((p) => p.key === `look-${l}`)?.name ?? l])) as Record<LookName, string>;

const SHORT: Record<LookName, string> = { neu: "Neu", soft: "Soft", glass: "Glass", clay: "Clay", brutal: "Brutal", aurora: "Aurora", skeuo: "Skeuo", neon: "Neon" };

const ReplayIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
  </svg>
);
const CopyIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="8" y="8" width="12" height="12" rx="2.5" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </svg>
);

function Entry({ piece }: { piece: Piece }) {
  const [n, setN] = useState(0);
  const [copied, setCopied] = useState(false);
  const replay = piece.kind === "effect" || piece.kind === "transition" || ["pill", "progress", "field"].includes(piece.key);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(piece.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <article className={["kit-card", WIDE.has(piece.key) && "kit-card--wide", piece.kind === "look" && "kit-card--look"].filter(Boolean).join(" ")} id={piece.key} aria-labelledby={`${piece.key}-name`}>
      <div className="kit-stage">
        <div className="kit-stage-inner" aria-label={`${piece.name}, live`}>
          <Demo piece={piece} n={n} />
        </div>
        {replay && (
          <button type="button" className="kit-tool kit-stage-replay" onClick={() => setN(n + 1)} aria-label={`Play ${piece.name} again`} title="Play again">
            <ReplayIcon />
          </button>
        )}
      </div>
      <div className="kit-card-body">
        <h3 id={`${piece.key}-name`}>{piece.name}</h3>
        <p>{piece.what}</p>
        <p className="kit-when">
          <strong>Use it.</strong> {piece.when}
        </p>
      </div>
      <details className="kit-code">
        <summary>
          <span>Code</span>
          <span className="kit-code-chev" aria-hidden="true" />
        </summary>
        <div className="kit-code-box">
          <button type="button" className="kit-tool kit-code-copy" onClick={copy} aria-label={copied ? "Copied" : `Copy the ${piece.name} code`}>
            <CopyIcon />
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </button>
          <pre>{piece.code}</pre>
        </div>
      </details>
    </article>
  );
}

function Section({ kind }: { kind: (typeof KINDS)[number] }) {
  const pieces = PIECES.filter((p) => p.kind === kind.key);
  return (
    <section className="kit-section" id={`kit-${kind.key}`} aria-labelledby={`kit-${kind.key}-h`} data-kind={kind.key}>
      <header className="kit-section-head">
        <h2 id={`kit-${kind.key}-h`}>
          {kind.name} <span className="kit-count">{pieces.length}</span>
        </h2>
        <p>{kind.blurb}</p>
      </header>
      <div className={kind.key === "illustration" ? "kit-grid kit-grid--art" : "kit-grid"}>
        {pieces.map((p) => (
          <Entry key={p.key} piece={p} />
        ))}
      </div>
    </section>
  );
}

/** Which section is on screen, for the index. */
function useCurrentKind() {
  const [current, setCurrent] = useState<Kind>(KINDS[0]!.key);
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>(".kit-section[data-kind]")];
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const seen = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set((e.target as HTMLElement).dataset.kind!, e.isIntersecting ? e.boundingClientRect.top : Infinity);
        const best = [...seen.entries()].filter(([, top]) => top !== Infinity).sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]))[0];
        if (best) setCurrent(best[0] as Kind);
      },
      { rootMargin: "-20% 0px -60% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return current;
}

function Swatches({ look, setLook }: { look: LookName | ""; setLook: (l: LookName | "") => void }) {
  return (
    <div className="kit-swatches" role="radiogroup" aria-label="Try a look on every piece">
      {(["", ...LOOKS] as (LookName | "")[]).map((l) => (
        <button key={l || "plain"} type="button" role="radio" aria-checked={look === l} className="kit-swatch" onClick={() => setLook(l)} title={l ? LOOK_NAMES[l] : "As it ships"} aria-label={l ? LOOK_NAMES[l] : "As it ships"}>
          <span className={l ? `ui-look ui-look--${l} kit-swatch-face` : "kit-swatch-face kit-swatch-face--plain"} aria-hidden="true">
            <span className="kit-swatch-sheet" />
            <span className="kit-swatch-ink" />
          </span>
          <span className="kit-swatch-name" aria-hidden="true">{l ? SHORT[l] : "Plain"}</span>
        </button>
      ))}
    </div>
  );
}

function Index({ current, look, setLook }: { current: Kind; look: LookName | ""; setLook: (l: LookName | "") => void }) {
  return (
    <aside className="kit-rail" aria-label="UI kit contents">
      <nav aria-label="Sections">
        <ol className="kit-index">
          {KINDS.map((k) => {
            const pieces = PIECES.filter((p) => p.kind === k.key);
            const on = k.key === current;
            return (
              <li key={k.key} className={on ? "kit-index-item kit-index-item--on" : "kit-index-item"}>
                <a href={`#kit-${k.key}`} aria-current={on ? "location" : undefined}>
                  <span>{k.name}</span>
                  <span className="kit-count">{pieces.length}</span>
                </a>
                {on && (
                  <ul className="kit-index-pieces">
                    {pieces.map((p) => (
                      <li key={p.key}>
                        <a href={`#${p.key}`}>{p.name}</a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="kit-rail-looks">
        <h2 className="kit-rail-title">Try a look</h2>
        <p className="kit-rail-note">Restyles every piece on this page.</p>
        <Swatches look={look} setLook={setLook} />
      </div>
    </aside>
  );
}

export function Gallery() {
  const [look, setLook] = useState<LookName | "">("");
  const current = useCurrentKind();
  const rest = KINDS.filter((k) => k.key !== "look");
  const looks = KINDS.filter((k) => k.key === "look");
  return (
    <Toaster>
      <div className="kit-layout">
        <Index current={current} look={look} setLook={setLook} />
        <div className="kit-content">
          {rest.slice(0, 1).map((k) => (
            <Wrap key={k.key} look={look}>
              <Section kind={k} />
            </Wrap>
          ))}
          {/* The looks' own demos stay outside the chosen look, since looks don't nest. */}
          {looks.map((k) => (
            <Section key={k.key} kind={k} />
          ))}
          <Wrap look={look}>
            {rest.slice(1).map((k) => (
              <Section key={k.key} kind={k} />
            ))}
          </Wrap>
        </div>
      </div>
    </Toaster>
  );
}

function Wrap({ look, children }: { look: LookName | ""; children: ReactNode }) {
  return look ? (
    <Look name={look} className="kit-wrap">
      {children}
    </Look>
  ) : (
    <>{children}</>
  );
}

/** The hero: one invoice built from the kit. Paying it rolls the balance down and stamps it. */
export function Specimen() {
  const [paid, setPaid] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <Toaster>
      <div className="kit-specimen" key={round}>
        <Card copies className="kit-specimen-card">
          <div className="kit-specimen-head">
            <strong className="docno">INV-0042</strong>
            <Pill key={paid ? "paid" : "due"} status={paid ? "paid" : "pending"} />
          </div>
          <p className="kit-specimen-to">Meera Interiors, Chennai</p>
          <dl className="kit-specimen-lines">
            <div>
              <dt>2 baby cribs</dt>
              <dd>{inr(30000)}</dd>
            </div>
            <div>
              <dt>GST 18%</dt>
              <dd>{inr(5400)}</dd>
            </div>
          </dl>
          <div className="kit-specimen-due">
            <span>Balance due</span>
            <strong>
              <RollingNumber value={paid ? 0 : 35400} format={(x) => inr(x)} />
            </strong>
          </div>
          <div className="kit-specimen-act">
            {paid ? (
              <>
                <Stamp>PAID</Stamp>
                <Button size="small" variant="ghost" onClick={() => (setPaid(false), setRound(round + 1))}>
                  Start again
                </Button>
              </>
            ) : (
              <SuccessButton doneLabel="Paid" onAction={async () => {
                await new Promise((r) => setTimeout(r, 900));
                setTimeout(() => setPaid(true), 900);
              }}>
                Record payment of {inr(35400)}
              </SuccessButton>
            )}
          </div>
        </Card>
      </div>
    </Toaster>
  );
}
