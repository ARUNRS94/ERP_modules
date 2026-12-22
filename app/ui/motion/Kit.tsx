"use client";

/* Small pieces shared by the live app and the element demos: tabs with the gliding pill, labels that beat, counting numbers, task circles, switches. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EASE, beat, countUp, placePill, play } from "./engine";
import { Icon, type IconName } from "./Icons";

export type TabItem = { id: string; label: string; icon?: IconName };

/** `.tabs` or `.seg`: the chosen item is a black pill that glides; its icon hops 3 px. */
export function Tabs({ items, value, onChange, seg, label }: { items: TabItem[]; value: string; onChange: (id: string) => void; seg?: boolean; label: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const target = bar.current?.querySelector<HTMLElement>(`[data-id="${value}"]`) ?? null;
    placePill(pill.current, target, placed.current);
    if (placed.current) {
      play(target?.querySelector(".ico") ?? null, [{ transform: "none" }, { transform: "translateY(-3px)", offset: 0.4 }, { transform: "none" }], { duration: 510, easing: EASE.spring });
    }
    placed.current = true;
  }, [value]);

  useEffect(() => {
    const again = () => placePill(pill.current, bar.current?.querySelector<HTMLElement>(`[data-id="${value}"]`) ?? null, false);
    const ro = new ResizeObserver(again);
    if (bar.current) ro.observe(bar.current);
    return () => ro.disconnect();
  }, [value]);

  return (
    <div className={seg ? "seg" : "tabs"} role="tablist" aria-label={label} ref={bar}>
      <span className="glide" ref={pill} aria-hidden="true" />
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" data-id={t.id} aria-selected={t.id === value} className={t.id === value ? "active" : ""} onClick={() => onChange(t.id)}>
          {t.icon && <Icon name={t.icon} size={15} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Wraps a label (pill, priority, count, date) so it swells to 116% when `value` changes. */
export function Beat({ value, className, children }: { value: unknown; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    beat(ref.current);
  }, [value]);
  return (
    <span ref={ref} className={className}>
      {children}
    </span>
  );
}

/** AnimatedNumber: counts up when first seen, and from the old value when it changes. */
export function Num({ value, format }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stop = () => {};
    if (shown.current !== null) {
      stop = countUp(el, value, shown.current, format);
      shown.current = value;
      return stop;
    }
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      stop = countUp(el, value, 0, format);
      shown.current = value;
    });
    io.observe(el);
    return () => {
      io.disconnect();
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <span ref={ref} className="num">
      {format ? format(0) : "0"}
    </span>
  );
}

/** The task circle: fills with liquid, then the tick springs in. */
export function Circle({ done, onToggle, label }: { done: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" className="circle" data-done={done || undefined} aria-pressed={done} aria-label={label} onClick={onToggle}>
      <span className="liquid" aria-hidden="true" />
      <Icon name="check" size={13} className="tick" />
    </button>
  );
}

/** Switch: the knob springs across and stretches while pressed. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)}>
      <span className="knob" aria-hidden="true" />
    </button>
  );
}

/** A progress bar that grows from the left, 1000 ms after a 260 ms wait. */
export function Progress({ value, color }: { value: number; color?: string }) {
  return (
    <span className="prog" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${value}%`, background: color }} />
    </span>
  );
}

/** Status dot for tasks. */
export const STATUS = {
  todo: "To do",
  doing: "In progress",
  blocked: "Blocked",
  review: "In review",
  done: "Done",
} as const;
export type Status = keyof typeof STATUS;

export const PRIO = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" } as const;
export type Prio = keyof typeof PRIO;

/** Replays a CSS animation by remounting its children. */
export function useReplay(): [number, () => void] {
  const [n, setN] = useState(0);
  return [n, () => setN((x) => x + 1)];
}
