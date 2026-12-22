"use client";

/*
 * A small working copy of the app: floating black rail, see-through top bar, and four pages.
 * Changing page or project view plays the full transition from section 4 of the reference:
 * old page lifts out (260 ms), the new page box fades in (360 ms), then its pieces rise one by one.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EASE, enter, glide, play, settings } from "./engine";
import { Icon, type IconName } from "./Icons";
import { Beat, Circle, Num, PRIO, Progress, STATUS, Tabs, type Prio, type Status } from "./Kit";

type Page = "dashboard" | "tasks" | "project" | "reports";
type View = { page: Page; tab: string };

const NAV: { id: Page; label: string; icon: IconName }[] = [
  { id: "dashboard", label: "Dashboard", icon: "home" },
  { id: "tasks", label: "My tasks", icon: "list" },
  { id: "project", label: "Website relaunch", icon: "folder" },
  { id: "reports", label: "Reports", icon: "chart" },
];

const TITLE: Record<Page, string> = { dashboard: "Dashboard", tasks: "My tasks", project: "Website relaunch", reports: "Reports" };

export function Stage({ replay }: { replay: number }) {
  const [view, setView] = useState<View>({ page: "dashboard", tab: "board" });
  const [railOpen, setRailOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);
  const busy = useRef(false);

  /** After a refresh: no wait for an old page; the rail and top bar arrive too. */
  const refresh = useCallback(() => {
    const el = page.current;
    const root = stage.current;
    if (!el || !root || !scroller.current) return;
    scroller.current.scrollTop = 0;
    play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: EASE.enter, always: true });
    enter(el, scroller.current);
    root.querySelectorAll<HTMLElement>(".rail-link, .rail-logo").forEach((item, i) =>
      play(item, [{ opacity: 0, transform: "translateX(-12px)" }, { opacity: 1, transform: "none" }], { duration: 550, delay: i * 40, easing: EASE.enter, fill: "backwards" }),
    );
    root.querySelectorAll<HTMLElement>(".topbar > *:not(.tb-progress)").forEach((item, i) =>
      play(item, [{ opacity: 0, transform: "translateY(-10px)" }, { opacity: 1, transform: "none" }], { duration: 550, delay: i * 40, easing: EASE.enter, fill: "backwards" }),
    );
  }, []);

  // First arrival when the stage is first seen, then whenever the page's "Replay" is pressed.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    if (replay > 0) return refresh();
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) {
        io.disconnect();
        refresh();
      }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [replay, refresh]);

  /** Old page out, new page in. */
  async function go(next: View) {
    setMenuOpen(false);
    if (busy.current || (next.page === view.page && next.tab === view.tab)) return;
    const el = page.current;
    if (!el) return;
    busy.current = true;
    const { slow, reduce } = settings(el);
    const out = el.animate(
      reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-12px)" }],
      { duration: 260 * slow, easing: EASE.exit, fill: "forwards" },
    );
    await out.finished.catch(() => {});
    flushSync(() => setView(next));
    out.cancel();
    if (scroller.current) scroller.current.scrollTop = 0;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360 * slow, easing: EASE.enter });
    enter(el, scroller.current ?? el);
    busy.current = false;
  }

  // The rail opens on hover after 160 ms and closes 300 ms after leaving.
  const hover = (open: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setRailOpen(open), open ? 160 : 300);
  };

  return (
    <div className="stage" ref={stage} data-menu={menuOpen || undefined}>
      <aside className="rail" data-open={railOpen || undefined} onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} aria-label="App navigation">
        <div className="rail-logo">
          <span className="logo-mark" aria-hidden="true" />
          <span className="rail-label">Inertia</span>
        </div>
        {NAV.map((n) => (
          <button key={n.id} type="button" className="rail-link" data-active={view.page === n.id || undefined} aria-current={view.page === n.id ? "page" : undefined} onClick={() => go({ page: n.id, tab: view.tab })}>
            <Icon name={n.icon} size={19} />
            <span className="rail-label">{n.label}</span>
          </button>
        ))}
      </aside>
      <button type="button" className="stage-scrim" aria-label="Close menu" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} />
      <div className="stage-main">
        <header className="topbar" data-scrolled={scrolled > 0 || undefined}>
          <button type="button" className="icon-btn tb-menu" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <Icon name="menu" />
          </button>
          <span className="tb-title">{TITLE[view.page]}</span>
          <span className="tb-search">
            <Icon name="search" size={16} />
            Search
          </span>
          <span className="tb-right">
            <button type="button" className="icon-btn bell-btn" aria-label="Notifications, 3 new">
              <Icon name="bell" />
              <span className="badge">3</span>
            </button>
            <span className="avatar" aria-hidden="true">
              PS
            </span>
          </span>
          <i className="tb-progress" style={{ transform: `scaleX(${scrolled})` }} aria-hidden="true" />
        </header>
        <div
          className="stage-scroll"
          ref={scroller}
          onScroll={(e) => {
            const t = e.currentTarget;
            setScrolled(t.scrollHeight > t.clientHeight ? t.scrollTop / (t.scrollHeight - t.clientHeight) : 0);
          }}
        >
          <div className="page" ref={page}>
            {view.page === "dashboard" && <Dashboard open={(p) => go({ page: p, tab: view.tab })} />}
            {view.page === "tasks" && <MyTasks />}
            {view.page === "project" && <Project tab={view.tab} onTab={(tab) => go({ page: "project", tab })} />}
            {view.page === "reports" && <Reports />}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Pages ---------- */

function Head({ crumb, title, children }: { crumb: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <p className="crumb">{crumb}</p>
      <div className="page-head-row">
        <h3 className="page-h1">{title}</h3>
        {children}
      </div>
    </div>
  );
}

const PROJECTS = [
  { name: "Website relaunch", color: "#4f6bed", status: "On track", tone: "ok", done: 64 },
  { name: "Spring catalogue", color: "#e8832a", status: "At risk", tone: "warn", done: 38 },
  { name: "Warehouse move", color: "#15803d", status: "Off track", tone: "bad", done: 21 },
];

function Dashboard({ open }: { open: (p: Page) => void }) {
  return (
    <>
      <Head crumb="Northwind workspace" title="Good morning, Priya" />
      <p className="section-title">This week</p>
      <div className="stats">
        {[
          { label: "Open tasks", n: 42, icon: "list" as const },
          { label: "Due this week", n: 17, icon: "calendar" as const },
          { label: "Completed", n: 128, icon: "check" as const },
          { label: "Hours logged", n: 316, icon: "timeline" as const },
        ].map((s) => (
          <div className="stat" key={s.label}>
            <span className="stat-icon">
              <Icon name={s.icon} />
            </span>
            <span className="stat-label">{s.label}</span>
            <strong className="stat-n">
              <Num value={s.n} />
            </strong>
          </div>
        ))}
      </div>
      <p className="section-title">Projects</p>
      <div className="pcards">
        {PROJECTS.map((p) => (
          <button type="button" className="pcard" key={p.name} style={{ "--stripe": p.color } as React.CSSProperties} onClick={() => open("project")}>
            <span className="pcard-top">
              <strong>{p.name}</strong>
              <span className={`pill pill--${p.tone}`}>{p.status}</span>
            </span>
            <Progress value={p.done} color={p.color} />
            <span className="pcard-foot">
              {p.done}% done
              <Icon name="right" size={16} className="pcard-arrow" />
            </span>
          </button>
        ))}
      </div>
      <div className="duo">
        <div className="panel-card">
          <h4>Due soon</h4>
          {["Approve homepage copy", "Send catalogue proofs", "Book removal van", "Review sitemap"].map((t, i) => (
            <p className="line" key={t}>
              <span className="dot" data-s={["doing", "todo", "blocked", "review"][i]} />
              {t}
              <span className="line-date">{["Today", "Tue", "Wed", "Fri"][i]}</span>
            </p>
          ))}
        </div>
        <div className="panel-card">
          <h4>Activity</h4>
          {["Sam moved “Hero image” to In review", "Ana completed “Price list export”", "Lee commented on “Shelving plan”", "You created “Stock count”"].map((t) => (
            <p className="act" key={t}>
              {t}
            </p>
          ))}
        </div>
      </div>
    </>
  );
}

type Task = { id: string; title: string; status: Status; prio: Prio; due: number };
const TASKS: Task[] = [
  { id: "t1", title: "Approve homepage copy", status: "doing", prio: "high", due: 1 },
  { id: "t2", title: "Send catalogue proofs to printer", status: "todo", prio: "urgent", due: 2 },
  { id: "t3", title: "Book the removal van", status: "blocked", prio: "medium", due: 3 },
  { id: "t4", title: "Review the sitemap", status: "review", prio: "low", due: 5 },
  { id: "t5", title: "Price list export", status: "done", prio: "medium", due: 0 },
  { id: "t6", title: "Photograph new stock", status: "todo", prio: "high", due: 8 },
];
const DAY = ["Today", "Tomorrow", "Thu 24", "Fri 25", "Sat 26", "Sun 27", "Mon 28", "Tue 29", "Wed 30"];

function MyTasks() {
  const [tasks, setTasks] = useState(TASKS);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<"due" | "prio">("due");
  const list = useRef<HTMLDivElement>(null);
  const rank: Record<Prio, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
  const shown = tasks
    .filter((t) => (filter === "all" ? true : filter === "open" ? t.status !== "done" : t.status === "done"))
    .sort((a, b) => (sort === "due" ? a.due - b.due : rank[a.prio] - rank[b.prio]));

  return (
    <>
      <Head crumb="Northwind workspace" title="My tasks" />
      <div className="toolbar">
        <Tabs
          seg
          label="Show"
          items={[
            { id: "all", label: "All" },
            { id: "open", label: "Open" },
            { id: "done", label: "Done" },
          ]}
          value={filter}
          onChange={(v) => glide(list.current, () => setFilter(v))}
        />
        <button type="button" className="btn btn--small" onClick={() => glide(list.current, () => setSort(sort === "due" ? "prio" : "due"))}>
          Sort by {sort === "due" ? "priority" : "due date"}
        </button>
      </div>
      <div className="rows" ref={list}>
        {shown.map((t) => (
          <div className="row" key={t.id} data-glide={t.id}>
            <Circle
              done={t.status === "done"}
              label={`Complete ${t.title}`}
              onToggle={() => glide(list.current, () => setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, status: x.status === "done" ? "todo" : "done" } : x))))}
            />
            <span className="dot" data-s={t.status} title={STATUS[t.status]} />
            <span className="row-title" data-done={t.status === "done" || undefined}>
              {t.title}
            </span>
            <span className={`prio prio--${t.prio}`}>{PRIO[t.prio]}</span>
            <span className="row-date">{DAY[t.due] ?? "Later"}</span>
          </div>
        ))}
        {shown.length === 0 && <p className="empty-line">Nothing here. Switch to All to see every task.</p>}
      </div>
    </>
  );
}

function Project({ tab, onTab }: { tab: string; onTab: (t: string) => void }) {
  return (
    <>
      <Head crumb="Projects" title="Website relaunch">
        <Tabs
          label="Project view"
          items={[
            { id: "board", label: "Board", icon: "board" },
            { id: "calendar", label: "Calendar", icon: "calendar" },
            { id: "timeline", label: "Timeline", icon: "timeline" },
          ]}
          value={tab}
          onChange={onTab}
        />
      </Head>
      {tab === "board" && <Board />}
      {tab === "calendar" && <MiniCalendar />}
      {tab === "timeline" && <MiniTimeline />}
    </>
  );
}

const COLUMNS: { s: Status; cards: [string, Prio][] }[] = [
  { s: "todo", cards: [["Write launch email", "medium"], ["Pick hero photo", "low"]] },
  { s: "doing", cards: [["Homepage copy", "high"], ["Navigation menu", "medium"]] },
  { s: "review", cards: [["Sitemap", "low"]] },
  { s: "done", cards: [["Domain renewal", "urgent"], ["Analytics", "medium"]] },
];

function Board() {
  return (
    <div className="board">
      {COLUMNS.map((c) => (
        <div className="col" key={c.s}>
          <p className="col-head">
            <span className="dot" data-s={c.s} />
            {STATUS[c.s]}
            <span className="count">{c.cards.length}</span>
          </p>
          {c.cards.map(([t, p]) => (
            <div className="kcard" key={t}>
              {t}
              <span className={`prio prio--${p}`}>{PRIO[p]}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MiniCalendar() {
  const tasks: Record<number, [string, Prio][]> = { 3: [["Copy review", "high"]], 9: [["Photo shoot", "medium"]], 11: [["Launch email", "urgent"], ["QA pass", "low"]], 16: [["Go live", "high"]] };
  return (
    <div className="cal-wrap">
      <div className="cal">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span className="cal-dow" key={d}>
            {d}
          </span>
        ))}
        {Array.from({ length: 21 }, (_, i) => (
          <div className="cal-day" key={i} data-today={i === 8 || undefined} data-weekend={i % 7 > 4 || undefined}>
            <span className="cal-n">{i + 14 > 31 ? i - 17 : i + 14}</span>
            {(tasks[i] ?? []).map(([t, p]) => (
              <span className="cal-task" key={t} style={{ "--p": `var(--prio-${p})` } as React.CSSProperties}>
                {t}
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className="unsched">
        <p className="col-head">Unscheduled</p>
        <span className="cal-task" style={{ "--p": "var(--prio-low)" } as React.CSSProperties}>
          Favicon
        </span>
        <span className="cal-task" style={{ "--p": "var(--prio-medium)" } as React.CSSProperties}>
          404 page
        </span>
      </div>
    </div>
  );
}

const BARS: [string, number, number, string][] = [
  ["Research", 0, 3, "#6b7280"],
  ["Copy", 2, 5, "#4f6bed"],
  ["Design", 3, 6, "#e8832a"],
  ["Build", 6, 7, "#0a0a0a"],
  ["Launch", 12, 2, "#e0524d"],
];

function MiniTimeline() {
  return (
    <div className="tl-frame">
      {BARS.map(([n, start, len, c]) => (
        <div className="tl-row" key={n}>
          <span className="tl-name">{n}</span>
          <span className="tl-track">
            <span className="tl-bar" style={{ left: `${(start / 14) * 100}%`, width: `${(len / 14) * 100}%`, background: c }}>
              <span className="tl-label">{len} wk</span>
            </span>
          </span>
        </div>
      ))}
      <i className="tl-today" style={{ left: `calc(6.5rem + (100% - 6.5rem) * ${7 / 14})` }} aria-hidden="true" />
    </div>
  );
}

function Reports() {
  const [hot, setHot] = useState<number | null>(null);
  const bars = [62, 80, 45, 92, 70, 55, 88];
  return (
    <>
      <Head crumb="Northwind workspace" title="Reports" />
      <div className="stats stats--3">
        {[
          ["On-time rate", 87, "%"],
          ["Tasks closed", 214, ""],
          ["Avg. cycle, days", 4, ""],
        ].map(([l, n, u]) => (
          <div className="stat" key={l as string}>
            <span className="stat-label">{l}</span>
            <strong className="stat-n">
              <Num value={n as number} />
              {u}
            </strong>
          </div>
        ))}
      </div>
      <div className="panel-card">
        <h4>Tasks closed per week</h4>
        <div className="rchart" onMouseLeave={() => setHot(null)}>
          {bars.map((b, i) => (
            <span className="rbar" key={i} data-dim={hot !== null && hot !== i ? true : undefined} onMouseEnter={() => setHot(i)} style={{ height: `${b}%` }}>
              <Beat value={hot === i} className="rbar-n">
                {hot === i ? b : ""}
              </Beat>
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
