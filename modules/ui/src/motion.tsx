"use client";

/*
 * Micro-interactions: small, deliberate motion that answers what a person just did.
 * Rules they all follow: most motion runs 150–400 ms on spring or ease-out curves, moves only transform and
 * opacity where it can, and stops (or jumps to its end) when the device asks for reduced motion.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** True when the person asked their device for less motion. */
export const prefersLessMotion = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const vars = (v: Record<string, string | number>) => v as CSSProperties;

/* ---------- Buttons and taps ---------- */

/** A soft circle spreads from the exact point pressed. Put `className="ui-ripple"` on the element and `onPointerDown={ripple}`. Button has `ripple` built in. */
export function ripple(e: ReactPointerEvent<HTMLElement>) {
  if (prefersLessMotion()) return;
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const size = Math.hypot(r.width, r.height) * 2;
  const ink = document.createElement("span");
  ink.className = "ui-ripple-ink";
  ink.setAttribute("aria-hidden", "true");
  ink.style.cssText = `left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px;width:${size}px;height:${size}px`;
  el.appendChild(ink);
  ink.addEventListener("animationend", () => ink.remove());
}

/** A small spray of confetti from an element or a point. For real wins only (a finished import, a filed return), not every save. */
export function confetti(from: Element | { x: number; y: number }, count = 28) {
  if (typeof document === "undefined" || prefersLessMotion()) return;
  const r = from instanceof Element ? from.getBoundingClientRect() : null;
  const x = r ? r.left + r.width / 2 : (from as { x: number }).x;
  const y = r ? r.top + r.height / 2 : (from as { y: number }).y;
  const layer = document.createElement("div");
  layer.className = "ui-confetti";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);
  const colours = ["#23408e", "#f2b705", "#e8578a", "#2bb673", "#4a78ff", "#ff7a45"];
  for (let i = 0; i < count; i++) {
    const bit = document.createElement("span");
    bit.style.cssText = `left:${x}px;top:${y}px;background:${colours[i % colours.length]};${i % 3 === 0 ? "border-radius:50%;width:7px;height:7px;" : ""}`;
    layer.appendChild(bit);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const dist = 70 + Math.random() * 90;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    const spin = (Math.random() - 0.5) * 720;
    bit.animate(
      [
        { transform: "translate(-50%, -50%) rotate(0deg) scale(0.6)", opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin / 2}deg) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy + 90}px)) rotate(${spin}deg) scale(0.9)`, opacity: 0 },
      ],
      { duration: 800 + Math.random() * 300, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
    );
  }
  setTimeout(() => layer.remove(), 1300);
}

/**
 * Pay → spinner → a tick that draws itself. The button shrinks to a circle while `onAction` runs.
 * If it throws, the button comes back and shakes; show the reason next to it.
 */
export function SuccessButton({ onAction, children, doneLabel = "Done", className }: { onAction: () => Promise<unknown> | unknown; children: ReactNode; doneLabel?: string; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
  const click = async () => {
    const el = ref.current;
    if (!el || state === "busy" || state === "done") return;
    el.style.width = `${el.offsetWidth}px`;
    void el.offsetWidth;
    el.style.width = `${el.offsetHeight}px`;
    setState("busy");
    try {
      await onAction();
      setState("done");
      later(() => {
        el.style.width = `${el.scrollWidth}px`;
        setState("idle");
        later(() => (el.style.width = ""), 400);
      }, 1800);
    } catch {
      el.style.width = "";
      setState("failed");
      later(() => setState("idle"), 500);
    }
  };
  return (
    <button ref={ref} type="button" className={cx("ui-btn", "ui-morph", `ui-morph--${state}`, className)} onClick={click} aria-busy={state === "busy" || undefined}>
      <span className="ui-morph-label">{children}</span>
      <span className="ui-morph-spin" aria-hidden="true" />
      <svg className="ui-morph-tick" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5.5 12.5l4.2 4.2L18.5 8" pathLength={1} />
      </svg>
      <span className="ui-sr" aria-live="polite">
        {state === "done" ? doneLabel : ""}
      </span>
    </button>
  );
}

/** For actions that can't be undone: the button fills while held, drains if let go early, and fires `onConfirm` when full. Space or Enter held works too. */
export function HoldButton({ onConfirm, ms = 1300, children, doneLabel = "Done", className }: { onConfirm: () => void; ms?: number; children: ReactNode; doneLabel?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "holding" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const start = () => {
    if (state !== "idle") return;
    setState("holding");
    timer.current = setTimeout(() => {
      setState("done");
      onConfirm();
      timer.current = setTimeout(() => setState("idle"), 1500);
    }, ms);
  };
  const stop = () => {
    if (state !== "holding") return;
    clearTimeout(timer.current);
    setState("idle");
  };
  const key = (e: KeyboardEvent, down: boolean) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (down && !e.repeat) start();
    if (!down) stop();
  };
  return (
    <button
      type="button"
      className={cx("ui-hold", state !== "idle" && `ui-hold--${state}`, className)}
      style={vars({ "--ui-hold-ms": `${ms}ms` })}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => key(e, true)}
      onKeyUp={(e) => key(e, false)}
    >
      <span className="ui-hold-fill" aria-hidden="true" />
      <span className="ui-hold-label" aria-live="polite">
        {state === "done" ? doneLabel : children}
      </span>
    </button>
  );
}

/** The wrapped element leans toward the pointer; an inner `.ui-magnet-label` leans a little further. Use on one call to action per screen. */
export function Magnetic({ children, strength = 0.3 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const off = () => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove("ui-magnet--live");
    el.style.removeProperty("--ui-mx");
    el.style.removeProperty("--ui-my");
  };
  return (
    <div
      ref={ref}
      className="ui-magnet"
      onPointerMove={(e) => {
        const el = ref.current;
        const target = el?.firstElementChild;
        if (!el || !target || prefersLessMotion()) return;
        const r = target.getBoundingClientRect();
        el.classList.add("ui-magnet--live");
        el.style.setProperty("--ui-mx", `${(e.clientX - (r.left + r.width / 2)) * strength}px`);
        el.style.setProperty("--ui-my", `${(e.clientY - (r.top + r.height / 2)) * strength}px`);
      }}
      onPointerLeave={off}
      onPointerUp={(e) => e.pointerType !== "mouse" && off()}
    >
      {children}
    </div>
  );
}

/** The button becomes its own progress bar while `run` reports progress (0–100), then turns into a Done button. Pressing Done resets it. */
export function ProgressButton({ run, children, doneLabel = "Done" }: { run: (progress: (percent: number) => void) => Promise<unknown>; children: ReactNode; doneLabel?: string }) {
  const [state, setState] = useState<"idle" | "load" | "done">("idle");
  const [pct, setPct] = useState(0);
  const click = async () => {
    if (state === "load") return;
    if (state === "done") {
      setState("idle");
      setPct(0);
      return;
    }
    setPct(0);
    setState("load");
    try {
      await run((p) => setPct(clamp(p, 0, 100)));
      setPct(100);
      setTimeout(() => setState("done"), 250);
    } catch {
      setState("idle");
      setPct(0);
    }
  };
  return (
    <span className="ui-upbtn-wrap">
      <button type="button" className={cx("ui-upbtn", `ui-upbtn--${state}`)} onClick={click} aria-busy={state === "load" || undefined}>
        <span className="ui-upbtn-fill" style={{ transform: `scaleX(${state === "idle" ? 0 : pct / 100})` }} aria-hidden="true" />
        <span className="ui-upbtn-label">{state === "done" ? doneLabel : children}</span>
      </button>
      <span className={cx("ui-upbtn-pct", state === "load" && "ui-upbtn-pct--on")} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-hidden={state !== "load"}>
        {Math.round(pct)}%
      </span>
    </span>
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/** An area that opens a menu growing out of the exact point tapped, so it feels attached to it. Enter or Space opens it from the keyboard; Escape closes it. */
export function OriginMenu({ items, children, label }: { items: MenuItem[]; children?: ReactNode; label: string }) {
  const pad = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; left: number; top: number; n: number } | null>(null);
  const [open, setOpen] = useState(false);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(wait.current), []);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => !pad.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, at]);
  const openAt = (x: number, y: number) => {
    const p = pad.current;
    if (!p) return;
    const W = p.clientWidth;
    const H = p.clientHeight;
    const w = menu.current?.offsetWidth ?? 160;
    const h = menu.current?.offsetHeight ?? 160;
    const place = () => {
      setAt((a) => ({ x, y, left: Math.max(4, x + w < W ? x : x - w), top: Math.max(4, y + h < H ? y : y - h), n: (a?.n ?? 0) + 1 }));
      setOpen(true);
    };
    if (open) {
      setOpen(false);
      clearTimeout(wait.current);
      wait.current = setTimeout(place, prefersLessMotion() ? 0 : 140);
    } else place();
  };
  return (
    <div
      ref={pad}
      className="ui-origin"
      tabIndex={0}
      role="group"
      aria-label={`${label}. Press Enter for actions.`}
      onClick={(e) => {
        if (menu.current?.contains(e.target as Node)) return;
        const r = pad.current!.getBoundingClientRect();
        openAt(e.clientX - r.left, e.clientY - r.top);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          pad.current?.focus();
        } else if ((e.key === "Enter" || e.key === " ") && e.target === pad.current) {
          e.preventDefault();
          openAt(pad.current.clientWidth / 2, pad.current.clientHeight / 2);
        } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
          const i = all.indexOf(document.activeElement as HTMLElement);
          all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
        }
      }}
    >
      {children}
      {at && <i key={at.n} className="ui-origin-dot" style={{ left: at.x, top: at.y }} aria-hidden="true" />}
      <div ref={menu} role="menu" aria-label={label} className={cx("ui-origin-menu", open && "ui-origin-menu--open")} style={at ? { left: at.left, top: at.top, transformOrigin: `${at.x - at.left}px ${at.y - at.top}px` } : undefined}>
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={cx("ui-origin-item", it.danger && "ui-origin-item--danger")}
            onClick={() => {
              setOpen(false);
              pad.current?.focus();
              it.onSelect();
            }}
          >
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Choosing ---------- */

/** A segmented control whose pill glides like a caterpillar: the leading edge first, then the tail. Arrow keys move between options. */
export function Segmented<K extends string>({ options, value, onChange, label }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  const place = useCallback(
    (animate: boolean) => {
      const b = box.current;
      const p = pill.current;
      if (!b || !p) return;
      const i = options.findIndex((o) => o.key === value);
      const btn = b.querySelectorAll<HTMLElement>("[role=tab]")[i];
      if (!btn) return;
      const from = options.findIndex((o) => o.key === prev.current);
      const e = "cubic-bezier(.55,0,.2,1)";
      p.style.transition = !animate || prefersLessMotion() ? "none" : i > from ? `right 320ms ${e}, left 340ms ${e} 130ms` : `left 320ms ${e}, right 340ms ${e} 130ms`;
      p.style.left = `${btn.offsetLeft}px`;
      p.style.right = `${b.clientWidth - btn.offsetLeft - btn.offsetWidth}px`;
      prev.current = value;
    },
    [options, value],
  );
  useLayoutEffect(() => place(prev.current !== value), [place, value]);
  const latest = useRef(place);
  latest.current = place;
  useEffect(() => {
    const b = box.current;
    if (!b || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => latest.current(false));
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  const keys = (e: KeyboardEvent) => {
    const i = options.findIndex((o) => o.key === value);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : -2;
    if (next === -2) return;
    e.preventDefault();
    const o = options[(next + options.length) % options.length]!;
    onChange(o.key);
    box.current?.querySelectorAll<HTMLElement>("[role=tab]")[options.indexOf(o)]?.focus();
  };
  return (
    <div ref={box} className="ui-seg" role="tablist" aria-label={label} onKeyDown={keys} style={vars({ "--ui-seg-n": options.length })}>
      <span ref={pill} className="ui-seg-pill" aria-hidden="true" />
      {options.map((o) => (
        <button key={o.key} type="button" role="tab" aria-selected={o.key === value} tabIndex={o.key === value ? 0 : -1} className={cx("ui-seg-option", o.key === value && "ui-seg-option--on")} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A range slider whose value bubble tilts with how fast it is dragged, then rights itself. */
export function TiltSlider({ value, onChange, min = 0, max = 100, step = 1, label, format = String }: { value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; label: string; format?: (n: number) => string }) {
  const bubble = useRef<HTMLOutputElement>(null);
  const m = useRef({ last: value, at: 0, target: 0, angle: 0, raf: 0 });
  useEffect(() => () => cancelAnimationFrame(m.current.raf), []);
  const kick = (n: number) => {
    const s = m.current;
    const now = performance.now();
    const dt = Math.max(8, now - (s.at || now - 16));
    const speed = ((n - s.last) / (max - min)) * 100 / dt;
    s.target = clamp(-speed * 90, -30, 30);
    s.last = n;
    s.at = now;
    if (prefersLessMotion() || s.raf) return;
    const loop = () => {
      s.angle += (s.target - s.angle) * 0.22;
      s.target *= 0.86;
      if (bubble.current) bubble.current.style.transform = `rotate(${s.angle}deg)`;
      if (Math.abs(s.angle) > 0.05 || Math.abs(s.target) > 0.05) s.raf = requestAnimationFrame(loop);
      else {
        if (bubble.current) bubble.current.style.transform = "";
        s.raf = 0;
      }
    };
    s.raf = requestAnimationFrame(loop);
  };
  const p = (value - min) / (max - min || 1);
  return (
    <div className="ui-tilt-slider">
      <output ref={bubble} className="ui-tilt-bubble" style={{ left: `calc(16px + ${p} * (100% - 32px))` }} aria-hidden="true">
        {format(value)}
      </output>
      <input
        type="range"
        className="ui-range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={format(value)}
        onChange={(e) => {
          const n = Number(e.target.value);
          kick(n);
          onChange(n);
        }}
      />
    </div>
  );
}

const HEART = "M50 88C20 66 4 48 4 28 4 14 15 4 28 4c10 0 18 6 22 14 4-8 12-14 22-14 13 0 24 10 24 24 0 20-16 38-46 60Z";
const wave = (level: number, amp: number, phase: number) => {
  const y0 = 94 - level * 100;
  let d = `M-10 ${y0}`;
  for (let x = -10; x <= 110; x += 5) d += `L${x} ${(y0 + amp * Math.sin((x / 100) * Math.PI * 2.4 + phase)).toFixed(2)}`;
  return `${d}L110 100L-10 100Z`;
};

/** A like button that fills like water, with a slosh before it settles. Shows the count rolling when given. */
export function LikeButton({ liked, onChange, count, label = "Like" }: { liked: boolean; onChange: (liked: boolean) => void; count?: number; label?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const path = useRef<SVGPathElement>(null);
  const level = useRef(liked ? 1 : 0);
  const raf = useRef(0);
  const first = useRef(true);
  const [pop, setPop] = useState(0);
  useEffect(() => {
    const el = path.current;
    if (!el) return;
    const to = liked ? 1 : 0;
    if (first.current || prefersLessMotion()) {
      first.current = false;
      level.current = to;
      el.setAttribute("d", wave(to, 0, 0));
      return;
    }
    cancelAnimationFrame(raf.current);
    const from = level.current;
    const t0 = performance.now();
    const dur = to > from ? 900 : 520;
    const frame = (now: number) => {
      const t = now - t0;
      const k = Math.min(1, t / dur);
      level.current = from + (to - from) * (1 - (1 - k) ** 3);
      const amp = (to > from ? 8 : 4) * Math.exp(-t / 520) * (level.current > 0.02 ? 1 : 0);
      el.setAttribute("d", wave(level.current, amp, t / 90));
      if (t < 2400) raf.current = requestAnimationFrame(frame);
      else el.setAttribute("d", wave(level.current, 0, 0));
    };
    raf.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf.current);
  }, [liked]);
  return (
    <span className="ui-like-wrap">
      <button
        type="button"
        className={cx("ui-like", liked && "ui-like--on")}
        aria-pressed={liked}
        aria-label={label}
        onClick={() => {
          if (!liked) setPop((n) => n + 1);
          onChange(!liked);
        }}
      >
        <svg key={pop} viewBox="0 0 100 92" className={cx(pop > 0 && liked && "ui-like-pop")} aria-hidden="true">
          <defs>
            <clipPath id={`${id}c`}>
              <path d={HEART} />
            </clipPath>
            <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ff8fa3" />
              <stop offset="1" stopColor="#ff3d5e" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${id}c)`}>
            <path ref={path} fill={`url(#${id}g)`} d={wave(level.current, 0, 0)} />
          </g>
          <path d={HEART} fill="none" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
        </svg>
      </button>
      {count !== undefined && <RollingNumber value={count} />}
    </span>
  );
}

/* ---------- Inputs and forms ---------- */

/** A field whose placeholder shrinks and slides up into its label on focus. */
export function FloatField({ label, error, className, id: given, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null }) {
  const auto = useId();
  const id = given ?? auto;
  return (
    <div className={cx("ui-float", error && "ui-field--bad")}>
      <input id={id} {...input} placeholder=" " className={cx("ui-input", "ui-float-input", className)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined} />
      <label htmlFor={id}>{label}</label>
      {error && (
        <span id={`${id}-e`} className="ui-error">
          {error}
        </span>
      )}
    </div>
  );
}

/** 0 (empty) to 4 (strong): length and the mix of lower case, capitals, digits and symbols. */
export function passwordScore(pw: string): 0 | 1 | 2 | 3 | 4 {
  if (!pw) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const raw = Number(pw.length >= 8) + Number(pw.length >= 12) + Number(kinds >= 3) + Number(kinds === 4 && pw.length >= 10);
  return Math.max(1, raw) as 1 | 2 | 3 | 4;
}
const STRENGTH = ["", "Weak", "Fair", "Good", "Strong"];

/** A bar that fills and turns from red to amber to green as a password gets stronger. */
export function StrengthMeter({ value }: { value: string }) {
  const score = passwordScore(value);
  return (
    <div className="ui-strength" data-score={score}>
      <span className="ui-strength-track" aria-hidden="true">
        <span className="ui-strength-bar" style={{ transform: `scaleX(${score / 4})` }} />
      </span>
      <span className="ui-strength-label" aria-live="polite">
        {STRENGTH[score]}
      </span>
    </div>
  );
}

/** A password field with an eye that blinks when it shows or hides the password. */
export function PasswordInput({ className, ...input }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [show, setShow] = useState(false);
  const [blinks, setBlinks] = useState(0);
  return (
    <div className="ui-pw">
      <input {...input} type={show ? "text" : "password"} className={cx("ui-input", className)} />
      <button
        type="button"
        className="ui-pw-eye"
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
        onClick={() => {
          setShow(!show);
          setBlinks((n) => n + 1);
        }}
      >
        <svg key={blinks} viewBox="0 0 24 24" className={cx("ui-eye", blinks > 0 && "ui-eye--blink", show && "ui-eye--open")} aria-hidden="true">
          <g className="ui-eye-ball">
            <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </g>
          <path className="ui-eye-slash" d="M4 4l16 16" pathLength={1} />
        </svg>
      </button>
    </div>
  );
}

/** One box per digit. Each digit pops in, focus moves on by itself, pasting a whole code works, Backspace goes back. */
export function OtpInput({ length = 6, value, onChange, onComplete, label = "One-time code" }: { length?: number; value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; label?: string }) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // The value as of the last keystroke: focus moves before React re-renders with it.
  const latest = useRef(value);
  latest.current = value;
  const focus = (i: number) => boxes.current[clamp(i, 0, length - 1)]?.focus();
  const change = (next: string) => {
    latest.current = next;
    onChange(next);
  };
  const put = (i: number, typed: string) => {
    const d = typed.replace(/\D/g, "");
    if (!d) return;
    const now = latest.current;
    const next = (now.slice(0, i) + d + now.slice(i + d.length)).slice(0, length);
    change(next);
    focus(i + d.length);
    if (next.length === length) onComplete?.(next);
  };
  const keys = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const now = latest.current;
      if (now[i]) change(now.slice(0, i));
      else if (i > 0) {
        change(now.slice(0, i - 1));
        focus(i - 1);
      }
    } else if (e.key === "ArrowLeft") focus(i - 1);
    else if (e.key === "ArrowRight") focus(Math.min(i + 1, latest.current.length));
  };
  return (
    <div className="ui-otp" role="group" aria-label={label}>
      {Array.from({ length }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            boxes.current[i] = el;
          }}
          className={cx("ui-otp-box", value[i] && "ui-otp-box--filled")}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1} of ${length}`}
          value={value[i] ?? ""}
          onFocus={(e) => (i > latest.current.length ? focus(latest.current.length) : e.currentTarget.select())}
          onChange={(e) => put(i, e.target.value)}
          onKeyDown={(e) => keys(i, e)}
        />
      ))}
    </div>
  );
}

/** A ring that fills as text grows, then turns amber, and red and pulsing near the limit, with the characters left. */
export function CharCount({ value, max }: { value: string; max: number }) {
  const left = max - value.length;
  const state = left < 0 ? "over" : left <= Math.max(5, Math.round(max * 0.1)) ? "near" : "ok";
  const c = 2 * Math.PI * 9;
  return (
    <span className={cx("ui-count", `ui-count--${state}`)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle className="ui-count-track" cx="12" cy="12" r="9" />
        <circle className="ui-count-fill" cx="12" cy="12" r="9" style={{ strokeDasharray: c, strokeDashoffset: c * (1 - clamp(value.length / max, 0, 1)) }} />
      </svg>
      {state !== "ok" && <span className="ui-count-left" aria-hidden="true">{left}</span>}
      <span className="ui-sr">{left < 0 ? `${-left} characters over the limit` : `${left} characters left`}</span>
    </span>
  );
}

/** The search icon stretches into the field, rather than a new box appearing. Escape or × closes and clears it. */
export function ExpandingSearch({ value, onChange, placeholder = "Search", label = "Search" }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  const [open, setOpen] = useState(Boolean(value));
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => input.current?.focus(), prefersLessMotion() ? 0 : 300);
    return () => clearTimeout(t);
  }, [open]);
  const close = () => {
    setOpen(false);
    onChange("");
    opener.current?.focus();
  };
  return (
    <div className={cx("ui-search", open && "ui-search--open")} role="search">
      <button ref={opener} type="button" className="ui-search-icon" aria-label={label} aria-expanded={open} tabIndex={open ? -1 : 0} onClick={() => setOpen(true)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-4-4" />
        </svg>
      </button>
      <input ref={input} type="search" className="ui-search-input" value={value} placeholder={placeholder} aria-label={label} tabIndex={open ? 0 : -1} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Escape" && close()} />
      <button type="button" className="ui-search-x" aria-label={`Close ${label.toLowerCase()}`} tabIndex={open ? 0 : -1} onClick={close}>
        ×
      </button>
    </div>
  );
}

/* ---------- Lists and cards ---------- */

/** Loading placeholders shimmer, then the real content fades up in their place, one part after another. */
export function Handoff({ loading, skeleton, children }: { loading: boolean; skeleton?: ReactNode; children: ReactNode }) {
  return (
    <div className={cx("ui-handoff", !loading && "ui-handoff--ready")} aria-busy={loading || undefined}>
      <div className="ui-handoff-skel" aria-hidden="true">
        {skeleton ?? (
          <div className="ui-skeleton">
            <span style={{ width: "55%" }} />
            <span style={{ width: "85%" }} />
          </div>
        )}
      </div>
      <div className="ui-handoff-real" inert={loading}>
        {children}
      </div>
    </div>
  );
}

/** The card turns slightly toward the pointer in 3D and a shine follows it. Add `ui-card` (or your own surface) with className. */
export function TiltCard({ children, max = 7, className }: { children: ReactNode; max?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reset = () => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove("ui-tilt--live");
    for (const p of ["--ui-rx", "--ui-ry"]) el.style.removeProperty(p);
  };
  return (
    <div
      ref={ref}
      className={cx("ui-tilt", className)}
      onPointerMove={(e) => {
        const el = ref.current;
        if (!el || e.pointerType === "touch" || prefersLessMotion()) return;
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        el.classList.add("ui-tilt--live");
        el.style.setProperty("--ui-rx", `${(0.5 - py) * max * 2}deg`);
        el.style.setProperty("--ui-ry", `${(px - 0.5) * max * 2}deg`);
        el.style.setProperty("--ui-sx", `${px * 100}%`);
        el.style.setProperty("--ui-sy", `${py * 100}%`);
      }}
      onPointerLeave={reset}
    >
      {children}
    </div>
  );
}

export interface SwipeAction {
  label: string;
  onClick: () => void;
  tone?: "bad" | "info";
}

/** Swipe a row left to show its actions; they grow as it is dragged, with resistance past the end. Arrow Left / Right do the same from the keyboard. */
export function SwipeRow({ children, actions, label }: { children: ReactNode; actions: SwipeAction[]; label: string }) {
  const width = actions.length * 80;
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; base: number; id: number; horizontal: boolean | null } | null>(null);
  const open = x <= -width / 2;
  const resist = (raw: number) => (raw > 0 ? raw * 0.2 : raw < -width ? -width + (raw + width) * 0.25 : raw);
  return (
    <div className="ui-swipe" style={vars({ "--ui-swipe-w": `${width}px`, "--ui-swipe-k": clamp(-x / width, 0, 1.2) })}>
      <div className="ui-swipe-actions">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={cx("ui-swipe-action", a.tone && `ui-swipe-action--${a.tone}`)}
            tabIndex={open ? 0 : -1}
            onClick={() => {
              setX(0);
              a.onClick();
            }}
          >
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      <div
        className={cx("ui-swipe-front", dragging && "ui-swipe-front--drag")}
        style={{ transform: `translateX(${x}px)` }}
        tabIndex={0}
        aria-label={`${label}. Arrow Left shows ${actions.map((a) => a.label.toLowerCase()).join(" and ")}.`}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setX(-width);
          if (e.key === "ArrowRight" || e.key === "Escape") setX(0);
        }}
        onPointerDown={(e) => {
          start.current = { x: e.clientX, y: e.clientY, base: x, id: e.pointerId, horizontal: null };
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (s.horizontal === null && Math.hypot(dx, dy) > 6) {
            s.horizontal = Math.abs(dx) > Math.abs(dy);
            if (s.horizontal) {
              e.currentTarget.setPointerCapture(s.id);
              setDragging(true);
            }
          }
          if (s.horizontal) setX(resist(s.base + dx));
        }}
        onPointerUp={() => {
          const s = start.current;
          start.current = null;
          if (!s?.horizontal) return;
          setDragging(false);
          setX((v) => (v < -width / 2 ? -width : 0));
        }}
        onPointerCancel={() => {
          start.current = null;
          setDragging(false);
          setX(0);
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** Drag the grip to reorder: the card lifts and tilts, the others slide aside. Arrow Up / Down on the grip move it from the keyboard. */
export function ReorderList<T>({ items, getKey, render, onReorder, label }: { items: T[]; getKey: (t: T) => string; render: (t: T) => ReactNode; onReorder: (next: T[]) => void; label: string }) {
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number } | null>(null);
  const [settling, setSettling] = useState(false);
  const [said, setSaid] = useState("");
  const geo = useRef<{ startY: number; tops: number[]; heights: number[]; step: number } | null>(null);
  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = items.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it as T);
    setSettling(true);
    onReorder(next);
    requestAnimationFrame(() => requestAnimationFrame(() => setSettling(false)));
    setSaid(`Moved to position ${to + 1} of ${items.length}.`);
  };
  const shift = (i: number) => {
    if (!drag || !geo.current || i === drag.from) return 0;
    const h = geo.current.step;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -h;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return h;
    return 0;
  };
  return (
    <>
      <ul ref={list} className={cx("ui-reorder", drag && "ui-reorder--dragging", settling && "ui-reorder--settling")} aria-label={label}>
        {items.map((t, i) => {
          const lifted = drag?.from === i;
          return (
            <li key={getKey(t)} className={cx("ui-reorder-item", lifted && "ui-reorder-item--lifted")} style={{ transform: lifted ? `translateY(${drag?.dy ?? 0}px) scale(1.03) rotate(-1.2deg)` : `translateY(${shift(i)}px)` }}>
              <button
                type="button"
                className="ui-reorder-grip"
                aria-label={`Move item ${i + 1} of ${items.length}. Use Arrow Up and Arrow Down.`}
                onPointerDown={(e) => {
                  const lis = [...(list.current?.children ?? [])] as HTMLElement[];
                  const rects = lis.map((li) => li.getBoundingClientRect());
                  const r0 = rects[0];
                  const r1 = rects[1];
                  geo.current = { startY: e.clientY, tops: rects.map((r) => r.top), heights: rects.map((r) => r.height), step: r0 && r1 ? r1.top - r0.top : (r0?.height ?? 0) };
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ from: i, to: i, dy: 0 });
                }}
                onPointerMove={(e) => {
                  const g = geo.current;
                  if (!drag || !g) return;
                  const dy = e.clientY - g.startY;
                  const centre = (g.tops[drag.from] ?? 0) + (g.heights[drag.from] ?? 0) / 2 + dy;
                  let to = 0;
                  g.tops.forEach((top, k) => {
                    if (k !== drag.from && centre > top + (g.heights[k] ?? 0) / 2) to = k < drag.from ? k + 1 : k;
                  });
                  if (centre < (g.tops[0] ?? 0)) to = 0;
                  setDrag({ ...drag, dy, to: clamp(to, 0, items.length - 1) });
                }}
                onPointerUp={() => {
                  if (drag) move(drag.from, drag.to);
                  setDrag(null);
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
                  if (to < 0 || to >= items.length || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  move(i, to);
                  requestAnimationFrame(() => (list.current?.children[to]?.querySelector(".ui-reorder-grip") as HTMLElement | null)?.focus());
                }}
              >
                <svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true">
                  {[3, 9, 15].map((y) => [3, 9].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
                </svg>
              </button>
              <div className="ui-reorder-body">{render(t)}</div>
            </li>
          );
        })}
      </ul>
      <span className="ui-sr" aria-live="polite">
        {said}
      </span>
    </>
  );
}

const resistance = (d: number, max: number) => Math.sign(d) * max * (1 - Math.exp(-Math.abs(d) / (max * 1.6)));

/** A scrolling box you can pull down from the top: a drop stretches as you pull, snaps back and spins while `onRefresh` runs. */
export function PullToRefresh({ onRefresh, children, height = "16rem", label = "Pull to refresh" }: { onRefresh: () => Promise<unknown>; children: ReactNode; height?: string; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const [phase, setPhase] = useState<"idle" | "pulling" | "refreshing">("idle");
  const pullRef = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const threshold = 64;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let startY: number | null = null;
    const set = (v: number) => {
      pullRef.current = v;
      setPull(v);
    };
    const begin = (y: number) => {
      if (el.scrollTop > 0 || phaseRef.current === "refreshing") return;
      startY = y;
    };
    const moveTo = (y: number, e: Event) => {
      if (startY === null) return;
      const d = y - startY;
      if (d <= 0 || el.scrollTop > 0) {
        if (pullRef.current) set(0);
        return;
      }
      if (e.cancelable) e.preventDefault();
      setPhase("pulling");
      set(resistance(d, 120));
    };
    const end = async () => {
      if (startY === null) return;
      startY = null;
      if (pullRef.current >= threshold) {
        setPhase("refreshing");
        set(48);
        try {
          await refresh.current();
        } finally {
          setPhase("idle");
          set(0);
        }
      } else {
        setPhase("idle");
        set(0);
      }
    };
    const ts = (e: TouchEvent) => begin(e.touches[0]?.clientY ?? 0);
    const tm = (e: TouchEvent) => moveTo(e.touches[0]?.clientY ?? 0, e);
    const pd = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      begin(e.clientY);
      const pm = (ev: PointerEvent) => moveTo(ev.clientY, ev);
      const pu = () => {
        window.removeEventListener("pointermove", pm);
        window.removeEventListener("pointerup", pu);
        void end();
      };
      window.addEventListener("pointermove", pm);
      window.addEventListener("pointerup", pu);
    };
    el.addEventListener("touchstart", ts, { passive: true });
    el.addEventListener("touchmove", tm, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("pointerdown", pd);
    return () => {
      el.removeEventListener("touchstart", ts);
      el.removeEventListener("touchmove", tm);
      el.removeEventListener("touchend", end);
      el.removeEventListener("pointerdown", pd);
    };
  }, []);
  const k = clamp(pull / 120, 0, 1);
  return (
    <div className={cx("ui-ptr", `ui-ptr--${phase}`)} style={vars({ "--ui-ptr-h": height })} aria-busy={phase === "refreshing" || undefined}>
      <div className="ui-ptr-drop" aria-hidden="true" style={{ transform: phase === "refreshing" ? "translate(-50%, 14px)" : `translate(-50%, ${pull * 0.45 - 28}px) scale(${1 - k * 0.3}, ${1 + k * 0.7})`, opacity: pull > 4 || phase === "refreshing" ? 1 : 0 }}>
        <span className="ui-spinner" />
      </div>
      <div ref={box} className="ui-ptr-scroll" tabIndex={0} aria-label={label}>
        <div className="ui-ptr-content" style={{ transform: pull ? `translateY(${pull}px)` : undefined }}>
          {children}
        </div>
      </div>
      <span className="ui-sr" aria-live="polite">
        {phase === "refreshing" ? "Refreshing" : ""}
      </span>
    </div>
  );
}

/** A scrolling box whose content stretches with resistance past either end, then springs back (for desktops and Android, where the system doesn't). */
export function RubberBand({ children, height = "14rem", label = "List" }: { children: ReactNode; height?: string; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    const content = inner.current;
    if (!el || !content) return;
    let raw = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let startY: number | null = null;
    const atTop = () => el.scrollTop <= 0;
    const atEnd = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    const show = (v: number, live: boolean) => {
      content.style.transition = live ? "none" : "";
      content.style.transform = v ? `translateY(${resistance(v, 80)}px)` : "";
    };
    const release = () => {
      raw = 0;
      show(0, false);
    };
    const wheel = (e: WheelEvent) => {
      if (prefersLessMotion()) return;
      if ((e.deltaY < 0 && atTop()) || (e.deltaY > 0 && atEnd())) {
        raw -= e.deltaY;
        show(raw, true);
        clearTimeout(settle);
        settle = setTimeout(release, 120);
      }
    };
    const ts = (e: TouchEvent) => {
      startY = e.touches[0]?.clientY ?? null;
    };
    const tm = (e: TouchEvent) => {
      if (startY === null || prefersLessMotion()) return;
      const d = (e.touches[0]?.clientY ?? 0) - startY;
      if ((d > 0 && atTop()) || (d < 0 && atEnd())) {
        if (e.cancelable) e.preventDefault();
        raw = d;
        show(raw, true);
      }
    };
    const te = () => {
      startY = null;
      release();
    };
    el.addEventListener("wheel", wheel, { passive: true });
    el.addEventListener("touchstart", ts, { passive: true });
    el.addEventListener("touchmove", tm, { passive: false });
    el.addEventListener("touchend", te);
    return () => {
      clearTimeout(settle);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", ts);
      el.removeEventListener("touchmove", tm);
      el.removeEventListener("touchend", te);
    };
  }, []);
  return (
    <div ref={box} className="ui-rubber" style={vars({ "--ui-rubber-h": height })} tabIndex={0} aria-label={label}>
      <div ref={inner} className="ui-rubber-content">
        {children}
      </div>
    </div>
  );
}

/* ---------- Navigation and feedback ---------- */

/**
 * Shared element transition: `to` grows out of `from` (an element or its box), so people never lose track of what they opened.
 * Call it right after the detail renders (in a layout effect); call it the other way round when closing. Parts marked
 * `data-morph-fade` fade in once the move is under way.
 */
export function morph(from: Element | DOMRect, to: HTMLElement, ms = 380) {
  if (prefersLessMotion()) return;
  const a = from instanceof Element ? from.getBoundingClientRect() : from;
  const b = to.getBoundingClientRect();
  if (!b.width || !b.height) return;
  const easing = "cubic-bezier(.2,.8,.2,1)";
  to.animate([{ transformOrigin: "top left", transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})` }, { transformOrigin: "top left", transform: "none" }], { duration: ms, easing });
  to.querySelectorAll("[data-morph-fade]").forEach((el) => el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: ms * 0.6, delay: ms * 0.45, easing, fill: "backwards" }));
}

/** A bottom tab bar: the tapped tab's icon jumps and fills in, and a dot slides under it. */
export function BottomNav<K extends string>({ items, value, onChange, label }: { items: { key: K; label: string; icon: ReactNode }[]; value: K; onChange: (k: K) => void; label: string }) {
  const [taps, setTaps] = useState(0);
  const at = Math.max(0, items.findIndex((i) => i.key === value));
  return (
    <nav className="ui-bnav" aria-label={label} style={vars({ "--ui-bnav-n": items.length, "--ui-bnav-at": at })}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <button
            key={it.key}
            type="button"
            className={cx("ui-bnav-item", on && "ui-bnav-item--on")}
            aria-current={on ? "page" : undefined}
            onClick={() => {
              if (!on) setTaps((n) => n + 1);
              onChange(it.key);
            }}
          >
            <span key={on ? `on${taps}` : "off"} className={cx("ui-bnav-icon", on && taps > 0 && "ui-bnav-icon--hop")} aria-hidden="true">
              {it.icon}
            </span>
            <span className="ui-bnav-label">{it.label}</span>
          </button>
        );
      })}
      <span className="ui-bnav-slot" aria-hidden="true">
        <span className="ui-bnav-dot" />
      </span>
    </nav>
  );
}

/** A number whose digits roll like an odometer when it changes (likes, balances, counts). */
export function RollingNumber({ value, format = (n: number) => n.toLocaleString("en-IN") }: { value: number; format?: (n: number) => string }) {
  const text = format(value);
  const chars = [...text];
  return (
    <span className="ui-roll">
      <span className="ui-sr">{text}</span>
      <span aria-hidden="true" className="ui-roll-digits">
        {chars.map((ch, i) => {
          const fromRight = chars.length - i;
          return /\d/.test(ch) ? (
            <span key={`d${fromRight}`} className="ui-roll-col">
              <span className="ui-roll-strip" style={{ transform: `translateY(${-Number(ch) * 10}%)` }}>
                {"0123456789".split("").map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          ) : (
            <span key={`s${fromRight}`}>{ch}</span>
          );
        })}
      </span>
    </span>
  );
}

/**
 * After a delete: a toast slides up with a line that shrinks while there is time to undo. Hovering or focusing it pauses the time.
 * `onExpire` runs when the time is up: do the real delete then.
 */
export function UndoToast({ open, message, onUndo, onExpire, ms = 5000, undoLabel = "Undo", fixed = true }: { open: boolean; message: ReactNode; onUndo: () => void; onExpire: () => void; ms?: number; undoLabel?: string; fixed?: boolean }) {
  if (!open) return null;
  return (
    <div className={cx("ui-undo", fixed && "ui-undo--fixed")} role="status" style={vars({ "--ui-undo-ms": `${ms}ms` })}>
      <span className="ui-undo-text">{message}</span>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--small" onClick={onUndo}>
        {undoLabel}
      </button>
      <span className="ui-undo-bar" aria-hidden="true" onAnimationEnd={onExpire} />
    </div>
  );
}
