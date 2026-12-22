"use client";

/*
 * @erp/ui: the components the ERP screens are built from. Import "@erp/ui/ui.css" once in your app.
 * Each component is small, keyboard-usable and labelled; motion comes from the stylesheet and stops
 * under prefers-reduced-motion.
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

import { ripple } from "./motion";

export * from "./motion";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------- Buttons ---------- */

export function Button({ variant = "primary", size, busy, ripple: inked, children, className, onPointerDown, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; size?: "small"; busy?: boolean; /** A ripple spreads from where it was pressed. */ ripple?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(e) => {
        if (inked) ripple(e);
        onPointerDown?.(e);
      }}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
      className={cx("ui-btn", variant !== "primary" && `ui-btn--${variant}`, size && `ui-btn--${size}`, inked && "ui-ripple", className)}
    >
      {busy && <span className="ui-spinner" aria-hidden />}
      {children}
    </button>
  );
}

/* ---------- Status ---------- */

export type Tone = "neutral" | "info" | "good" | "warn" | "bad" | "pink";

const TONES: [RegExp, Tone][] = [
  [/^(approved|paid|posted|delivered|completed|won|active|picked|filed|resolved|issued|closed_won|done|received|fulfilled|present)$/, "good"],
  [/^(rejected|cancelled|lost|void(ed)?|overdue|exited|reversed|absent|inactive|locked|critical|failed)$/, "bad"],
  [/^(pending|draft|on_hold|on_notice|due_soon|treating|partially_\w+|submitted|half_day|medium|high|filed_late|open|waiting)$/, "warn"],
  [/^(new|sent|confirmed|in_progress|ongoing|upcoming|contacted|qualified|proposal|low)$/, "info"],
];

/** A colour for a status key, so every module's statuses look alike. */
export function toneFor(status: string): Tone {
  return TONES.find(([re]) => re.test(status))?.[1] ?? "neutral";
}

export const labelFor = (status: string) => status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function Pill({ status, tone, children }: { status?: string; tone?: Tone; children?: ReactNode }) {
  const t = tone ?? (status ? toneFor(status) : "neutral");
  return <span className={cx("ui-pill", t !== "neutral" && `ui-pill--${t}`)}>{children ?? (status ? labelFor(status) : null)}</span>;
}

/** Where a record is on its usual path: done steps, the current one, and an off-path end (cancelled…). */
export function Steps({ steps, current }: { steps: { key: string; label: string }[]; current: string }) {
  const at = steps.findIndex((s) => s.key === current);
  const off = at < 0;
  return (
    <ol className="ui-steps" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.key} className={cx("ui-step", (off || i < at) && "ui-step--done", i === at && "ui-step--now")} aria-current={i === at ? "step" : undefined}>
          <span className="ui-step-dot" aria-hidden />
          {s.label}
        </li>
      ))}
      {off && (
        <li className="ui-step ui-step--off" aria-current="step">
          <span className="ui-step-dot" aria-hidden />
          {labelFor(current)}
        </li>
      )}
    </ol>
  );
}

/* ---------- Layout ---------- */

export function Card({ copies, className, children }: { copies?: boolean; className?: string; children: ReactNode }) {
  return <div className={cx("ui-card", copies && "ui-card--copies", className)}>{children}</div>;
}

export function Field({ label, hint, error, wide, children, id }: { label: string; hint?: ReactNode; error?: string | null; wide?: boolean; id?: string; children: (id: string) => ReactNode }) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={cx("ui-field", error && "ui-field--bad", wide && "ui-field--wide")} key={error ?? "ok"}>
      <label htmlFor={fid}>{label}</label>
      {children(fid)}
      {hint && !error && <span className="ui-hint">{hint}</span>}
      {error && (
        <span className="ui-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function Tabs<K extends string>({ tabs, value, onChange, label }: { tabs: { key: K; label: string }[]; value: K; onChange: (k: K) => void; label: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el) setBar({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value, tabs.length]);
  const move = (dir: number) => {
    const i = tabs.findIndex((t) => t.key === value);
    const next = tabs[(i + dir + tabs.length) % tabs.length]!;
    onChange(next.key);
    requestAnimationFrame(() => wrap.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div className="ui-tabs" role="tablist" aria-label={label} ref={wrap}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          className="ui-tab"
          aria-selected={t.key === value}
          tabIndex={t.key === value ? 0 : -1}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") move(1);
            if (e.key === "ArrowLeft") move(-1);
          }}
        >
          {t.label}
        </button>
      ))}
      <span className="ui-tabs-bar" aria-hidden style={{ width: bar.w, transform: `translateX(${bar.x}px)` }} />
    </div>
  );
}

/* ---------- Tables ---------- */

export interface Column<R> {
  key: string;
  label: string;
  num?: boolean;
  render?: (row: R) => ReactNode;
}

/** Rows whose key is in `flash` glow once: they just arrived or changed. */
export function DataTable<R extends Record<string, unknown>>({ columns, rows, rowKey = "id", onOpen, selected, flash, caption }: { columns: Column<R>[]; rows: R[]; rowKey?: string; onOpen?: (row: R) => void; selected?: string | null; flash?: Set<string>; caption?: string }) {
  return (
    <div className="ui-table-wrap">
      <table className="ui-table">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.num ? "ui-num" : undefined} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const k = String(r[rowKey] ?? i);
            return (
              <tr
                key={k}
                data-click={onOpen ? "" : undefined}
                aria-selected={selected === k || undefined}
                className={flash?.has(k) ? "ui-flash" : undefined}
                tabIndex={onOpen ? 0 : undefined}
                onClick={onOpen ? () => onOpen(r) : undefined}
                onKeyDown={onOpen ? (e) => e.key === "Enter" && onOpen(r) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={c.num ? "ui-num" : undefined}>
                    {c.render ? c.render(r) : show(r[c.key])}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const show = (v: unknown): ReactNode => (v == null || v === "" ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "object" ? JSON.stringify(v) : String(v));

/* ---------- Overlays ---------- */

function useOverlay(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input, select, textarea, button:not([data-close])")?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, [open, onClose]);
  return panel;
}

export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const panel = useOverlay(open, onClose);
  const id = useId();
  if (!open) return null;
  return (
    <div className="ui-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ui-modal" role="dialog" aria-modal="true" aria-labelledby={id} ref={panel}>
        <header>
          <h2 id={id}>{title}</h2>
          <Button variant="ghost" size="small" onClick={onClose} data-close aria-label="Close">
            Close
          </Button>
        </header>
        <div className="ui-modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const panel = useOverlay(open, onClose);
  const id = useId();
  if (!open) return null;
  return (
    <div className="ui-backdrop ui-backdrop--side" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ui-drawer" role="dialog" aria-modal="true" aria-labelledby={id} ref={panel}>
        <header>
          <h2 id={id}>{title}</h2>
          <Button variant="ghost" size="small" onClick={onClose} data-close>
            Close
          </Button>
        </header>
        <div className="ui-modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/* ---------- Toasts ---------- */

type Toast = { id: number; text: string; tone?: "good" | "bad" };
const ToastContext = createContext<(text: string, tone?: "good" | "bad") => void>(() => {});

/** Wrap the app once; then `const toast = useToast(); toast("Saved", "good")`. */
export function Toaster({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone?: "good" | "bad") => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { id, text, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === "bad" ? 7000 : 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="ui-toasts" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={cx("ui-toast", t.tone && `ui-toast--${t.tone}`)}>
            <span>{t.text}</span>
            <button onClick={() => setList((l) => l.filter((x) => x.id !== t.id))} aria-label="Dismiss">
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/* ---------- Loading, empty, progress ---------- */

export function Skeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="ui-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} style={{ width: `${92 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function Progress({ value, label }: { value?: number; label: string }) {
  const busy = value == null;
  return (
    <div className={cx("ui-progress", busy && "ui-progress--busy")} role="progressbar" aria-label={label} aria-valuenow={busy ? undefined : Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${busy ? 35 : Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export type Art = "inbox" | "box" | "receipt" | "people" | "calendar" | "search" | "ledger" | "shield";

/** Line drawings in carbon blue with pink and yellow copies, for empty and first-run screens. */
export function Illustration({ name, title }: { name: Art; title?: string }) {
  const c = "var(--ui-carbon)";
  const p = "var(--ui-pink)";
  const y = "var(--ui-yellow)";
  const art: Record<Art, ReactNode> = {
    inbox: (
      <>
        <rect x="22" y="30" width="76" height="52" rx="6" fill={y} />
        <rect x="16" y="24" width="76" height="52" rx="6" fill="#fff" stroke={c} strokeWidth="3" />
        <path d="M16 54h22l6 10h20l6-10h22" fill="none" stroke={c} strokeWidth="3" />
        <path d="M40 40h28M44 32h20" stroke={c} strokeWidth="3" strokeLinecap="round" />
      </>
    ),
    box: (
      <>
        <path d="M60 18 98 36v40L60 94 22 76V36z" fill={y} />
        <path d="M60 14 94 30v40L60 88 26 70V30z" fill="#fff" stroke={c} strokeWidth="3" strokeLinejoin="round" />
        <path d="M26 30l34 16 34-16M60 46v42" fill="none" stroke={c} strokeWidth="3" />
        <path d="M43 22l34 16" stroke={p} strokeWidth="6" />
      </>
    ),
    receipt: (
      <>
        <path d="M34 16h56v76l-7-5-7 5-7-5-7 5-7-5-7 5-7-5-7 5z" fill={p} />
        <path d="M28 10h56v76l-7-5-7 5-7-5-7 5-7-5-7 5-7-5-7 5z" fill="#fff" stroke={c} strokeWidth="3" strokeLinejoin="round" />
        <path d="M38 28h36M38 40h36M38 52h22" stroke={c} strokeWidth="3" strokeLinecap="round" />
        <path d="M62 66h12" stroke={c} strokeWidth="4" strokeLinecap="round" />
      </>
    ),
    people: (
      <>
        <circle cx="76" cy="42" r="14" fill={p} />
        <path d="M54 88c0-16 10-26 22-26s22 10 22 26" fill={p} />
        <circle cx="48" cy="38" r="14" fill="#fff" stroke={c} strokeWidth="3" />
        <path d="M22 86c0-16 12-28 26-28s26 12 26 28z" fill="#fff" stroke={c} strokeWidth="3" strokeLinejoin="round" />
      </>
    ),
    calendar: (
      <>
        <rect x="26" y="26" width="72" height="64" rx="6" fill={y} />
        <rect x="20" y="20" width="72" height="64" rx="6" fill="#fff" stroke={c} strokeWidth="3" />
        <path d="M20 38h72M38 12v16M74 12v16" stroke={c} strokeWidth="3" strokeLinecap="round" />
        <rect x="58" y="50" width="16" height="14" rx="2" fill={p} stroke={c} strokeWidth="2.5" />
      </>
    ),
    search: (
      <>
        <circle cx="54" cy="50" r="26" fill={y} />
        <circle cx="50" cy="46" r="26" fill="#fff" stroke={c} strokeWidth="3" />
        <path d="M69 65l22 22" stroke={c} strokeWidth="6" strokeLinecap="round" />
        <path d="M38 40a14 14 0 0 1 14-8" fill="none" stroke={p} strokeWidth="4" strokeLinecap="round" />
      </>
    ),
    ledger: (
      <>
        <rect x="30" y="18" width="62" height="76" rx="4" fill={p} />
        <rect x="24" y="12" width="62" height="76" rx="4" fill="#fff" stroke={c} strokeWidth="3" />
        <path d="M55 12v76M32 30h16M62 30h16M32 42h16M62 42h16M32 54h16M62 54h16" stroke={c} strokeWidth="2.5" strokeLinecap="round" />
        <path d="M32 72h46" stroke={c} strokeWidth="3.5" />
      </>
    ),
    shield: (
      <>
        <path d="M64 16 96 28v24c0 22-14 36-32 44-18-8-32-22-32-44V28z" fill={y} />
        <path d="M58 10 90 22v24c0 22-14 36-32 44-18-8-32-22-32-44V22z" fill="#fff" stroke={c} strokeWidth="3" strokeLinejoin="round" />
        <path d="M44 50l10 10 20-22" fill="none" stroke={c} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 120 100" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {art[name]}
    </svg>
  );
}

export function EmptyState({ art = "inbox", title, children, action }: { art?: Art; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ui-empty">
      <Illustration name={art} />
      <strong>{title}</strong>
      {children && <span>{children}</span>}
      {action}
    </div>
  );
}

/* ---------- Effects ---------- */

/** A rubber stamp that lands on the page: APPROVED, PAID, CANCELLED. Re-key it to stamp again. */
export function Stamp({ children, tone = "good" }: { children: ReactNode; tone?: "good" | "bad" | "info" }) {
  return <span className={cx("ui-stamp", tone !== "good" && `ui-stamp--${tone}`)}>{children}</span>;
}

/** A tick that draws itself, for "done". */
export function Tick({ size = 48, label = "Done" }: { size?: number; label?: string }) {
  return (
    <svg className="ui-tick" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={label}>
      <circle cx="24" cy="24" r="22" fill="var(--ui-good-wash)" stroke="var(--ui-good)" strokeWidth="2.5" />
      <path d="M14 25l7 7 13-15" fill="none" stroke="var(--ui-good)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Pulse({ label = "New" }: { label?: string }) {
  return <span className="ui-pulse" role="img" aria-label={label} />;
}

/** A number that counts up to its value when it changes. */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString("en-IN"), ms = 700 }: { value: number; format?: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - (1 - k) ** 3;
      setShown(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <span>{format(shown)}</span>;
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <span className="ui-tooltip" aria-describedby={id}>
      {children}
      <span role="tooltip" id={id}>
        {label}
      </span>
    </span>
  );
}

export function Accordion({ title, children, open: initial = false }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return (
    <div className="ui-accordion" data-open={open}>
      <button aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {title}
      </button>
      <div className="ui-accordion-panel" id={id}>
        <div>
          <div>{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Timeline({ items }: { items: { title: ReactNode; meta?: ReactNode }[] }) {
  return (
    <ol className="ui-timeline">
      {items.map((it, i) => (
        <li key={i}>
          {it.title}
          {it.meta && <small>{it.meta}</small>}
        </li>
      ))}
    </ol>
  );
}

/** Formats rupees the Indian way: ₹1,23,456.50. */
export const inr = (n: unknown) => (typeof n === "number" ? `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—");

/* ---------- Switch ---------- */

/** An on/off setting that takes effect at once (no Save button). Use a checkbox inside forms that are saved. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="ui-switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="ui-switch-track" aria-hidden="true">
        <span className="ui-switch-knob" />
      </span>
      <span>{label}</span>
    </button>
  );
}

/* ---------- Looks ---------- */

/** Whole-surface styles. Everything from this kit inside a <Look> takes it on: cards, buttons, inputs, switches, pills, tabs, tables. */
export const LOOKS = ["neu", "soft", "glass", "clay", "brutal", "aurora", "skeuo", "neon"] as const;
export type LookName = (typeof LOOKS)[number];

export function Look({ name, className, children }: { name: LookName; className?: string; children: ReactNode }) {
  return <div className={cx("ui-look", `ui-look--${name}`, className)}>{children}</div>;
}
