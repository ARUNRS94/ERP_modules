"use client";

/* Section 5 of the reference: every element, live. Each card shows the look, the motion, and the class or component name. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DUR, EASE, arrive, beat, buzz, enter, originFrom, play, settings } from "./engine";
import { Icon, type IconName } from "./Icons";
import { Beat, Circle, Num, PRIO, Progress, STATUS, Switch, Tabs, useReplay, type Prio, type Status } from "./Kit";

export function Spec({ name, code, look, motion, children, wide, full, onReplay }: { name: string; code?: string; look: string; motion: string; children: ReactNode; wide?: boolean; full?: boolean; onReplay?: () => void }) {
  return (
    <article className={`spec${wide || full ? " spec--wide" : ""}${full ? " spec--full" : ""}`}>
      <div className="spec-stage">
        {children}
        {onReplay && (
          <button type="button" className="icon-btn spec-replay" aria-label={`Replay ${name}`} title="Replay" onClick={onReplay}>
            <Icon name="repeat" size={16} />
          </button>
        )}
      </div>
      <div className="spec-text">
        <h4>
          {name}
          {code && <code>{code}</code>}
        </h4>
        <p>{look}</p>
        <p className="spec-motion">{motion}</p>
      </div>
    </article>
  );
}

/* ---------- Buttons and controls ---------- */

function Magnetic({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <span
      ref={ref}
      className="magnetic"
      onPointerMove={(e) => {
        const el = ref.current;
        if (!el || e.pointerType !== "mouse" || settings(el).reduce) return;
        const r = el.getBoundingClientRect();
        const dx = Math.max(-4, Math.min(4, (e.clientX - r.left - r.width / 2) * 0.12));
        const dy = Math.max(-4, Math.min(4, (e.clientY - r.top - r.height / 2) * 0.2));
        el.style.transform = `translate(${dx}px, ${dy}px)`;
      }}
      onPointerLeave={() => {
        if (ref.current) ref.current.style.transform = "";
      }}
    >
      {children}
    </span>
  );
}

function ProgressButton() {
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const ref = useRef<HTMLButtonElement>(null);
  function save() {
    if (state !== "idle") return;
    const slow = settings(ref.current).slow;
    setState("saving");
    window.setTimeout(() => {
      setState("done");
      window.setTimeout(() => setState("idle"), 1500 * slow);
    }, 2200 * slow);
  }
  return (
    <button ref={ref} type="button" className="btn primary pbtn" data-state={state} onClick={save} aria-live="polite">
      <span className="pbtn-fill" aria-hidden="true">
        <i />
      </span>
      <span className="pbtn-label">Save changes</span>
      <span className="pbtn-done">
        <Icon name="check" size={16} /> Saved
      </span>
    </button>
  );
}

function HoldButton({ onDone }: { onDone: () => void }) {
  const fill = useRef<HTMLSpanElement>(null);
  const anim = useRef<Animation | null>(null);
  const downAt = useRef(0);
  const [hint, setHint] = useState(0);

  const scaleNow = () => {
    const m = fill.current ? getComputedStyle(fill.current).transform : "none";
    return m.startsWith("matrix(") ? Number(m.slice(7).split(",")[0]) : 0;
  };
  function down() {
    const el = fill.current;
    if (!el) return;
    downAt.current = performance.now();
    const from = scaleNow();
    anim.current?.cancel();
    // Holding is a safety delay, so it runs even with reduced motion on.
    anim.current = el.animate([{ transform: `scaleX(${from})` }, { transform: "scaleX(1)" }], { duration: DUR.hold * (1 - from) * settings(el).slow, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards" });
    anim.current.onfinish = () => {
      buzz(30);
      onDone();
      anim.current?.cancel();
    };
  }
  function up() {
    const el = fill.current;
    if (!el || !anim.current || anim.current.playState === "finished") return;
    if (performance.now() - downAt.current < 220) setHint((h) => h + 1);
    const from = scaleNow();
    anim.current.cancel();
    anim.current = el.animate([{ transform: `scaleX(${from})` }, { transform: "scaleX(0)" }], { duration: 510 * settings(el).slow, easing: EASE.exit, fill: "forwards" });
  }
  return (
    <span className="hold-wrap">
      <button type="button" className="btn hold" onPointerDown={down} onPointerUp={up} onPointerLeave={up} onKeyDown={(e) => e.key === " " && !e.repeat && down()} onKeyUp={(e) => e.key === " " && up()}>
        <span className="hold-fill" ref={fill} aria-hidden="true" />
        <Icon name="trash" size={16} />
        <span>Hold to delete</span>
      </button>
      {hint > 0 && (
        <span className="hold-hint" key={hint} role="status">
          Keep holding to delete
        </span>
      )}
    </span>
  );
}

function HoldDemo() {
  const [gone, setGone] = useState(false);
  return gone ? (
    <span className="spec-row">
      <span className="muted">Deleted.</span>
      <button type="button" className="btn btn--small" onClick={() => setGone(false)}>
        Bring it back
      </button>
    </span>
  ) : (
    <HoldButton onDone={() => setGone(true)} />
  );
}

function SpinnerButton() {
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <button
      ref={ref}
      type="button"
      className="btn"
      aria-busy={busy}
      onClick={() => {
        setBusy(true);
        window.setTimeout(() => setBusy(false), 1600 * settings(ref.current).slow);
      }}
    >
      {busy ? <span className="spinner" aria-label="Loading" /> : <Icon name="download" size={16} />}
      Export
    </button>
  );
}

function Select() {
  const OPTIONS = ["To do", "In progress", "Blocked", "In review", "Done"];
  const [value, setValue] = useState("In progress");
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const val = useRef<HTMLSpanElement>(null);
  const first = useRef(true);

  useEffect(() => {
    if (!open || !menu.current) return;
    menu.current.style.transformOrigin = originFrom({ clientX: open.x, clientY: open.y }, menu.current);
    menu.current.querySelector<HTMLElement>("[aria-selected=true]")?.focus({ preventScroll: true });
    const close = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(null);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    play(val.current, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 360, easing: EASE.enter });
  }, [value]);

  return (
    <span className="select-wrap" ref={wrap}>
      <button
        type="button"
        className="select"
        aria-haspopup="listbox"
        aria-expanded={!!open}
        data-open={open ? true : undefined}
        onClick={(e) => setOpen(open ? null : { x: e.clientX || e.currentTarget.getBoundingClientRect().left + 20, y: e.clientY || e.currentTarget.getBoundingClientRect().bottom })}
      >
        <span className="select-val" ref={val}>
          {value}
        </span>
        <Icon name="down" size={16} className="select-arrow" />
      </button>
      {open && (
        <div className="menu menu--select" role="listbox" ref={menu} onKeyDown={(e) => e.key === "Escape" && setOpen(null)}>
          {OPTIONS.map((o) => (
            <button
              type="button"
              role="option"
              aria-selected={o === value}
              className="menu-item"
              key={o}
              onClick={() => {
                setValue(o);
                setOpen(null);
              }}
            >
              {o}
              {o === value && <Icon name="check" size={15} />}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function Swatches() {
  const COLORS = ["#4f6bed", "#e8832a", "#15803d", "#e0524d", "#7c3aed", "#0a0a0a"];
  const [pick, setPick] = useState(COLORS[0]);
  return (
    <span className="swatches" role="radiogroup" aria-label="Project colour">
      {COLORS.map((c) => (
        <button type="button" role="radio" aria-checked={c === pick} aria-label={c} key={c} className="swatch" style={{ background: c }} onClick={() => setPick(c)}>
          {c === pick && <Icon name="check" size={14} />}
        </button>
      ))}
    </span>
  );
}

function PhoneSearch() {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <span className="psearch" data-open={open || undefined}>
      <span className="psearch-bg" aria-hidden="true" />
      <button type="button" className="icon-btn psearch-btn" aria-label={open ? "Close search" : "Search"} onClick={() => setOpen(!open)}>
        <Icon name={open ? "close" : "search"} />
      </button>
      {open && <input ref={input} className="psearch-input" placeholder="Search tasks" aria-label="Search tasks" onKeyDown={(e) => e.key === "Escape" && setOpen(false)} />}
    </span>
  );
}

export function Controls() {
  const [on, setOn] = useState(true);
  const [done, setDone] = useState(false);
  return (
    <div className="spec-grid">
      <Spec name="Button" code=".btn" look="White, 1 px border, 36 px high, 10 px radius, weight 550." motion="Hover: up 1 px, 240 ms. Press: 98% size, 200 ms.">
        <span className="spec-row">
          <button type="button" className="btn">
            Save draft
          </button>
          <button type="button" className="btn btn--small">
            Small
          </button>
          <button type="button" className="btn btn--ghost">
            Ghost
          </button>
          <button type="button" className="btn btn--danger">
            Delete
          </button>
        </span>
      </Spec>
      <Spec name="Main button" code=".btn.primary" look="Black with a faint top sheen, white text." motion="As a button, plus a stronger shadow. In headings, empty messages and sign-in it leans up to 4 px towards the mouse.">
        <Magnetic>
          <button type="button" className="btn primary">
            <Icon name="plus" size={16} /> New project
          </button>
        </Magnetic>
      </Spec>
      <Spec name="Icon button" code=".icon-btn" look="34 px square, no border, grey icon." motion="Hover: grey background, 240 ms. Press: 94% size.">
        <span className="spec-row">
          {(["edit", "copy", "trash", "settings"] as IconName[]).map((i) => (
            <button type="button" className="icon-btn" aria-label={i} key={i}>
              <Icon name={i} />
            </button>
          ))}
        </span>
      </Spec>
      <Spec name="Saving button" code="ProgressButton" look="Slims into a bar while it works." motion="510 ms to slim; the bar loops every 1.1 s; “Saved” pops in with a spring and stays 1.5 s.">
        <ProgressButton />
      </Spec>
      <Spec name="Hold to delete" code="HoldButton" look="Red fill from the left." motion="Fills over 1100 ms; drains in 510 ms if released early; a quick tap pops a hint in, 380 ms. Runs with reduced motion on: it is a safety delay.">
        <HoldDemo />
      </Spec>
      <Spec name="Spinner in a button" look="16 px ring." motion="One turn every 0.7 s. The only linear motion, with the other endless loaders.">
        <SpinnerButton />
      </Spec>
      <Spec name="Text input" look="White, 39 px high, 10 px radius." motion="Focus: black border and a 3 px soft ring, 240 ms.">
        <input className="input" placeholder="Task name" aria-label="Task name" />
      </Spec>
      <Spec name="Dropdown" code=".select" look="Like an input, with an arrow." motion="Arrow turns, 360 ms. The list grows from 72% at the point pressed, 420 ms, and its items follow. A new choice rolls in from 8 px below, 360 ms. Closes at once.">
        <Select />
      </Spec>
      <Spec name="Switch" look="38×22 px pill; grey off, black on." motion="The knob springs across, 540 ms, and stretches while pressed.">
        <span className="spec-row">
          <Switch on={on} onChange={setOn} label="Email me" /> <span className="muted">Email me {on ? "on" : "off"}</span>
        </span>
      </Spec>
      <Spec name="Checkbox and radio" look="Browser controls in black." motion="Press: 90% size. Tick: swells to 115%, 360 ms.">
        <span className="spec-row">
          <label className="check">
            <input type="checkbox" defaultChecked /> Subtasks
          </label>
          <label className="check">
            <input type="radio" name="inr-radio" defaultChecked /> Week
          </label>
          <label className="check">
            <input type="radio" name="inr-radio" /> Month
          </label>
        </span>
      </Spec>
      <Spec name="Task circle" code=".circle" look="22 px ring; filled when done." motion="Fills with liquid, 640 ms, then the tick springs in, 420 ms. Android phones give a short vibration.">
        <span className="spec-row">
          <Circle
            done={done}
            label="Complete Write launch email"
            onToggle={() => {
              if (!done) buzz();
              setDone(!done);
            }}
          />
          <span className="row-title" data-done={done || undefined}>
            Write launch email
          </span>
        </span>
      </Spec>
      <Spec name="Colour swatch" look="26 px circle." motion="The chosen one pops in, 380 ms.">
        <Swatches />
      </Spec>
      <Spec name="Search box on phones" look="10 px radius; an icon until pressed." motion="The icon stretches into the full field, 540 ms.">
        <PhoneSearch />
      </Spec>
      <Spec name="Link" look="Text in black; no underline at rest." motion="Hover: the underline is drawn left to right, 360 ms.">
        <p>
          Read the <a className="link" href="#inr-keyframes">keyframe list</a> or the <a className="link" href="#inr-tokens">tokens</a>.
        </p>
      </Spec>
    </div>
  );
}

/* ---------- Navigation ---------- */

function Tree() {
  const [open, setOpen] = useState<Record<string, boolean>>({ Marketing: true });
  const TREE: Record<string, string[]> = { Marketing: ["Website relaunch", "Spring catalogue"], Operations: ["Warehouse move", "Stock count"] };
  return (
    <ul className="tree">
      {Object.entries(TREE).map(([folder, items]) => (
        <li key={folder}>
          <button type="button" className="tree-head" aria-expanded={!!open[folder]} onClick={() => setOpen({ ...open, [folder]: !open[folder] })}>
            <Icon name="chevron" size={14} className="tree-arrow" />
            <Icon name="folder" size={16} />
            {folder}
          </button>
          <div className="fold" data-open={open[folder] || undefined}>
            <ul>
              {items.map((i) => (
                <li key={i}>
                  <span className="tree-item">{i}</span>
                </li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ScrollBar() {
  const [p, setP] = useState(0);
  return (
    <div
      className="tb-demo"
      tabIndex={0}
      aria-label="Scrollable page with a top bar"
      onScroll={(e) => {
        const t = e.currentTarget;
        setP(t.scrollTop / (t.scrollHeight - t.clientHeight));
      }}
    >
      <div className="topbar topbar--demo" data-scrolled={p > 0 || undefined}>
        <span className="tb-title">Scroll this box</span>
        <i className="tb-progress" style={{ transform: `scaleX(${p})` }} aria-hidden="true" />
      </div>
      {Array.from({ length: 9 }, (_, i) => (
        <p className="tb-demo-line" key={i}>
          Line {i + 1} of the page
        </p>
      ))}
    </div>
  );
}

export function Navigation() {
  const [tab, setTab] = useState("board");
  const [seg, setSeg] = useState("week");
  return (
    <div className="spec-grid">
      <Spec wide name="Tabs" code=".tabs + <Glide/>" look="Grey pill bar; the active tab is a black pill with white text." motion="The pill stretches over both tabs, then catches up, 620 ms. Text colour changes in about 370 ms; the icon hops 3 px, 510 ms.">
        <Tabs
          label="View"
          items={[
            { id: "list", label: "List", icon: "list" },
            { id: "board", label: "Board", icon: "board" },
            { id: "calendar", label: "Calendar", icon: "calendar" },
            { id: "timeline", label: "Timeline", icon: "timeline" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Spec>
      <Spec name="Segmented switch" code=".seg" look="Same style, smaller." motion="Same as tabs.">
        <Tabs
          seg
          label="Range"
          items={[
            { id: "day", label: "Day" },
            { id: "week", label: "Week" },
            { id: "month", label: "Month" },
          ]}
          value={seg}
          onChange={setSeg}
        />
      </Spec>
      <Spec name="Project tree" look="Folding list." motion="Height and fade: 480 ms open, 420 ms close. The arrow turns.">
        <Tree />
      </Spec>
      <Spec name="Top bar" look="See-through, blurred, 60 px." motion="A shadow and a thin scroll progress line appear once scrolled.">
        <ScrollBar />
      </Spec>
      <Spec name="Side rail and side menu" look="Black, floating, icons only when closed; a slide-over menu at 900 px and under." motion="Opens on hover after 160 ms, closes 300 ms after leaving; width 480 ms open, 420 ms close; labels fade and slide in. The side menu shrinks the page to 92% and moves it aside, 480 ms.">
        <p className="muted">
          Live in <a className="link" href="#inr-app">the app at the top</a>. Hover its rail, or switch it to phone width and press the menu button.
        </p>
      </Spec>
    </div>
  );
}

/* ---------- Cards and lists ---------- */

type Row = { id: number; title: string; s: Status };

function Rows() {
  const [rows, setRows] = useState<Row[]>([
    { id: 1, title: "Approve homepage copy", s: "doing" },
    { id: 2, title: "Send catalogue proofs", s: "todo" },
    { id: 3, title: "Book the removal van", s: "blocked" },
  ]);
  const [leaving, setLeaving] = useState<number | null>(null);
  const next = useRef(4);
  const list = useRef<HTMLDivElement>(null);
  const NEW = ["Order shelving", "Update price list", "Call the printer", "Check the proofs"];

  function remove(id: number) {
    setLeaving(id);
    const el = list.current?.querySelector(`[data-row="${id}"]`) ?? null;
    const a = play(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(8px)" }], { duration: DUR.card, easing: EASE.exit, fill: "forwards" });
    const done = () => {
      setRows((r) => r.filter((x) => x.id !== id));
      setLeaving(null);
    };
    if (a) a.onfinish = done;
    else done();
  }
  function add() {
    const id = next.current++;
    setRows((r) => [{ id, title: NEW[id % NEW.length]!, s: "todo" }, ...r]);
    requestAnimationFrame(() => arrive(list.current?.querySelector(`[data-row="${id}"]`) as HTMLElement | null));
  }

  return (
    <div className="spec-col">
      <div className="rows rows--demo" ref={list}>
        {rows.map((r) => (
          <div className="row" key={r.id} data-row={r.id}>
            <span className="dot" data-s={r.s} />
            <span className="row-title">{r.title}</span>
            <button type="button" className="icon-btn icon-btn--sm" aria-label={`Delete ${r.title}`} disabled={leaving === r.id} onClick={() => remove(r.id)}>
              <Icon name="trash" size={16} />
            </button>
          </div>
        ))}
        <button type="button" className="add-task" onClick={add}>
          <Icon name="plus" size={16} /> Add a task
        </button>
      </div>
    </div>
  );
}

function Subtasks() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !box.current) return;
    box.current.querySelectorAll<HTMLElement>(".sub").forEach((s, i) =>
      play(s, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: DUR.card, delay: i * 50, easing: EASE.enter, fill: "backwards" }),
    );
  }, [open]);
  return (
    <div className="rows rows--demo">
      <div className="row">
        <button type="button" className="icon-btn icon-btn--sm sub-toggle" aria-expanded={open} aria-label={open ? "Hide subtasks" : "Show subtasks"} onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={14} />
        </button>
        <span className="row-title">Homepage copy</span>
        <span className="count">3</span>
      </div>
      {open && (
        <div ref={box}>
          {["Headline", "Product blurbs", "Footer links"].map((s) => (
            <div className="row sub" key={s}>
              <span className="dot" data-s="todo" />
              <span className="row-title">{s}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Empty() {
  const [k, replay] = useReplay();
  return (
    <div className="empty" key={k}>
      <span className="empty-icon">
        <Icon name="inbox" />
      </span>
      <strong>No tasks yet</strong>
      <span className="muted">Add the first task to start the board.</span>
      <Magnetic>
        <button type="button" className="btn primary btn--small" onClick={replay}>
          <Icon name="plus" size={15} /> Add a task
        </button>
      </Magnetic>
    </div>
  );
}

export function Cards() {
  const [k, replay] = useReplay();
  return (
    <div className="spec-grid">
      <Spec name="Dashboard card" code=".stat" look="White, 14 px radius, 40 px icon tile." motion="Hover: up 5 px with a larger shadow, 360 ms. The number counts up." onReplay={replay}>
        <div className="stat" key={k}>
          <span className="stat-icon">
            <Icon name="check" />
          </span>
          <span className="stat-label">Completed</span>
          <strong className="stat-n">
            <Num value={128} />
          </strong>
        </div>
      </Spec>
      <Spec name="Project card" code=".pcard" look="White, a 3 px stripe in the project's colour, progress bar." motion="Hover: up 5 px, 350 ms, and an arrow slides in." onReplay={replay}>
        <button type="button" className="pcard" key={k} style={{ "--stripe": "#4f6bed" } as React.CSSProperties}>
          <span className="pcard-top">
            <strong>Website relaunch</strong>
            <span className="pill pill--ok">On track</span>
          </span>
          <Progress value={64} color="#4f6bed" />
          <span className="pcard-foot">
            64% done
            <Icon name="right" size={16} className="pcard-arrow" />
          </span>
        </button>
      </Spec>
      <Spec name="Overview card" code=".panel-card" look="White, 12 px radius, 18 px padding." motion="Hover: the border darkens.">
        <div className="panel-card">
          <h4>Budget</h4>
          <p className="line">£12,400 of £18,000 spent</p>
        </div>
      </Spec>
      <Spec name="Board card" code=".kcard" look="White, 10 px radius." motion="Hover: up 2 px, 360 ms. On touch screens, cards shrink to 98.5% while pressed.">
        <div className="kcard">
          Pick hero photo
          <span className="prio prio--low">Low</span>
        </div>
      </Spec>
      <Spec wide name="Task rows" code=".row" look="White list with thin dividers." motion="Hover: background, 240 ms. Deleted: slides 8 px right and fades, 360 ms. A new task arrives alone, dropping in from above.">
        <Rows />
      </Spec>
      <Spec name="Subtasks" look="Under their task." motion="Unfold: each rises 8 px, 360 ms; the arrow turns.">
        <Subtasks />
      </Spec>
      <Spec name="Table" look="Small uppercase heads, 12×16 px cells." motion="Row hover: background, 240 ms.">
        <table className="table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Tasks</th>
              <th>Hours</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Priya", 12, 31],
              ["Sam", 9, 26],
              ["Ana", 7, 19],
            ].map(([n, t, h]) => (
              <tr key={n}>
                <td>{n}</td>
                <td>{t}</td>
                <td>{h}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Spec>
      <Spec name="Empty message" code=".empty" look="Dashed white box, 44 px black icon tile." motion="The icon springs in, 510 ms. Its button leans towards the mouse.">
        <Empty />
      </Spec>
    </div>
  );
}

/* ---------- Labels and small marks ---------- */

function Badge() {
  const [n, setN] = useState(2);
  const bell = useRef<HTMLSpanElement>(null);
  return (
    <span className="spec-row">
      <span className="bell-demo" ref={bell}>
        <Icon name="bell" size={22} />
        {n > 0 && (
          <span className="badge" key={n}>
            {n}
          </span>
        )}
      </span>
      <button
        type="button"
        className="btn btn--small"
        onClick={() => {
          setN(n + 1);
          play(bell.current?.querySelector(".ico") ?? null, [{ transform: "rotate(0)" }, { transform: "rotate(14deg)", offset: 0.15 }, { transform: "rotate(-12deg)", offset: 0.35 }, { transform: "rotate(8deg)", offset: 0.55 }, { transform: "rotate(-4deg)", offset: 0.75 }, { transform: "rotate(0)" }], { duration: 640, easing: EASE.standard });
        }}
      >
        New notification
      </button>
      <button type="button" className="btn btn--small btn--ghost" onClick={() => setN(0)}>
        Clear
      </button>
    </span>
  );
}

export function Labels() {
  const S: Status[] = ["todo", "doing", "blocked", "review", "done"];
  const P: Prio[] = ["low", "medium", "high", "urgent"];
  const PROJ = [
    ["On track", "ok"],
    ["At risk", "warn"],
    ["Off track", "bad"],
    ["On hold", "hold"],
    ["Complete", "complete"],
  ];
  const [s, setS] = useState(0);
  const [p, setP] = useState(1);
  const [c, setC] = useState(4);
  const [n, setN] = useState(1284);
  const [k, replay] = useReplay();
  return (
    <div className="spec-grid">
      <Spec name="Status pill" code=".pill" look="Soft colour, round, 12 px." motion="Beats when it changes: swells to 116% and back, 440 ms.">
        <button type="button" className="bare" onClick={() => setS((s + 1) % PROJ.length)} aria-label="Change status">
          <Beat value={s} className={`pill pill--${PROJ[s]![1]}`}>
            {PROJ[s]![0]}
          </Beat>
        </button>
        <span className="muted">Press it</span>
      </Spec>
      <Spec name="Priority label" code=".prio" look="16% of the priority colour, 6 px radius." motion="Beats when it changes.">
        <button type="button" className="bare" onClick={() => setP((p + 1) % P.length)} aria-label="Change priority">
          <Beat value={p} className={`prio prio--${P[p]}`}>
            {PRIO[P[p]!]}
          </Beat>
        </button>
        <span className="muted">Press it</span>
      </Spec>
      <Spec name="Count" look="Outlined round number." motion="Beats when it changes.">
        <span className="spec-row">
          <button type="button" className="icon-btn icon-btn--sm" aria-label="One fewer" onClick={() => setC(Math.max(0, c - 1))}>
            −
          </button>
          <Beat value={c} className="count">
            {c}
          </Beat>
          <button type="button" className="icon-btn icon-btn--sm" aria-label="One more" onClick={() => setC(c + 1)}>
            <Icon name="plus" size={15} />
          </button>
        </span>
      </Spec>
      <Spec name="Notification badge" look="Red, 10 px bold." motion="Springs in, 450 ms; the bell rings, 640 ms.">
        <Badge />
      </Spec>
      <Spec name="Avatars" look="Round, initials or a picture." motion="Hover: a ring, 240 ms. In a group: up 4 px.">
        <span className="avatars">
          {["PS", "SK", "AL", "LM"].map((a, i) => (
            <span className="avatar" key={a} style={{ zIndex: 4 - i }}>
              {a}
            </span>
          ))}
        </span>
      </Spec>
      <Spec name="Status and colour dots" look="Small circles; task status colours." motion="Grow to 130% with a spring when their row is hovered.">
        <div className="rows rows--demo">
          {S.slice(0, 3).map((x) => (
            <div className="row" key={x}>
              <span className="dot" data-s={x} />
              <span className="row-title">{STATUS[x]}</span>
            </div>
          ))}
        </div>
      </Spec>
      <Spec name="Progress bar" look="7 px high." motion="Grows from the left, 1000 ms, after a 260 ms wait." onReplay={replay}>
        <span className="spec-col" key={k}>
          <Progress value={72} />
          <Progress value={38} color="var(--warn)" />
        </span>
      </Spec>
      <Spec name="Counting number" code="<AnimatedNumber/>" look="Equal-width digits, so it doesn't wobble." motion="1200 ms, fast then slow, from the old value to the new one.">
        <span className="spec-row">
          <strong className="big-num">
            <Num value={n} />
          </strong>
          <button type="button" className="btn btn--small" onClick={() => setN(Math.round(400 + Math.random() * 4000))}>
            New value
          </button>
        </span>
      </Spec>
    </div>
  );
}

/* ---------- Layers ---------- */

type LayerState = { at: { clientX: number; clientY: number } | null; closing: boolean } | null;

function useLayer(closeMs = DUR.exit) {
  const [s, setS] = useState<LayerState>(null);
  const root = useRef<HTMLElement | null>(null);
  return {
    state: s,
    open: (e?: { clientX: number; clientY: number }) => setS({ at: e && e.clientX ? { clientX: e.clientX, clientY: e.clientY } : null, closing: false }),
    close: (instant = false) => {
      if (!s || s.closing) return;
      if (instant) return setS(null);
      setS({ ...s, closing: true });
      window.setTimeout(() => setS(null), closeMs * settings(root.current ?? document.querySelector(".inr")).slow);
    },
    root,
  };
}

function useFollow(open: boolean, ref: React.RefObject<HTMLElement | null>, sel: string, start = 50) {
  useEffect(() => {
    if (!open || !ref.current) return;
    ref.current.querySelectorAll<HTMLElement>(sel).forEach((el, i) =>
      play(el, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: Math.min(210, start + i * 40), easing: EASE.enter, fill: "backwards" }),
    );
    ref.current.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [open, ref, sel, start]);
}

function useEscape(on: boolean, close: () => void) {
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [on, close]);
}

function MenuDemo() {
  const layer = useLayer();
  const ref = useRef<HTMLDivElement>(null);
  const open = !!layer.state;
  useFollow(open, ref, ".menu-item", 50);
  useEscape(open, () => layer.close(true));
  useEffect(() => {
    if (!open || !ref.current) return;
    ref.current.style.transformOrigin = originFrom(layer.state?.at ?? null, ref.current);
    const off = (e: PointerEvent) => !ref.current?.parentElement?.contains(e.target as Node) && layer.close(true);
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  });
  return (
    <span className="menu-anchor">
      <button type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={(e) => (open ? layer.close(true) : layer.open(e))}>
        Task actions <Icon name="down" size={15} />
      </button>
      {open && (
        <div className="menu" role="menu" ref={ref}>
          {(
            [
              ["edit", "Rename"],
              ["copy", "Duplicate"],
              ["calendar", "Set due date"],
              ["trash", "Delete"],
            ] as [IconName, string][]
          ).map(([i, l]) => (
            <button type="button" role="menuitem" className="menu-item" key={l} onClick={() => layer.close(true)}>
              <Icon name={i} size={16} /> {l}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function DialogDemo({ sheet }: { sheet?: boolean }) {
  const layer = useLayer();
  const box = useRef<HTMLDivElement>(null);
  const open = !!layer.state;
  const closing = !!layer.state?.closing;
  const drag = useRef<{ y: number; dy: number } | null>(null);
  useFollow(open && !closing, box, ".field, .dialog-actions", 80);
  useEscape(open, () => layer.close());
  useEffect(() => {
    if (open && !closing && box.current && !sheet) box.current.style.transformOrigin = originFrom(layer.state?.at ?? null, box.current);
  });
  return (
    <>
      <button type="button" className="btn" onClick={(e) => layer.open(e)}>
        {sheet ? "Open as a phone sheet" : "New task"}
      </button>
      {open && (
        <div className={`layer${sheet ? " layer--sheet" : ""}`} data-closing={closing || undefined}>
          <div className="backdrop" onClick={() => layer.close()} />
          <div
            className={sheet ? "sheet" : "dialog"}
            role="dialog"
            aria-modal="true"
            aria-label="New task"
            ref={box}
            onPointerDown={(e) => {
              if (!sheet || !(e.target as HTMLElement).closest(".sheet-handle")) return;
              drag.current = { y: e.clientY, dy: 0 };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag.current) return;
              drag.current.dy = Math.max(0, e.clientY - drag.current.y);
              e.currentTarget.style.transform = `translateY(${drag.current.dy}px)`;
            }}
            onPointerUp={(e) => {
              if (!drag.current) return;
              const far = drag.current.dy > 80;
              drag.current = null;
              e.currentTarget.style.transform = "";
              if (far) layer.close();
            }}
          >
            {sheet && <span className="sheet-handle" aria-hidden="true" />}
            <h4 className="dialog-title">New task</h4>
            <label className="field">
              Name
              <input className="input" placeholder="Write launch email" />
            </label>
            <label className="field">
              Due
              <input className="input" type="date" />
            </label>
            <div className="dialog-actions">
              <button type="button" className="btn btn--ghost" onClick={() => layer.close()}>
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={() => layer.close()}>
                Create task
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DrawerDemo() {
  const layer = useLayer();
  const box = useRef<HTMLDivElement>(null);
  const open = !!layer.state;
  const closing = !!layer.state?.closing;
  useFollow(open && !closing, box, ".drawer-section", 120);
  useEscape(open, () => layer.close());
  return (
    <>
      <button type="button" className="btn" onClick={() => layer.open()}>
        Open task panel
      </button>
      {open && (
        <div className="layer layer--drawer" data-closing={closing || undefined}>
          <div className="backdrop backdrop--clear" onClick={() => layer.close()} />
          <aside className="drawer" role="dialog" aria-label="Task: Homepage copy" ref={box}>
            <div className="drawer-section drawer-head">
              <h4 className="dialog-title">Homepage copy</h4>
              <button type="button" className="icon-btn" aria-label="Close panel" onClick={() => layer.close()}>
                <Icon name="close" />
              </button>
            </div>
            <div className="drawer-section">
              <span className="pill pill--warn">At risk</span> <span className="prio prio--high">High</span>
            </div>
            <p className="drawer-section">Rewrite the hero, product blurbs and footer for the relaunch. Sam has the brand notes.</p>
            <div className="drawer-section">
              <p className="section-title">Subtasks</p>
              {["Headline", "Product blurbs", "Footer links"].map((s) => (
                <p className="line" key={s}>
                  <span className="dot" data-s="todo" /> {s}
                </p>
              ))}
            </div>
            <div className="drawer-section">
              <p className="section-title">Comments</p>
              <p className="comment">
                <span className="avatar avatar--sm">SK</span> Draft is in the shared folder.
              </p>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

function TooltipDemo() {
  return (
    <span className="spec-row">
      {(
        [
          ["edit", "Rename"],
          ["copy", "Duplicate"],
          ["trash", "Delete"],
        ] as [IconName, string][]
      ).map(([i, l]) => (
        <span className="tip-wrap" key={l}>
          <button type="button" className="icon-btn" aria-label={l}>
            <Icon name={i} />
          </button>
          <span className="tooltip" role="tooltip">
            {l}
          </span>
        </span>
      ))}
    </span>
  );
}

function ToastDemo() {
  const [toasts, setToasts] = useState<{ id: number; text: string; closing?: boolean }[]>([]);
  const n = useRef(0);
  const ref = useRef<HTMLButtonElement>(null);
  const close = (id: number) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, closing: true } : x)));
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), DUR.exit * settings(ref.current).slow);
  };
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="btn"
        onClick={() => {
          const id = ++n.current;
          setToasts((t) => [...t.slice(-2), { id, text: `Task ${id} moved to Done` }]);
          window.setTimeout(() => close(id), 6000 * settings(ref.current).slow);
        }}
      >
        Show a message
      </button>
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <button type="button" className="toast" data-closing={t.closing || undefined} key={t.id} onClick={() => close(t.id)}>
            {t.text}
          </button>
        ))}
      </div>
    </>
  );
}

export function Layers() {
  return (
    <div className="spec-grid">
      <Spec name="Menu" code=".menu" look="White, 12 px radius, large shadow." motion="Grows from 72% at the point pressed, 420 ms; items rise 8 px one after another. Closes at once.">
        <MenuDemo />
      </Spec>
      <Spec name="Dialog" look="White, 18 px radius, up to 640 px wide, page blurred behind." motion="Grows from 88% at the point pressed, 460 ms; fields follow. Closes in 260 ms, to 97%.">
        <DialogDemo />
      </Spec>
      <Spec name="Dialog on phones" look="A sheet from the bottom, with a handle." motion="Slides up 40 px, 460 ms. Closes sliding down, 260 ms, or pull the handle down.">
        <DialogDemo sheet />
      </Spec>
      <Spec name="Task panel" look="470 px, on the right." motion="Slides in, 540 ms; its sections follow. Closes in 260 ms.">
        <DrawerDemo />
      </Spec>
      <Spec name="Tooltip" look="Black, 12 px text." motion="After 320 ms it fades and moves 4 px, 240 ms. Mouse only.">
        <TooltipDemo />
      </Spec>
      <Spec name="Message" code="toast" look="Black, bottom middle." motion="Springs up 12 px, 420 ms. Leaves after 6 s or on click, 260 ms.">
        <ToastDemo />
      </Spec>
    </div>
  );
}

/* ---------- Icon hovers and loading ---------- */

export function IconHovers() {
  const ICONS: [IconName, string][] = [
    ["plus", "Quarter turn"],
    ["close", "Quarter turn"],
    ["settings", "45° turn"],
    ["repeat", "Half turn"],
    ["left", "2 px left"],
    ["right", "2 px right"],
    ["download", "2 px down"],
    ["edit", "Grows to 114%"],
    ["trash", "Grows to 114%"],
    ["copy", "Grows to 114%"],
    ["eye", "Grows to 114%"],
    ["zap", "Grows to 114%"],
    ["bell", "Tilts 12°"],
  ];
  return (
    <ul className="icon-grid">
      {ICONS.map(([i, l]) => (
        <li key={i}>
          <button type="button" className="icon-tile" aria-label={`${i}: ${l}`}>
            <Icon name={i} size={22} />
          </button>
          <span className="icon-name">{i}</span>
          <span className="muted">{l}</span>
        </li>
      ))}
    </ul>
  );
}

function LoadingLine() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  function request(t: number) {
    const slow = settings(ref.current).slow;
    setMsg("");
    const show = window.setTimeout(() => setBusy(true), 220 * slow);
    window.setTimeout(() => {
      window.clearTimeout(show);
      setBusy(false);
      setMsg(t > 220 ? `Took ${t} ms: the line showed.` : `Took ${t} ms: too quick for the line.`);
    }, t * slow);
  }
  return (
    <div className="loadline-demo" ref={ref}>
      {busy && <i className="loadline" aria-hidden="true" />}
      <span className="spec-row">
        <button type="button" className="btn btn--small" onClick={() => request(150)}>
          Quick request
        </button>
        <button type="button" className="btn btn--small" onClick={() => request(1800)}>
          Slow request
        </button>
      </span>
      <span className="muted" role="status">
        {msg || " "}
      </span>
    </div>
  );
}

export function Loading() {
  return (
    <div className="spec-grid">
      <Spec name="Splash" look="The logo on the page colour while the app starts." motion="The logo turns, 2.4 s a loop. Stops with reduced motion.">
        <span className="splash">
          <span className="logo-mark logo-mark--spin" aria-hidden="true" />
          Inertia
        </span>
      </Spec>
      <Spec name="Page outline" code="Skeleton" look="Grey shapes of the page being opened." motion="A sweep of light every 1.4 s. Stops with reduced motion.">
        <div className="skel" aria-label="Loading" role="status">
          <i style={{ width: "40%" }} />
          <i style={{ width: "70%", height: 22 }} />
          <span className="skel-row">
            <i />
            <i />
            <i />
          </span>
        </div>
      </Spec>
      <Spec name="Loading line" look="A 3 px black line across the top." motion="Only when a request takes over 220 ms. 1.1 s a loop. Not shown for background refreshes.">
        <LoadingLine />
      </Spec>
    </div>
  );
}

/** Used by the arrivals section: replays the staggered fade-up on a sample. */
export function replayEnter(el: HTMLElement | null) {
  if (el) enter(el, document.documentElement);
}

export { beat };
