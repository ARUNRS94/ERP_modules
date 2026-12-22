"use client";

/* The /ui/motion page: docs/UI-REFERENCE.md, running. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DUR, EASE, LIMIT, MAX_WAVE, STEP, arrive, enter, play } from "./engine";
import { Cards, Controls, IconHovers, Labels, Layers, Loading, Navigation, Spec } from "./Elements";
import { Icon } from "./Icons";
import { Beat, Switch, Tabs, useReplay } from "./Kit";
import { PageDemos } from "./Pages";
import { Stage } from "./Stage";

const SECTIONS = [
  ["app", "Page transitions"],
  ["tokens", "Tokens"],
  ["timing", "Durations and curves"],
  ["arrivals", "Staggered fade-up"],
  ["elements", "Elements"],
  ["layers", "Layers"],
  ["pages", "Page by page"],
  ["touch", "Phones and touch"],
  ["reduce", "Reduced motion"],
  ["keyframes", "Keyframes"],
] as const;

export function MotionLab() {
  const [slow, setSlow] = useState("1");
  const [osReduce, setOsReduce] = useState(false);
  const [override, setOverride] = useState<boolean | null>(null);
  const [replay, setReplay] = useState(0);
  const [width, setWidth] = useState("desktop");
  const reduce = override ?? osReduce;

  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setOsReduce(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);

  return (
    <div className={`inr${reduce ? " inr--reduce" : ""}`} data-slow={slow}>
      <header className="inr-hero">
        <p className="crumb">UI kit</p>
        <h1>Inertia, moving.</h1>
        <p className="inr-lede">
          Every motion in <code>docs/UI-REFERENCE.md</code>, running at its real timing: the page swap and staggered fade-up, each element, layer and page, and all 34 keyframes. Monochrome, card based, ink on paper; colour only where it means something.
        </p>
        <nav className="inr-index" aria-label="On this page">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#inr-${id}`}>
              {label}
            </a>
          ))}
        </nav>
      </header>

      <div className="inr-controls" role="group" aria-label="Motion controls">
        <span className="inr-control">
          <span className="inr-control-label">Speed</span>
          <Tabs
            seg
            label="Speed"
            items={[
              { id: "1", label: "Real time" },
              { id: "4", label: "Slow ×4" },
            ]}
            value={slow}
            onChange={setSlow}
          />
        </span>
        <span className="inr-control">
          <Switch on={reduce} onChange={(v) => setOverride(v === osReduce ? null : v)} label="Reduce motion" />
          <span>
            Reduce motion
            <span className="muted"> {override === null ? (osReduce ? "· your device asks for it" : "· your device setting") : "· preview"}</span>
          </span>
        </span>
        <button type="button" className="btn btn--small" onClick={() => setReplay((r) => r + 1)}>
          <Icon name="repeat" size={15} /> Replay the app arriving
        </button>
      </div>

      <Section id="app" title="Page transitions and the staggered fade-up" intro="A working copy of the app. Pick a page in the black rail, a project view in the tabs, or filter My tasks; hover the rail to open it.">
        <ol className="inr-steps">
          <li>
            <strong>Old page leaves:</strong> fades out and lifts 12 px, 260 ms.
          </li>
          <li>
            <strong>New page box</strong> fades in, 360 ms, scrolled to the top.
          </li>
          <li>
            <strong>Pieces rise one by one</strong> in reading order, {STEP} s apart, all started within {MAX_WAVE} s, at most {LIMIT}. Press a piece mid-arrival and it lands at once.
          </li>
        </ol>
        <div className="stage-tools">
          <Tabs
            seg
            label="App width"
            items={[
              { id: "desktop", label: "Desktop" },
              { id: "phone", label: "Phone, 390 px" },
            ]}
            value={width}
            onChange={setWidth}
          />
          <span className="muted">After a refresh the rail items slide in 12 px from the left, 0.04 s apart, and the top bar items drop 10 px.</span>
        </div>
        <div className="stage-frame" data-width={width} id="inr-app-frame">
          <Stage replay={replay} />
        </div>
      </Section>

      <Section id="tokens" title="Tokens" intro="Off-white page, white cards, near-black text and buttons. Colour carries meaning only: status, priority, warnings and each project's own colour.">
        <Tokens />
      </Section>

      <Section id="timing" title="Durations and curves" intro="Arrivals and travel take about 450–650 ms; hover and press 200–360 ms. Closing is faster than opening. Press Play to run every duration at once.">
        <Timing />
      </Section>

      <Section id="arrivals" title="The pieces of an arrival" intro="Each kind of piece has its own move. Play one row to see it alone, or the whole table as one wave.">
        <Arrivals />
      </Section>

      <Section id="elements" title="Elements" intro="“Press” means while the mouse button or finger is down. Every card is live.">
        <h3 className="inr-h3">Buttons and controls</h3>
        <Controls />
        <h3 className="inr-h3">Navigation</h3>
        <Navigation />
        <h3 className="inr-h3">Cards and lists</h3>
        <Cards />
        <h3 className="inr-h3">Labels and small marks</h3>
        <Labels />
        <h3 className="inr-h3">Icon hover details</h3>
        <p className="inr-note">Mouse only, 360 ms. Point at each icon.</p>
        <IconHovers />
        <h3 className="inr-h3">Loading</h3>
        <Loading />
      </Section>

      <Section id="layers" title="Layers" intro="Menus, dialogs, the task panel, tooltips and messages. Items inside rise 8 px one after another, starting 50–210 ms in.">
        <Layers />
      </Section>

      <Section id="pages" title="Page by page" intro="The motion particular to each page. Dashboard, List and Board live in the app at the top.">
        <PageDemos />
      </Section>

      <Section id="touch" title="Phones, tablets and touch" intro="Switch the app at the top to phone width to see the slide-over menu.">
        <Touch />
      </Section>

      <Section id="reduce" title="Reduced motion" intro="Turn on Reduce motion in the bar above to preview it, or set it on your device.">
        <ul className="inr-list">
          <li>The staggered fade-up, single arrivals and the scroll reveal are off.</li>
          <li>Slides, growth, lifts and counting are removed. Colour changes and simple fades stay.</li>
          <li>Page changes still fade.</li>
          <li>The turning logo and the light sweep stop. Hold to delete still holds: it is a safety delay.</li>
        </ul>
        <p className="inr-note">On Windows: Settings → Accessibility → Visual effects → Animation effects. On macOS and iOS: Settings → Accessibility → Motion.</p>
      </Section>

      <Section id="keyframes" title="Keyframes" intro="Every named animation. Press a tile to play it.">
        <Keyframes />
      </Section>
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro: string; children: ReactNode }) {
  return (
    <section className="inr-section" id={`inr-${id}`} aria-labelledby={`inr-${id}-h`}>
      <div className="inr-section-head">
        <h2 id={`inr-${id}-h`}>{title}</h2>
        <p>{intro}</p>
      </div>
      {children}
    </section>
  );
}

/* ---------- Tokens ---------- */

const COLOURS: [string, string, string][] = [
  ["--bg", "#f4f4f2", "Page"],
  ["--surface", "#ffffff", "Cards, inputs, menus"],
  ["--surface-2", "#fafaf9", "Row hover, table heads"],
  ["--surface-3", "#efefed", "Columns, tab bars"],
  ["--border", "#e6e6e3", "Lines"],
  ["--border-strong", "#d4d4d0", "Buttons, search"],
  ["--text", "#0a0a0a", "Main text"],
  ["--text-2", "#2e2e2e", "Secondary text"],
  ["--muted", "#74746f", "Quiet text"],
  ["--success", "#15803d", "Done, on track"],
  ["--warn", "#b45309", "At risk, blocked"],
  ["--danger", "#c62828", "Overdue, delete"],
];

function Tokens() {
  return (
    <div className="tokens">
      <div className="tok-block">
        <h3 className="inr-h3">Colours</h3>
        <ul className="tok-colours">
          {COLOURS.map(([t, v, use]) => (
            <li key={t}>
              <i style={{ background: v }} />
              <code>{t}</code>
              <span className="muted">
                {v} · {use}
              </span>
            </li>
          ))}
        </ul>
        <p className="tok-sub">Priorities</p>
        <p className="spec-row">
          {(["low", "medium", "high", "urgent"] as const).map((p) => (
            <span key={p} className={`prio prio--${p}`}>
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </span>
          ))}
        </p>
        <p className="tok-sub">Task status dots and project status pills</p>
        <p className="spec-row">
          {(["todo", "doing", "blocked", "review", "done"] as const).map((s) => (
            <span key={s} className="dot-label">
              <span className="dot" data-s={s} />
              {{ todo: "To do", doing: "In progress", blocked: "Blocked", review: "In review", done: "Done" }[s]}
            </span>
          ))}
        </p>
        <p className="spec-row">
          <span className="pill pill--ok">On track</span>
          <span className="pill pill--warn">At risk</span>
          <span className="pill pill--bad">Off track</span>
          <span className="pill pill--hold">On hold</span>
          <span className="pill pill--complete">Complete</span>
        </p>
      </div>
      <div className="tok-block">
        <h3 className="inr-h3">Type</h3>
        <div className="tok-type">
          <p className="t-h1">Page title, 28 / 680</p>
          <p className="t-h2">Dialog title, 18 / 650</p>
          <p className="t-h3">Card title, 14 / 650</p>
          <p className="t-num">2,418</p>
          <p className="t-body">Body, 14 / 400. The device&apos;s own interface font: Segoe UI, San Francisco or Roboto.</p>
          <p className="section-title">Section title, 11.5 / 650</p>
        </div>
        <h3 className="inr-h3">Shape and shadow</h3>
        <div className="tok-shapes">
          <span className="tok-shape" style={{ borderRadius: 8 }}>
            8 px
          </span>
          <span className="tok-shape" style={{ borderRadius: 12 }}>
            12 px
          </span>
          <span className="tok-shape" style={{ borderRadius: 14 }}>
            14 px card
          </span>
          <span className="tok-shape" style={{ borderRadius: 18 }}>
            18 px
          </span>
          <span className="tok-shape tok-shape--lg">Menus and dialogs</span>
        </div>
        <p className="inr-note">Hover the tiles: card shadows grow from resting to hover.</p>
      </div>
    </div>
  );
}

/* ---------- Durations and curves ---------- */

const DURATIONS: [string, number, string][] = [
  ["fast", DUR.fast, "Presses, ticks, drop lines"],
  ["hover", DUR.hover, "Button and item hovers"],
  ["exit", DUR.exit, "Anything closing, old page leaving"],
  ["label", DUR.label, "Side rail labels"],
  ["popover", DUR.popover, "Backdrops, small popups"],
  ["card", DUR.card, "Card hovers, task changes"],
  ["sidebar-out", DUR.sidebarOut, "Side rail closing"],
  ["sidebar-in", DUR.sidebarIn, "Side rail opening"],
  ["modal", DUR.modal, "Dialogs"],
  ["drawer", DUR.drawer, "Task panel, gliding tasks, calendar turn"],
  ["page", DUR.page, "Blocks revealed while scrolling"],
  ["glide", DUR.glide, "Tab pill"],
  ["liquid", DUR.liquid, "Task circle filling"],
  ["progress", DUR.progress, "Progress bars and charts"],
  ["hold", DUR.hold, "Hold to delete"],
  ["number", DUR.number, "Numbers counting up"],
];

const CURVES: [string, string, string][] = [
  ["standard", EASE.standard, "Buttons, hovers, icons"],
  ["enter", EASE.enter, "Things arriving: a long soft landing"],
  ["exit", EASE.exit, "Things leaving"],
  ["spring", EASE.spring, "Small overshoot: ticks, badges, switches"],
];

function Timing() {
  const [k, replay] = useReplay();
  const [c, replayCurves] = useReplay();
  return (
    <div className="timing">
      <div className="tok-block">
        <div className="timing-head">
          <h3 className="inr-h3">Durations</h3>
          <button type="button" className="btn btn--small primary" onClick={replay}>
            Play
          </button>
        </div>
        <ul className="lanes">
          {DURATIONS.map(([n, ms, use]) => (
            <li key={n}>
              <code>--dur-{n}</code>
              <span className="lane-ms">{ms} ms</span>
              <span className="lane" aria-hidden="true">
                <span className="lane-run" key={k} data-run={k > 0 || undefined} style={{ animationDuration: `var(--dur-${n})` }}>
                  <i />
                </span>
              </span>
              <span className="muted lane-use">{use}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="tok-block">
        <div className="timing-head">
          <h3 className="inr-h3">Curves, each over 1000 ms</h3>
          <button type="button" className="btn btn--small primary" onClick={replayCurves}>
            Race
          </button>
        </div>
        <ul className="lanes lanes--curves">
          {CURVES.map(([n, v, use]) => (
            <li key={n}>
              <code>--ease-{n}</code>
              <span className="lane" aria-hidden="true">
                <span className="lane-run" key={c} data-run={c > 0 || undefined} style={{ animationDuration: "calc(1000ms * var(--slow))", animationTimingFunction: v }}>
                  <i />
                </span>
              </span>
              <span className="muted lane-use">
                <code>{v}</code> {use}
              </span>
            </li>
          ))}
        </ul>
        <p className="inr-note">Spring overshoots the end and settles back; that's why it's kept to small things. Only the endless loading spinners are linear.</p>
      </div>
    </div>
  );
}

/* ---------- Arrivals ---------- */

const PIECES: { name: string; from: string; time: string; sample: ReactNode }[] = [
  {
    name: "Breadcrumb, page heading, tabs, toolbars, section titles",
    from: "16 px lower, 6 px blur (mouse and trackpad only)",
    time: "0.55 s",
    sample: (
      <>
        <p className="crumb">Projects</p>
        <p className="page-h1 page-h1--sm">Website relaunch</p>
      </>
    ),
  },
  {
    name: "Dashboard, project and overview cards",
    from: "16 px lower, 98.5% size, 6 px blur",
    time: "0.62 s",
    sample: (
      <span className="sample-row">
        <span className="stat stat--mini">42</span>
        <span className="stat stat--mini">17</span>
        <span className="stat stat--mini">128</span>
      </span>
    ),
  },
  {
    name: "Board columns and cards, calendar days, timeline frame",
    from: "16 px lower, 98.5% size",
    time: "0.62 s",
    sample: (
      <span className="sample-row">
        <span className="kcard kcard--mini">Copy</span>
        <span className="kcard kcard--mini">Photos</span>
        <span className="kcard kcard--mini">QA</span>
      </span>
    ),
  },
  { name: "White box behind lists and tables", from: "Fade only", time: "0.45 s", sample: <span className="rows rows--mini" /> },
  {
    name: "Rows, subtasks, comments, empty messages, “Add a task”",
    from: "16 px lower",
    time: "0.55 s",
    sample: (
      <span className="sample-col">
        <span className="row row--mini">Approve copy</span>
        <span className="row row--mini">Send proofs</span>
      </span>
    ),
  },
  {
    name: "Lines inside cards, report bars, activity, notifications",
    from: "10 px lower, +0.1 s",
    time: "0.5 s",
    sample: (
      <span className="sample-col">
        <span className="line">Sam moved Hero image</span>
        <span className="line">Ana completed Price list</span>
      </span>
    ),
  },
  {
    name: "Calendar tasks and milestones",
    from: "8 px lower, 90% size, spring, +0.15 s",
    time: "0.5 s",
    sample: (
      <span className="sample-row">
        <span className="cal-task" style={{ "--p": "var(--prio-high)" } as React.CSSProperties}>
          Go live
        </span>
        <span className="cal-task" style={{ "--p": "var(--prio-medium)" } as React.CSSProperties}>
          Shoot
        </span>
      </span>
    ),
  },
  {
    name: "Timeline bars",
    from: "20% width, growing from the start date, +0.15 s",
    time: "0.7 s",
    sample: (
      <span className="tl-track tl-track--mini">
        <span className="tl-bar" style={{ left: "10%", width: "70%", background: "#4f6bed" }} />
      </span>
    ),
  },
  {
    name: "Timeline bar names",
    from: "Fade, +0.45 s",
    time: "0.35 s",
    sample: (
      <span className="tl-static">
        <span className="tl-label">6 wk</span>
      </span>
    ),
  },
  {
    name: "Timeline task names",
    from: "12 px from the left, +0.1 s",
    time: "0.5 s",
    sample: (
      <span className="sample-col">
        <span className="tl-name">Research</span>
        <span className="tl-name">Design</span>
      </span>
    ),
  },
];

function Arrivals() {
  const table = useRef<HTMLDivElement>(null);
  const run = (el: Element | null | undefined) => el && enter(el as HTMLElement, document.documentElement);
  return (
    <>
      <div className="pieces" ref={table}>
        <div className="pieces-head" aria-hidden="true">
          <span>Piece</span>
          <span>Starts from</span>
          <span>Time</span>
          <span />
        </div>
        {PIECES.map((p, i) => (
          <div className="piece" key={p.name}>
            <span className="piece-name">{p.name}</span>
            <span className="muted">{p.from}</span>
            <span className="piece-time">{p.time}</span>
            <span className="piece-sample" data-piece={i}>
              {p.sample}
            </span>
            <button type="button" className="icon-btn" aria-label={`Play: ${p.name}`} onClick={() => run(table.current?.querySelector(`[data-piece="${i}"]`))}>
              <Icon name="repeat" size={16} />
            </button>
          </div>
        ))}
      </div>
      <p className="spec-row">
        <button type="button" className="btn primary btn--small" onClick={() => run(table.current)}>
          Play the table as one wave
        </button>
        <span className="muted">The gap shrinks on busy pages: {STEP} s, or less so the last piece starts within {MAX_WAVE} s.</span>
      </p>
      <div className="spec-grid">
        <Spec name="Something added later" look="A new task or comment." motion="Arrives alone, dropping in 8–12 px from above.">
          <AddedLater />
        </Spec>
        <Spec name="Further down the page" look="Blocks below the first screen." motion="Rise 8 px and fade in when scrolled to, 620 ms, up to 150 ms apart.">
          <ScrollReveal />
        </Spec>
        <Spec name="Labels that change" look="Counts, pills, priorities, dates, avatars." motion="Swell to 116% and back, 440 ms.">
          <LabelBeat />
        </Spec>
      </div>
    </>
  );
}

function AddedLater() {
  const [items, setItems] = useState(["Draft is in the shared folder."]);
  const box = useRef<HTMLDivElement>(null);
  const LINES = ["Looks good to me.", "Can we use the brighter photo?", "Moved to In review.", "Printer confirmed Friday."];
  return (
    <div className="spec-col">
      <div className="comments" ref={box}>
        {items.map((t, i) => (
          <p className="comment" key={i} data-i={i}>
            <span className="avatar avatar--sm">{["SK", "AL", "PS"][i % 3]}</span> {t}
          </p>
        ))}
      </div>
      <button
        type="button"
        className="btn btn--small"
        onClick={() => {
          const i = items.length;
          setItems([...items, LINES[i % LINES.length]!]);
          requestAnimationFrame(() => arrive(box.current?.querySelector(`[data-i="${i}"]`) as HTMLElement | null));
        }}
      >
        Add a comment
      </button>
    </div>
  );
}

function ScrollReveal() {
  const [k, replay] = useReplay();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    root.scrollTop = 0;
    let batch = 0;
    let batchAt = 0;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          io.unobserve(e.target);
          const now = performance.now();
          if (now - batchAt > 100) batch = 0;
          batchAt = now;
          const el = e.target as HTMLElement;
          el.dataset.shown = "";
          play(el, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: DUR.page, delay: Math.min(150, batch++ * 75), easing: EASE.enter, fill: "backwards" });
        });
      },
      { root, threshold: 0.2 },
    );
    root.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [k]);
  return (
    <div className="spec-col">
      <div className="reveal-box" ref={box} key={k} tabIndex={0} aria-label="Scroll to reveal blocks">
        {Array.from({ length: 8 }, (_, i) => (
          <div className="reveal panel-card" key={i}>
            Block {i + 1}
          </div>
        ))}
      </div>
      <button type="button" className="btn btn--small btn--ghost" onClick={replay}>
        Reset
      </button>
    </div>
  );
}

function LabelBeat() {
  const DATES = ["Today", "Tomorrow", "Fri 25", "Mon 28"];
  const [d, setD] = useState(0);
  const [n, setN] = useState(3);
  return (
    <span className="spec-row">
      <button type="button" className="bare" onClick={() => setD((d + 1) % DATES.length)} aria-label="Change date">
        <Beat value={d} className="date-chip">
          <Icon name="calendar" size={14} /> {DATES[d]}
        </Beat>
      </button>
      <button type="button" className="bare" onClick={() => setN(n + 1)} aria-label="Add a person">
        <Beat value={n} className="count">
          {n}
        </Beat>
      </button>
      <span className="muted">Press them</span>
    </span>
  );
}

/* ---------- Phones and touch ---------- */

function Touch() {
  return (
    <div className="touch">
      <table className="table">
        <thead>
          <tr>
            <th>Width</th>
            <th>Main changes</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Up to 1100 px</td>
            <td>“Unscheduled” moves under the calendar; dashboard lists stack.</td>
          </tr>
          <tr>
            <td>Up to 900 px</td>
            <td>The side rail becomes a slide-over menu; the page shrinks to 92% and moves aside.</td>
          </tr>
          <tr>
            <td>Up to 760 px</td>
            <td>Dialogs become sheets, tables become stacked blocks, board columns fill 82% of the width.</td>
          </tr>
        </tbody>
      </table>
      <ul className="inr-list">
        <li>Touch screens have no hover lifts: cards and rows shrink to 98.5% while pressed. Try it on a phone.</li>
        <li>Touch targets grow: switches are 44×26 px and dropdown items 44 px high.</li>
        <li>Drag and drop on touch needs a 280 ms hold; moving 8 px first scrolls.</li>
        <li>Android phones give short vibrations on completing a task, picking something up and hold to delete. iPhones don&apos;t support it.</li>
      </ul>
    </div>
  );
}

/* ---------- Keyframes ---------- */

const KEYFRAMES: [string, string, string, string?][] = [
  ["fade", "Opacity", "Backdrops, small swaps"],
  ["fade-out", "Opacity", "Backdrops, small swaps"],
  ["rise", "Up 8 px and fade", "Items in menus, dialogs, panels; subtasks"],
  ["pop", "Down 4 px, from 98%", "Calendar add form, timeline date label"],
  ["menu-in", "From 72%", "Menus"],
  ["modal-in", "From 88%", "Dialogs"],
  ["modal-out", "To 97%", "Dialogs"],
  ["sheet", "Up 40 px", "Phone dialogs"],
  ["sheet-out", "Down 60 px", "Phone dialogs"],
  ["drawer-in", "Full width from the right", "Task panel"],
  ["drawer-out", "Full width to the right", "Task panel"],
  ["toast-in", "Up 12 px, spring", "Messages"],
  ["toast-out", "Down 12 px", "Messages"],
  ["hint-in", "From 70%, spring", "Badges, hints, empty icons, today's number"],
  ["grow", "From zero width", "Bars", "bar"],
  ["grow-up", "From zero height", "Columns, today line", "col"],
  ["check-pop", "Tick swells in", "Task circles, checkboxes", "tick"],
  ["check-draw", "Tick is drawn", "Checkboxes", "draw"],
  ["liquid", "Fill rises", "Task circles", "liquid"],
  ["liquid-pop", "Circle swells once", "Task circles", "circle"],
  ["icon-hop", "Hops 3 px", "Active tab icon", "icon"],
  ["bell-ring", "Rings", "Bell", "bell"],
  ["nudge", "Shake", "Failed save, wrong password"],
  ["title-turn", "Slides 14 px", "Calendar month title", "text"],
  ["drop-line", "From 60% width", "Drag landing line", "line"],
  ["search-grow", "From 12% width", "Phone search", "pillbar"],
  ["signin-side", "48 px from the right", "Sign-in sheet"],
  ["signin-up", "72 px from below", "Sign-in sheet on phones"],
  ["spin", "Endless turn, 0.7 s", "Spinners", "ring"],
  ["orbit", "Endless turn, 2.4 s", "Splash logo", "logo"],
  ["shimmer", "Endless sweep, 1.4 s", "Page outlines", "skel"],
  ["pbtn-run", "Endless run, 1.1 s", "Saving button bar", "run"],
  ["page-enter", "Up 8 px", "The “choose a new password” card"],
  ["slide", "24 px from the right", "Nothing any more; replaced by drawer-in"],
];

function Keyframes() {
  const [played, setPlayed] = useState<Record<string, number>>({});
  return (
    <ul className="kf-grid">
      {KEYFRAMES.map(([name, move, used, shape]) => (
        <li key={name}>
          <button type="button" className="kf-tile" onClick={() => setPlayed({ ...played, [name]: (played[name] ?? 0) + 1 })} aria-label={`Play ${name}: ${move}`}>
            <span className="kf-stage">
              <span key={played[name] ?? 0} className={`kf kf--${name} kf-shape--${shape ?? "box"}`} data-played={played[name] ? true : undefined}>
                {shape === "tick" || shape === "draw" ? (
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
                  </svg>
                ) : shape === "icon" ? (
                  <Icon name="board" size={26} />
                ) : shape === "bell" ? (
                  <Icon name="bell" size={26} />
                ) : shape === "text" ? (
                  "March"
                ) : null}
              </span>
            </span>
            <code>{name}</code>
            <span className="kf-move">{move}</span>
            <span className="muted kf-used">{used}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
