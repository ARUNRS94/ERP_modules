/*
 * The motion engine behind /ui/motion: the tokens, staggered fade-up, page swap, gliding rows and the
 * tab pill from docs/UI-REFERENCE.md, written with the Web Animations API instead of Framer Motion.
 * Every timing is multiplied by the page's slow-motion factor, and every move is skipped when reduced
 * motion is on (the device setting, or the preview switch on the page).
 */
import { flushSync } from "react-dom";

export const DUR = {
  fast: 200,
  hover: 240,
  exit: 260,
  label: 300,
  popover: 320,
  card: 360,
  sidebarOut: 420,
  sidebarIn: 480,
  modal: 460,
  drawer: 540,
  page: 620,
  glide: 620,
  liquid: 640,
  progress: 1000,
  hold: 1100,
  number: 1200,
} as const;

export const EASE = {
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  enter: "cubic-bezier(0.22, 1, 0.36, 1)",
  exit: "cubic-bezier(0.4, 0, 1, 1)",
  spring: "cubic-bezier(0.3, 1.5, 0.5, 1)",
} as const;

/** Slow motion and reduced motion, read from the `.inr` root the element sits in. */
export function settings(el: Element | null) {
  const root = el?.closest(".inr");
  return {
    slow: Number(root?.getAttribute("data-slow") ?? 1) || 1,
    reduce: root?.classList.contains("inr--reduce") ?? false,
  };
}

/** A duration in ms, scaled by slow motion. */
export const ms = (el: Element | null, n: number) => n * settings(el).slow;

/** el.animate with slow motion applied; returns null when reduced motion is on, unless `fadeOnly` keeps a plain fade. */
export function play(el: Element | null, frames: Keyframe[], o: KeyframeAnimationOptions & { duration: number; always?: boolean }) {
  if (!el) return null;
  const s = settings(el);
  if (s.reduce && !o.always) return null;
  const { always: _a, ...opts } = o;
  return el.animate(frames, { ...opts, duration: o.duration * s.slow, delay: (o.delay ?? 0) * s.slow });
}

const finePointer = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;

/* ---------- Staggered fade-up (entrance.ts) ---------- */

type Move = { sel: string; y?: number; x?: number; scale?: number; blur?: boolean; fade?: boolean; bar?: boolean; spring?: boolean; delay?: number; dur: number };

/** First match wins, as in the reference's MOVES list. */
export const MOVES: Move[] = [
  { sel: ".crumb, .page-h1, .tabs, .toolbar, .section-title", y: 16, blur: true, dur: 0.55 },
  { sel: ".stat, .pcard, .panel-card", y: 16, scale: 0.985, blur: true, dur: 0.62 },
  { sel: ".col, .kcard, .cal-day, .unsched, .tl-frame, .ws-card", y: 16, scale: 0.985, dur: 0.62 },
  { sel: ".rows", fade: true, dur: 0.45 },
  { sel: ".row, .sub, .comment, .agenda-day, .empty, .add-task", y: 16, dur: 0.55 },
  { sel: ".line, .act, .notif", y: 10, delay: 0.1, dur: 0.5 },
  { sel: ".cal-task", y: 8, scale: 0.9, spring: true, delay: 0.15, dur: 0.5 },
  { sel: ".tl-bar", bar: true, delay: 0.15, dur: 0.7 },
  { sel: ".tl-label", fade: true, delay: 0.45, dur: 0.35 },
  { sel: ".tl-name", x: -12, delay: 0.1, dur: 0.5 },
];

const ALL = MOVES.map((m) => m.sel).join(", ");
export const STEP = 0.06;
export const MAX_WAVE = 0.75;
export const LIMIT = 90;

function fromFrame(m: Move, blur: boolean): Keyframe {
  if (m.fade) return { opacity: 0 };
  if (m.bar) return { opacity: 0, transform: "scaleX(0.2)" };
  const t = `translate(${m.x ?? 0}px, ${m.y ?? 0}px)${m.scale ? ` scale(${m.scale})` : ""}`;
  return blur && m.blur ? { opacity: 0, transform: t, filter: "blur(6px)" } : { opacity: 0, transform: t };
}

function toFrame(m: Move, blur: boolean): Keyframe {
  if (m.fade) return { opacity: 1 };
  if (m.bar) return { opacity: 1, transform: "scaleX(1)" };
  return blur && m.blur ? { opacity: 1, transform: "none", filter: "blur(0)" } : { opacity: 1, transform: "none" };
}

/** Plays one piece's move, as if it were the only piece arriving. */
export function enterOne(el: HTMLElement, extraDelay = 0) {
  const m = MOVES.find((x) => el.matches(x.sel));
  if (!m) return null;
  const blur = finePointer();
  if (m.bar) el.style.transformOrigin = "left center";
  return play(el, [fromFrame(m, blur), toFrame(m, blur)], {
    duration: m.dur * 1000,
    delay: ((m.delay ?? 0) + extraDelay) * 1000,
    easing: m.spring ? EASE.spring : EASE.enter,
    fill: "backwards",
  });
}

/**
 * Pieces rise one by one in reading order: line by line, left to right. Pieces outside `view` are
 * skipped; at most 90 pieces; the gap shrinks so the last piece starts within 0.75 s.
 */
export function enter(root: HTMLElement, view: HTMLElement = root) {
  if (settings(root).reduce) return [];
  const box = view.getBoundingClientRect();
  const pieces = [...root.querySelectorAll<HTMLElement>(ALL)]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right)
    .sort((a, b) => (Math.abs(a.r.top - b.r.top) < 8 ? a.r.left - b.r.left : a.r.top - b.r.top))
    .slice(0, LIMIT);
  const step = pieces.length > 1 ? Math.min(STEP, MAX_WAVE / (pieces.length - 1)) : 0;
  return pieces.map(({ el }, i) => {
    const a = enterOne(el, i * step);
    if (a) el.addEventListener("pointerdown", () => a.finish(), { once: true });
    return a;
  });
}

/** Something added later arrives alone, dropping in from above. */
export function arrive(el: HTMLElement | null) {
  return play(el, [{ opacity: 0, transform: "translateY(-10px)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: EASE.enter });
}

/** Labels that change swell to 116% and back. */
export function beat(el: HTMLElement | null) {
  return play(el, [{ transform: "scale(1)" }, { transform: "scale(1.16)", offset: 0.4 }, { transform: "scale(1)" }], { duration: 440, easing: EASE.standard });
}

/* ---------- Gliding rows (glideTasks) ---------- */

/**
 * Records where each `[data-glide]` item is, runs the change synchronously, then glides every item from its
 * old place to its new one, 540 ms. New items rise in; that's the "single arrival".
 */
export function glide(container: HTMLElement | null, change: () => void) {
  if (!container) return change();
  const before = new Map<string, DOMRect>();
  container.querySelectorAll<HTMLElement>("[data-glide]").forEach((el) => before.set(el.dataset.glide!, el.getBoundingClientRect()));
  flushSync(change);
  container.querySelectorAll<HTMLElement>("[data-glide]").forEach((el) => {
    const old = before.get(el.dataset.glide!);
    const now = el.getBoundingClientRect();
    if (!old) {
      play(el, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: EASE.enter });
      return;
    }
    const dx = old.left - now.left;
    const dy = old.top - now.top;
    if (dx || dy) play(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: DUR.drawer, easing: EASE.enter });
  });
}

/* ---------- Tab pill (Glide) ---------- */

/**
 * Moves the black pill under the active item: the leading edge runs ahead so the pill stretches over
 * both tabs, then the trailing edge catches up. 620 ms. The pill is one of the reference's
 * exceptions to "transform and opacity only".
 */
export function placePill(pill: HTMLElement | null, target: HTMLElement | null, animate: boolean) {
  if (!pill || !target) return;
  const left = target.offsetLeft;
  const width = target.offsetWidth;
  const oldLeft = pill.offsetLeft;
  const oldWidth = pill.offsetWidth;
  pill.style.left = `${left}px`;
  pill.style.width = `${width}px`;
  if (!animate || !oldWidth || oldLeft === left) return;
  const s = settings(pill);
  if (s.reduce) return;
  const unionLeft = Math.min(oldLeft, left);
  const unionWidth = Math.max(oldLeft + oldWidth, left + width) - unionLeft;
  pill.animate(
    [
      { left: `${oldLeft}px`, width: `${oldWidth}px` },
      { left: `${unionLeft}px`, width: `${unionWidth}px`, offset: 0.42 },
      { left: `${left}px`, width: `${width}px` },
    ],
    { duration: DUR.glide * s.slow, easing: EASE.enter },
  );
}

/* ---------- Counting numbers ---------- */

/** Counts from 0 (or `from`) to `to` over 1200 ms, fast then slow. */
export function countUp(el: HTMLElement | null, to: number, from = 0, format = (n: number) => Math.round(n).toLocaleString("en-GB")) {
  if (!el) return () => {};
  const s = settings(el);
  if (s.reduce) {
    el.textContent = format(to);
    return () => {};
  }
  const total = DUR.number * s.slow;
  const start = performance.now();
  let raf = 0;
  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / total);
    const eased = 1 - Math.pow(1 - p, 4);
    el.textContent = format(from + (to - from) * eased);
    if (p < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/** Point the menu or dialog grows from: where it was pressed, relative to the element. */
export function originFrom(e: { clientX: number; clientY: number } | null, el: HTMLElement) {
  if (!e) return "50% 0";
  // Measure at full size: the opening animation has already shrunk the element.
  el.style.animation = "none";
  const r = el.getBoundingClientRect();
  el.style.animation = "";
  return `${e.clientX - r.left}px ${e.clientY - r.top}px`;
}

/** Short vibration where the device supports it (Android); iPhones ignore it. */
export const buzz = (n = 12) => {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(n);
};
