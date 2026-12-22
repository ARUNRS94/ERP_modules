"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BottomNav,
  Button,
  CharCount,
  confetti,
  ExpandingSearch,
  FloatField,
  Handoff,
  HoldButton,
  inr,
  LikeButton,
  Magnetic,
  morph,
  OriginMenu,
  OtpInput,
  PasswordInput,
  ProgressButton,
  PullToRefresh,
  ReorderList,
  ripple,
  RollingNumber,
  RubberBand,
  Segmented,
  StrengthMeter,
  SuccessButton,
  SwipeRow,
  Switch,
  TiltCard,
  TiltSlider,
  UndoToast,
  useToast,
} from "@erp/ui";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const icon = (d: string) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

function Press() {
  return (
    <div className="kit-row kit-press">
      {["Scan", "Count", "Move"].map((t) => (
        <button key={t} type="button" className="ui-press kit-press-tile">
          {t}
        </button>
      ))}
    </div>
  );
}

function Success() {
  const [fail, setFail] = useState(false);
  const toast = useToast();
  return (
    <div className="kit-stack">
      <div className="kit-row">
        <SuccessButton
          doneLabel="Paid"
          onAction={async () => {
            await sleep(1100);
            if (fail) {
              toast("The bank refused the payment. Nothing was charged.", "bad");
              throw new Error("refused");
            }
          }}
        >
          Pay {inr(4720)}
        </SuccessButton>
      </div>
      <Switch checked={fail} onChange={setFail} label="Make the bank refuse it" />
    </div>
  );
}

function Hold() {
  const toast = useToast();
  return <HoldButton onConfirm={() => toast("Bin A-03 deleted", "good")} doneLabel="Deleted">Hold to delete</HoldButton>;
}

function Upload() {
  return (
    <ProgressButton
      doneLabel="Uploaded"
      run={async (progress) => {
        for (let p = 0; p < 100; p += 4 + Math.random() * 6) {
          progress(p);
          await sleep(60);
        }
      }}
    >
      Upload
    </ProgressButton>
  );
}

function Origin() {
  const toast = useToast();
  return (
    <OriginMenu
      label="Warehouse floor"
      items={[
        { label: "Edit bin", onSelect: () => toast("Edit bin") },
        { label: "Move stock here", onSelect: () => toast("Move stock here") },
        { label: "Print label", onSelect: () => toast("Print label") },
        { label: "Delete bin", danger: true, onSelect: () => toast("Delete bin", "bad") },
      ]}
    >
      <span className="kit-origin-hint">Click anywhere in this box, try the corners</span>
    </OriginMenu>
  );
}

function Confetti() {
  return (
    <Button ripple onClick={(e) => confetti(e.currentTarget)}>
      File GSTR-1
    </Button>
  );
}

function Squash() {
  const [on, setOn] = useState(false);
  return <Switch checked={on} onChange={setOn} label="Notifications (press and hold, then let go)" />;
}

function Float() {
  const [email, setEmail] = useState("");
  return (
    <div className="ui-form">
      <FloatField label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={email && !email.includes("@") ? "An email has an @ in it." : null} />
      <FloatField label="Company" defaultValue="Meera Interiors" />
    </div>
  );
}

function Strength() {
  const [pw, setPw] = useState("");
  return (
    <div className="kit-stack">
      <PasswordInput aria-label="New password" placeholder="New password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
      <StrengthMeter value={pw} />
    </div>
  );
}

function Otp() {
  const [code, setCode] = useState("");
  const [state, setState] = useState("");
  return (
    <div className="kit-stack">
      <OtpInput value={code} onChange={(v) => { setCode(v); setState(""); }} onComplete={(v) => setState(v === "123456" ? "good" : "bad")} />
      <p className="muted" aria-live="polite">
        {state === "good" ? "Signed in." : state === "bad" ? "That code isn't right. Try 123456." : "Type or paste 123456."}
      </p>
    </div>
  );
}

function Counter() {
  const [text, setText] = useState("Your invoice INV-0042 for ₹17,700 is due on 31 Dec.");
  return (
    <div className="kit-stack">
      <label className="ui-field">
        <span className="ui-label">SMS reminder</span>
        <textarea className="ui-input" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="kit-row">
        <CharCount value={text} max={70} />
      </div>
    </div>
  );
}

function Glide() {
  const [v, setV] = useState<"day" | "week" | "month" | "year">("day");
  return <Segmented label="Period" value={v} onChange={setV} options={[{ key: "day", label: "Day" }, { key: "week", label: "Week" }, { key: "month", label: "Month" }, { key: "year", label: "Year" }]} />;
}

function Velocity() {
  const [v, setV] = useState(10);
  return <TiltSlider label="Discount" value={v} onChange={setV} min={0} max={50} format={(n) => `${n}%`} />;
}

function Heart() {
  const [liked, setLiked] = useState(false);
  return <LikeButton liked={liked} onChange={setLiked} count={liked ? 129 : 128} label="Pin this report" />;
}

function Search() {
  const [q, setQ] = useState("");
  return <ExpandingSearch value={q} onChange={setQ} placeholder="Search invoices" label="Search invoices" />;
}

function HandoffDemo() {
  const [loading, setLoading] = useState(true);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = () => {
    clearTimeout(t.current);
    setLoading(true);
    t.current = setTimeout(() => setLoading(false), 1500);
  };
  useLayoutEffect(() => {
    load();
    return () => clearTimeout(t.current);
  }, []);
  return (
    <div className="kit-stack">
      <div className="ui-card">
        <Handoff loading={loading}>
          <strong>Meera Interiors</strong>
          <span className="muted">Chennai · 3 open invoices · {inr(48250)} due</span>
        </Handoff>
      </div>
      <div>
        <Button size="small" variant="secondary" onClick={load}>
          Load again
        </Button>
      </div>
    </div>
  );
}

function Swipe() {
  const toast = useToast();
  const rows = ["PO-0012 approved by Accounts", "GSTR-3B due on 20 Jan", "3 bins below reorder level"];
  return (
    <div className="kit-stack">
      {rows.map((r) => (
        <SwipeRow key={r} label={r} actions={[{ label: "Archive", tone: "info", onClick: () => toast(`Archived: ${r}`) }, { label: "Delete", tone: "bad", onClick: () => toast(`Deleted: ${r}`, "bad") }]}>
          {r}
        </SwipeRow>
      ))}
    </div>
  );
}

function Reorder() {
  const [steps, setSteps] = useState([
    { id: "m", name: "Reporting manager" },
    { id: "a", name: "Accounts" },
    { id: "o", name: "Owner (over ₹1,00,000)" },
    { id: "p", name: "Purchase head" },
  ]);
  return <ReorderList label="Approval steps" items={steps} getKey={(s) => s.id} render={(s) => s.name} onReorder={setSteps} />;
}

function Pull() {
  const [at, setAt] = useState<string | null>(null);
  return (
    <PullToRefresh
      height="11rem"
      label="Notifications, pull down to refresh"
      onRefresh={async () => {
        await sleep(1200);
        setAt(new Date().toLocaleTimeString("en-IN"));
      }}
    >
      <ul className="kit-feed">
        <li className="muted">Pull down from here (drag with the mouse).{at ? ` Refreshed at ${at}.` : ""}</li>
        {["Ravi asked for 2,000 cups", "INV-0042 paid", "Leave approved for Anand", "Stock count due tomorrow", "SO-0043 delivered"].map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </PullToRefresh>
  );
}

function Tilt() {
  return (
    <TiltCard className="ui-card kit-tilt">
      <span className="muted">Pro plan</span>
      <strong className="kit-big">{inr(1000)}/month</strong>
      <span>Up to 10 people, every module</span>
    </TiltCard>
  );
}

function Rubber() {
  return (
    <RubberBand height="10rem" label="Recent journals">
      <ul className="kit-feed">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i}>
            JV-00{41 + i} · {inr(1200 * (i + 3))}
          </li>
        ))}
      </ul>
    </RubberBand>
  );
}

const PRODUCTS = [
  { id: "crib", name: "Baby crib", price: 17700, hue: "#f4d9df" },
  { id: "desk", name: "Study desk", price: 9440, hue: "#f5e9ae" },
  { id: "shelf", name: "Wall shelf", price: 3540, hue: "#dcefe4" },
];

function Shared() {
  const [open, setOpen] = useState<string | null>(null);
  const thumbs = useRef(new Map<string, HTMLElement>());
  const hero = useRef<HTMLDivElement>(null);
  const closing = useRef<{ id: string; rect: DOMRect } | null>(null);
  useLayoutEffect(() => {
    if (open && hero.current) {
      const from = thumbs.current.get(open);
      if (from) morph(from, hero.current);
    } else if (!open && closing.current) {
      const to = thumbs.current.get(closing.current.id);
      if (to) morph(closing.current.rect, to);
      closing.current = null;
    }
  }, [open]);
  const p = PRODUCTS.find((x) => x.id === open);
  return (
    <div className="kit-shared">
      {p ? (
        <div className="kit-shared-detail">
          <div ref={hero} className="kit-shared-hero" style={{ background: p.hue }}>
            <strong>{p.name}</strong>
          </div>
          <p data-morph-fade>
            {inr(p.price)} · in stock at the Chennai warehouse · ships in 2 days.
          </p>
          <div data-morph-fade>
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                if (hero.current) closing.current = { id: p.id, rect: hero.current.getBoundingClientRect() };
                setOpen(null);
              }}
            >
              Back to products
            </Button>
          </div>
        </div>
      ) : (
        <div className="kit-shared-grid">
          {PRODUCTS.map((x) => (
            <button
              key={x.id}
              type="button"
              className="kit-shared-thumb"
              style={{ background: x.hue }}
              ref={(el) => {
                if (el) thumbs.current.set(x.id, el);
                else thumbs.current.delete(x.id);
              }}
              onClick={() => setOpen(x.id)}
            >
              <strong>{x.name}</strong>
              <span>{inr(x.price)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Bottom() {
  const [tab, setTab] = useState<"home" | "orders" | "alerts" | "me">("home");
  return (
    <BottomNav
      label="Main"
      value={tab}
      onChange={setTab}
      items={[
        { key: "home", label: "Home", icon: icon("M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z") },
        { key: "orders", label: "Orders", icon: icon("M6 3h12l1 18H5zM9 7a3 3 0 0 0 6 0") },
        { key: "alerts", label: "Alerts", icon: icon("M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0") },
        { key: "me", label: "Me", icon: icon("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0z") },
      ]}
    />
  );
}

function Roll() {
  const [n, setN] = useState(48250);
  return (
    <div className="kit-row">
      <strong className="kit-big">
        <RollingNumber value={n} format={(x) => inr(x)} />
      </strong>
      <Button size="small" variant="secondary" onClick={() => setN(n + Math.round(Math.random() * 9000) + 300)}>
        Payment in
      </Button>
      <Button size="small" variant="ghost" onClick={() => setN(Math.max(0, n - Math.round(Math.random() * 9000) - 300))}>
        Payment out
      </Button>
    </div>
  );
}

function Undo() {
  const [rows, setRows] = useState(["Bin A-01", "Bin A-02", "Bin A-03"]);
  const [removed, setRemoved] = useState<{ name: string; at: number } | null>(null);
  const toast = useToast();
  return (
    <div className="kit-stack">
      <ul className="kit-feed">
        {rows.map((r) => (
          <li key={r} className="kit-row">
            <span style={{ flex: 1 }}>{r}</span>
            <Button
              size="small"
              variant="ghost"
              onClick={() => {
                setRows((l) => l.filter((x) => x !== r));
                setRemoved({ name: r, at: rows.indexOf(r) });
              }}
            >
              Delete
            </Button>
          </li>
        ))}
        {rows.length === 0 && <li className="muted">All deleted.</li>}
      </ul>
      <div>
        <Button size="small" variant="secondary" onClick={() => setRows(["Bin A-01", "Bin A-02", "Bin A-03"])}>
          Put them all back
        </Button>
      </div>
      <UndoToast
        key={removed?.name}
        open={!!removed}
        message={`${removed?.name ?? ""} deleted`}
        onUndo={() => {
          if (removed) setRows((l) => [...l.slice(0, removed.at), removed.name, ...l.slice(removed.at)]);
          setRemoved(null);
        }}
        onExpire={() => {
          if (removed) toast(`${removed.name} is gone for good`);
          setRemoved(null);
        }}
      />
    </div>
  );
}

function RippleDemo() {
  return (
    <div className="kit-row">
      <Button ripple>Save order</Button>
      <Button ripple variant="secondary">
        Add a line
      </Button>
      <div className="ui-ripple kit-ripple-row" onPointerDown={ripple} role="button" tabIndex={0}>
        SO-0041 · Meera Interiors
      </div>
    </div>
  );
}

function MagneticDemo() {
  return (
    <Magnetic>
      <Button>
        <span className="ui-magnet-label">Get started</span>
      </Button>
    </Magnetic>
  );
}

const DEMOS: Record<string, () => ReactNode> = {
  "press-depth": Press,
  ripple: RippleDemo,
  success: Success,
  hold: Hold,
  upload: Upload,
  origin: Origin,
  magnetic: MagneticDemo,
  confetti: Confetti,
  squash: Squash,
  float: Float,
  strength: Strength,
  eye: Strength,
  otp: Otp,
  counter: Counter,
  glide: Glide,
  velocity: Velocity,
  heart: Heart,
  search: Search,
  handoff: HandoffDemo,
  swipe: Swipe,
  reorder: Reorder,
  pull: Pull,
  "tilt-card": Tilt,
  rubber: Rubber,
  shared: Shared,
  "bottom-bar": Bottom,
  roll: Roll,
  undo: Undo,
};

/** The live demo of one micro-interaction, by its gallery key. */
export function MicroDemo({ id }: { id: string }) {
  const Demo = DEMOS[id];
  return Demo ? <Demo /> : null;
}
