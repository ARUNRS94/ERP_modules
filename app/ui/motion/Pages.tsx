"use client";

/* Section 6 of the reference: the special motion of each page, plus drag and drop. */
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DUR, EASE, buzz, glide, play, settings } from "./engine";
import { Icon } from "./Icons";
import { PRIO, type Prio } from "./Kit";
import { Spec } from "./Elements";

/* ---------- Sign in ---------- */

function SignIn() {
  const [k, setK] = useState(0);
  const [state, setState] = useState<"form" | "error" | "parted">("form");
  const [pw, setPw] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const phone = el.closest(".signin")!.clientWidth < 520;
    play(el, [{ opacity: 0, transform: phone ? "translateY(72px)" : "translateX(48px)" }, { opacity: 1, transform: "none" }], { duration: 640, easing: EASE.enter });
    el.querySelectorAll<HTMLElement>(".field, .btn").forEach((f, i) =>
      play(f, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: 160 + i * 60, easing: EASE.enter, fill: "backwards" }),
    );
  }, [k]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 6) {
      setState("error");
      play(form.current, [{ transform: "none" }, { transform: "translateX(-8px)" }, { transform: "translateX(7px)" }, { transform: "translateX(-5px)" }, { transform: "translateX(3px)" }, { transform: "none" }], { duration: 420, easing: EASE.standard });
      return;
    }
    setState("parted");
  }

  return (
    <div className="signin" data-parted={state === "parted" || undefined} key={k}>
      <div className="signin-art" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="signin-sheet" ref={sheet}>
        {state === "parted" ? (
          <div className="signin-done">
            <strong>Signed in</strong>
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setPw("");
                setState("form");
                setK(k + 1);
              }}
            >
              Show the sign-in again
            </button>
          </div>
        ) : (
          <form ref={form} onSubmit={submit} noValidate>
            <h4 className="dialog-title">Sign in to Inertia</h4>
            <label className="field float">
              <input className="input" type="email" placeholder=" " autoComplete="off" defaultValue="" />
              <span>Work email</span>
            </label>
            <label className="field float">
              <input
                className="input"
                type="password"
                placeholder=" "
                autoComplete="off"
                value={pw}
                onChange={(e) => {
                  setPw(e.target.value);
                  setState("form");
                }}
                aria-invalid={state === "error"}
                aria-describedby="inr-pw-help"
              />
              <span>Password</span>
            </label>
            <p id="inr-pw-help" className={state === "error" ? "field-error" : "muted small"}>
              {state === "error" ? "Passwords have at least 6 characters. Try again." : "Demo only: nothing is sent. Under 6 characters shows the error."}
            </p>
            <button type="submit" className="btn primary">
              Sign in
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ---------- Calendar month turn ---------- */

const MONTHS = ["October", "November", "December", "January", "February", "March"];

function Calendar() {
  const [m, setM] = useState(2);
  const grid = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLSpanElement>(null);

  function turn(dir: 1 | -1) {
    const el = grid.current;
    if (!el) return;
    const s = settings(el);
    // The old month leaves (260 ms) while the new one slides in from the side it belongs to (540 ms).
    if (!s.reduce) {
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.classList.add("mcal-ghost");
      ghost.setAttribute("aria-hidden", "true");
      el.parentElement!.appendChild(ghost);
      ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-dir * 40}px)` }], { duration: DUR.exit * s.slow, easing: EASE.exit, fill: "forwards" }).onfinish = () => ghost.remove();
    }
    flushSync(() => setM((x) => Math.max(0, Math.min(MONTHS.length - 1, x + dir))));
    play(el, [{ opacity: 0, transform: `translateX(${dir * 48}px)` }, { opacity: 1, transform: "none" }], { duration: DUR.drawer, easing: EASE.enter });
    play(title.current, [{ opacity: 0, transform: `translateX(${dir * 14}px)` }, { opacity: 1, transform: "none" }], { duration: DUR.drawer, easing: EASE.enter });
  }

  const year = m < 3 ? 2026 : 2027;
  const month = (m + 9) % 12;
  const start = (new Date(year, month, 1).getDay() + 6) % 7; // weeks start on Monday
  const days = new Date(year, month + 1, 0).getDate();
  return (
    <div className="mcal">
      <div className="mcal-head">
        <span className="mcal-title" ref={title}>
          {MONTHS[m]} {year}
        </span>
        <span className="spec-row">
          <button type="button" className="icon-btn icon-btn--left" aria-label="Previous month" disabled={m === 0} onClick={() => turn(-1)}>
            <Icon name="left" />
          </button>
          <button type="button" className="icon-btn icon-btn--right" aria-label="Next month" disabled={m === MONTHS.length - 1} onClick={() => turn(1)}>
            <Icon name="right" />
          </button>
        </span>
      </div>
      <div className="mcal-clip">
        <div className="mcal-grid" ref={grid}>
          {Array.from({ length: 42 }, (_, i) => {
            const d = i - start + 1;
            const inMonth = d > 0 && d <= days;
            return (
              <span className="mcal-day" key={`${m}-${i}`} data-out={!inMonth || undefined} data-today={m === 2 && d === 22 ? true : undefined}>
                <span className="mcal-n">{inMonth ? d : ""}</span>
                {inMonth && (d * (m + 3)) % 9 === 0 && <span className="cal-task" style={{ "--p": "var(--prio-high)" } as React.CSSProperties} />}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------- Timeline ---------- */

function Timeline() {
  const [k, setK] = useState(0);
  const [zoom, setZoom] = useState(1);
  const canvas = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const BARS: [string, number, number, string][] = [
    ["Research", 0, 4, "#6b7280"],
    ["Copy", 3, 5, "#4f6bed"],
    ["Design", 4, 6, "#e8832a"],
    ["Build", 9, 6, "#0a0a0a"],
    ["Launch", 15, 2, "#e0524d"],
  ];
  const WEEKS = 18;

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    el.querySelectorAll<HTMLElement>(".tl-bar").forEach((b, i) => {
      b.style.transformOrigin = "left center";
      play(b, [{ transform: "scaleX(0.2)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 700, delay: 150 + i * 60, easing: EASE.enter, fill: "backwards" });
    });
    el.querySelectorAll<HTMLElement>(".tl-label").forEach((l, i) => play(l, [{ opacity: 0 }, { opacity: 1 }], { duration: 350, delay: 450 + i * 60, easing: EASE.enter, fill: "backwards" }));
    play(el.querySelector(".tl-today"), [{ transform: "scaleY(0)" }, { transform: "none" }], { duration: DUR.drawer, delay: 300, easing: EASE.enter, fill: "backwards" });
    play(el.querySelector(".tl-arrows"), [{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: 900, easing: EASE.enter, fill: "backwards" });
  }, [k]);

  /** Zoom eases and keeps the date in the middle of the view where it was. */
  function zoomTo(z: number) {
    const sc = scroller.current;
    const el = canvas.current;
    if (!sc || !el) return;
    const mid = (sc.scrollLeft + sc.clientWidth / 2) / el.offsetWidth;
    const oldW = el.offsetWidth;
    flushSync(() => setZoom(z));
    sc.scrollLeft = mid * el.offsetWidth - sc.clientWidth / 2;
    el.style.transformOrigin = `${mid * 100}% 0`;
    play(el, [{ transform: `scaleX(${oldW / el.offsetWidth})` }, { transform: "none" }], { duration: DUR.drawer, easing: EASE.enter });
  }

  const pct = (w: number) => `${(w / WEEKS) * 100}%`;
  return (
    <div className="ptl">
      <div className="spec-row ptl-tools">
        <button type="button" className="btn btn--small" onClick={() => zoomTo(Math.max(1, zoom / 1.6))} disabled={zoom <= 1}>
          Zoom out
        </button>
        <button type="button" className="btn btn--small" onClick={() => zoomTo(Math.min(4, zoom * 1.6))} disabled={zoom >= 4}>
          Zoom in
        </button>
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setK(k + 1)}>
          Replay
        </button>
      </div>
      <div className="ptl-body">
        <div className="ptl-names">
          {BARS.map(([n]) => (
            <span key={n}>{n}</span>
          ))}
        </div>
        <div className="ptl-scroll" ref={scroller}>
          <div className="ptl-canvas" ref={canvas} style={{ width: `${zoom * 100}%` }} key={k}>
            {BARS.map(([n, s, l, c]) => (
              <span className="ptl-row" key={n}>
                <span className="tl-bar" style={{ left: pct(s), width: pct(l), background: c }}>
                  <span className="tl-label">{l} wk</span>
                </span>
              </span>
            ))}
            <svg className="tl-arrows" aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 100 100">
              <path d={`M${(7 / WEEKS) * 100} 30 C ${(8.5 / WEEKS) * 100} 30, ${(8.5 / WEEKS) * 100} 50, ${(9 / WEEKS) * 100} 50`} />
              <path d={`M${(15 / WEEKS) * 100} 70 C ${(15.5 / WEEKS) * 100} 70, ${(14.5 / WEEKS) * 100} 90, ${(15 / WEEKS) * 100} 90`} />
            </svg>
            <i className="tl-today" style={{ left: pct(8.4) }} aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Reports ---------- */

function Report() {
  const [k, setK] = useState(0);
  const [hot, setHot] = useState<number | null>(null);
  const PARTS: [string, number, string][] = [
    ["Done", 46, "var(--success)"],
    ["In progress", 28, "var(--text)"],
    ["Blocked", 9, "var(--warn)"],
    ["To do", 17, "#b8b8b3"],
  ];
  return (
    <div className="report" key={k}>
      <div className="report-stack" onMouseLeave={() => setHot(null)}>
        {PARTS.map(([l, n, c], i) => (
          <span key={l} className="report-part" data-dim={hot !== null && hot !== i ? true : undefined} style={{ flexGrow: n, background: c }} onMouseEnter={() => setHot(i)} />
        ))}
      </div>
      <ul className="report-key">
        {PARTS.map(([l, n, c], i) => (
          <li key={l} data-dim={hot !== null && hot !== i ? true : undefined} onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(null)}>
            <i style={{ background: c }} /> {l} <strong>{n}%</strong>
          </li>
        ))}
      </ul>
      <div className="rchart rchart--sm">
        {[40, 62, 55, 78, 70, 92].map((h, i) => (
          <span className="rbar" key={i} style={{ height: `${h}%`, animationDelay: `calc(${i * 60}ms * var(--slow))` }} />
        ))}
      </div>
      <button type="button" className="btn btn--small btn--ghost" onClick={() => setK(k + 1)}>
        Replay
      </button>
    </div>
  );
}

/* ---------- Drag and drop ---------- */

type Card = { id: string; title: string; prio: Prio };
type Cols = Record<string, Card[]>;

const START: Cols = {
  "To do": [
    { id: "a", title: "Write launch email", prio: "medium" },
    { id: "b", title: "Pick hero photo", prio: "low" },
    { id: "c", title: "Plan social posts", prio: "high" },
  ],
  "In progress": [
    { id: "d", title: "Homepage copy", prio: "high" },
    { id: "e", title: "Navigation menu", prio: "medium" },
  ],
  Done: [{ id: "f", title: "Domain renewal", prio: "urgent" }],
};

function DragBoard() {
  const [cols, setCols] = useState<Cols>(START);
  const [drop, setDrop] = useState<{ col: string; index: number } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; ghost: HTMLElement; dx: number; dy: number; lastX: number; lastT: number; tilt: number } | null>(null);
  const pending = useRef<{ timer: number; x: number; y: number; id: string; el: HTMLElement; pointerId: number } | null>(null);
  const dropRef = useRef(drop);
  dropRef.current = drop;

  // Stop the page scrolling under a finger once a touch drag has started.
  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const stop = (e: TouchEvent) => drag.current && e.preventDefault();
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);

  function begin(el: HTMLElement, id: string, x: number, y: number) {
    const r = el.getBoundingClientRect();
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.classList.add("drag-ghost");
    ghost.style.width = `${r.width}px`;
    ghost.style.left = `${r.left}px`;
    ghost.style.top = `${r.top}px`;
    board.current!.closest(".inr")!.appendChild(ghost);
    drag.current = { id, ghost, dx: x - r.left, dy: y - r.top, lastX: x, lastT: performance.now(), tilt: 0 };
    setDragId(id);
    buzz(10);
    play(ghost, [{ transform: "scale(1)" }, { transform: "scale(1.03)" }], { duration: DUR.fast, easing: EASE.standard, fill: "forwards" });
  }

  function move(x: number, y: number) {
    const d = drag.current;
    if (!d) return;
    const now = performance.now();
    const v = (x - d.lastX) / Math.max(1, now - d.lastT);
    d.tilt = d.tilt * 0.8 + Math.max(-9, Math.min(9, v * 12)) * 0.2;
    d.lastX = x;
    d.lastT = now;
    const reduce = settings(board.current).reduce;
    d.ghost.style.left = `${x - d.dx}px`;
    d.ghost.style.top = `${y - d.dy}px`;
    d.ghost.style.rotate = reduce ? "0deg" : `${d.tilt}deg`;
    // Where would it land?
    const colEl = [...board.current!.querySelectorAll<HTMLElement>(".dcol")].find((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top - 20 && y <= r.bottom + 40;
    });
    if (!colEl) return setDrop(null);
    const cards = [...colEl.querySelectorAll<HTMLElement>(".kcard:not([data-dragging])")];
    const index = cards.filter((c) => {
      const r = c.getBoundingClientRect();
      return y > r.top + r.height / 2;
    }).length;
    const col = colEl.dataset.col!;
    if (dropRef.current?.col !== col || dropRef.current?.index !== index) setDrop({ col, index });
    // Near an edge, the page scrolls by itself.
    if (y < 60) window.scrollBy(0, -8);
    else if (y > window.innerHeight - 60) window.scrollBy(0, 8);
  }

  function end() {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const target = dropRef.current;
    setDrop(null);
    if (target) {
      glide(board.current, () => {
        setCols((c) => {
          const card = Object.values(c).flat().find((x) => x.id === d.id)!;
          const out: Cols = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.filter((x) => x.id !== d.id)]));
          const list = [...(out[target.col] ?? [])];
          list.splice(target.index, 0, card);
          out[target.col] = list;
          return out;
        });
      });
    }
    // The copy glides home, 540 ms.
    const home = board.current!.querySelector<HTMLElement>(`[data-card="${d.id}"]`);
    const r = home?.getBoundingClientRect();
    const g = d.ghost;
    const finish = () => {
      g.remove();
      if (home) home.style.opacity = "";
      setDragId(null);
    };
    if (!r) return finish();
    home!.style.opacity = "0";
    const a = play(
      g,
      [
        { left: g.style.left, top: g.style.top, rotate: g.style.rotate || "0deg", transform: "scale(1.03)" },
        { left: `${r.left}px`, top: `${r.top}px`, rotate: "0deg", transform: "none" },
      ],
      { duration: DUR.drawer, easing: EASE.enter, fill: "forwards" },
    );
    if (a) a.onfinish = finish;
    else finish();
  }

  function onDown(e: React.PointerEvent<HTMLElement>, id: string) {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    if (e.pointerType === "mouse") {
      e.preventDefault();
      begin(el, id, e.clientX, e.clientY);
    } else {
      // Touch: press and hold 280 ms; moving more than 8 px first counts as scrolling.
      pending.current = {
        x: e.clientX,
        y: e.clientY,
        id,
        el,
        pointerId: e.pointerId,
        timer: window.setTimeout(() => {
          const p = pending.current;
          if (!p) return;
          pending.current = null;
          begin(p.el, p.id, p.x, p.y);
        }, 280),
      };
    }
    const mv = (ev: PointerEvent) => {
      const p = pending.current;
      if (p && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 8) {
        window.clearTimeout(p.timer);
        pending.current = null;
      }
      if (p) {
        p.x = ev.clientX;
        p.y = ev.clientY;
      }
      move(ev.clientX, ev.clientY);
    };
    const up = () => {
      if (pending.current) window.clearTimeout(pending.current.timer);
      pending.current = null;
      end();
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** Keyboard: move a card with the arrow keys. */
  function onKey(e: React.KeyboardEvent, col: string, i: number) {
    const names = Object.keys(cols);
    const here = cols[col] ?? [];
    const moving = here[i];
    if (!moving) return;
    const c = names.indexOf(col);
    let to: { col: string; index: number } | null = null;
    if (e.key === "ArrowUp" && i > 0) to = { col, index: i - 1 };
    if (e.key === "ArrowDown" && i < here.length - 1) to = { col, index: i + 1 };
    const side = e.key === "ArrowLeft" ? names[c - 1] : e.key === "ArrowRight" ? names[c + 1] : undefined;
    if (side) to = { col: side, index: cols[side]?.length ?? 0 };
    if (!to) return;
    e.preventDefault();
    const id = moving.id;
    const target = to;
    glide(board.current, () =>
      setCols((all) => {
        const out: Cols = { ...all, [col]: (all[col] ?? []).filter((x) => x.id !== id) };
        const list = [...(out[target.col] ?? [])];
        list.splice(target.index, 0, moving);
        out[target.col] = list;
        return out;
      }),
    );
    requestAnimationFrame(() => board.current?.querySelector<HTMLElement>(`[data-card="${id}"]`)?.focus());
  }

  return (
    <div className="dboard" ref={board}>
      {Object.entries(cols).map(([name, cards]) => (
        <div className="dcol col" key={name} data-col={name} data-over={drop?.col === name || undefined}>
          <p className="col-head">
            {name} <span className="count">{cards.length}</span>
          </p>
          {cards.map((c, i) => (
            <div key={c.id}>
              {drop?.col === name && c.id !== dragId && drop.index === cards.slice(0, i).filter((x) => x.id !== dragId).length && <i className="drop-line" aria-hidden="true" />}
              <div
                className="kcard"
                data-card={c.id}
                data-glide={c.id}
                data-dragging={dragId === c.id || undefined}
                tabIndex={0}
                role="button"
                aria-roledescription="Draggable card"
                aria-label={`${c.title}, ${PRIO[c.prio]}. Arrow keys move it.`}
                onPointerDown={(e) => onDown(e, c.id)}
                onKeyDown={(e) => onKey(e, name, i)}
              >
                {c.title}
                <span className={`prio prio--${c.prio}`}>{PRIO[c.prio]}</span>
              </div>
            </div>
          ))}
          {drop?.col === name && drop.index >= cards.filter((c) => c.id !== dragId).length && <i className="drop-line" aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
}

export function PageDemos() {
  return (
    <div className="spec-grid">
      <Spec wide name="Sign in" look="Artwork with a white sheet on the right; on phones the sheet comes from the bottom." motion="The sheet slides in 48 px (72 px up on phones), 640 ms; fields follow. Labels float up on focus. A wrong password shakes the form. On success the page parts.">
        <SignIn />
      </Spec>
      <Spec name="Calendar" look="Rounded day cards with gaps. Today has a black outline and a black number." motion="Months slide in from the side they belong to, 540 ms, while the old one leaves in 260 ms. The title slides 14 px. Day hover: up 3 px.">
        <Calendar />
      </Spec>
      <Spec name="Reports" look="Number cards and charts." motion="Bars grow, 1000 ms. Hovering one part fades the others to 45%.">
        <Report />
      </Spec>
      <Spec wide name="Timeline" look="Names on the left, bars on the right." motion="Bars grow from their start date; the today line drops, 540 ms; dependency arrows fade in last. Zoom eases and keeps the date in view where it was.">
        <Timeline />
      </Spec>
      <Spec full name="Drag and drop" code="touchDrag.ts" look="A copy follows the pointer; the original fades to 35%; a black line marks the landing place; the column is outlined." motion="Mouse starts at once; touch needs a 280 ms hold, and moving 8 px first scrolls instead. The copy tilts up to 9° with speed, then glides home while its neighbours close the gap, 540 ms. Arrow keys move a focused card.">
        <DragBoard />
      </Spec>
    </div>
  );
}
