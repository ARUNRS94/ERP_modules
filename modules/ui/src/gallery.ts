/*
 * Every piece of @erp/ui, with what it is for and a snippet to copy. The site's /ui page shows each one live;
 * a test checks this list against the package's exports and stylesheet, so they can't drift apart.
 */
export type Kind = "component" | "effect" | "transition" | "illustration";

export interface Piece {
  key: string;
  name: string;
  kind: Kind;
  /** What it is, in a sentence. */
  what: string;
  /** When to reach for it (and when not). */
  when: string;
  /** The smallest working use. */
  code: string;
  /** Exports it relies on (checked by the test). */
  uses?: string[];
  /** Classes it relies on (checked by the test). */
  classes?: string[];
}

export const KINDS: { key: Kind; name: string; blurb: string }[] = [
  { key: "component", name: "Components", blurb: "The parts every screen is built from." },
  { key: "effect", name: "Effects", blurb: "Small moments that say something happened." },
  { key: "transition", name: "Transitions", blurb: "How things arrive, leave and move, so people can follow the change." },
  { key: "illustration", name: "Illustrations", blurb: "Line drawings for empty and first-run screens." },
];

export const PIECES: Piece[] = [
  { key: "button", name: "Button", kind: "component", what: "Primary, secondary, danger and ghost buttons. They press down onto their own carbon copy.", when: "One primary button per view: the thing people came to do. Danger for what can't be undone.", code: `<Button onClick={save}>Save order</Button>\n<Button variant="secondary">Cancel</Button>\n<Button variant="danger">Cancel invoice</Button>\n<Button busy>Saving</Button>`, uses: ["Button"], classes: ["ui-btn", "ui-btn--secondary", "ui-btn--danger", "ui-btn--ghost", "ui-spinner"] },
  { key: "pill", name: "Status pill", kind: "component", what: "A status in its colour: blue for moving along, yellow for waiting on someone, green for done, red for stopped.", when: "Every status, in lists and on records. toneFor() picks the colour from the status key.", code: `<Pill status="pending" />\n<Pill status="approved" />\n<Pill tone="pink">Selling</Pill>`, uses: ["Pill", "toneFor", "labelFor"], classes: ["ui-pill", "ui-pill--good", "ui-pill--warn", "ui-pill--bad", "ui-pill--info"] },
  { key: "steps", name: "Status steps", kind: "component", what: "Where a record is on its usual path. Done steps fill in; the current one is ringed; an off-path end (cancelled, rejected) shows in red.", when: "At the top of a record, so people see what came before and what comes next.", code: `<Steps current="approved" steps={[\n  { key: "draft", label: "Draft" },\n  { key: "approved", label: "Approved" },\n  { key: "paid", label: "Paid" },\n]} />`, uses: ["Steps"], classes: ["ui-steps", "ui-step--done", "ui-step--now", "ui-step--off"] },
  { key: "table", name: "Table", kind: "component", what: "Rows you can click or press Enter on to open. New or changed rows glow yellow once.", when: "Lists of records. Put numbers in num columns so they line up on the right.", code: `<DataTable rows={orders} onOpen={open} flash={justSaved}\n  columns={[{ key: "number", label: "Order" }, { key: "total", label: "Total", num: true, render: (r) => inr(r.total) }]} />`, uses: ["DataTable", "inr"], classes: ["ui-table", "ui-table-wrap", "ui-flash"] },
  { key: "field", name: "Form field", kind: "component", what: "A label, the input, a hint, and the server's error under it in red.", when: "Every input. Show the error the module sends back on the field it names.", code: `<Field label="GSTIN" hint="15 characters" error={errors.gstin}>\n  {(id) => <input id={id} className="ui-input" />}\n</Field>`, uses: ["Field"], classes: ["ui-field", "ui-input", "ui-form", "ui-error"] },
  { key: "tabs", name: "Tabs", kind: "component", what: "Switch between views of one thing. One underline slides to the chosen tab; arrow keys move between tabs.", when: "Up to 7 views of the same module. More than that wants a menu.", code: `<Tabs label="Payroll" value={tab} onChange={setTab}\n  tabs={[{ key: "runs", label: "Salary runs" }, { key: "leave", label: "Leave" }]} />`, uses: ["Tabs"], classes: ["ui-tabs", "ui-tab", "ui-tabs-bar"] },
  { key: "modal", name: "Dialog", kind: "component", what: "A form or question over the page. Escape or clicking outside closes it; focus returns where it was.", when: "Short forms (add a bin, reject with a reason). Long forms want a page or a drawer.", code: `<Modal open={open} onClose={close} title="Reject request"\n  footer={<Button variant="danger" onClick={reject}>Reject</Button>}>\n  …\n</Modal>`, uses: ["Modal"], classes: ["ui-modal", "ui-backdrop"] },
  { key: "drawer", name: "Drawer", kind: "component", what: "A record slides in from the right, over the list it came from.", when: "Opening one record from a list, so people don't lose their place.", code: `<Drawer open={!!record} onClose={close} title={record.number}>…</Drawer>`, uses: ["Drawer"], classes: ["ui-drawer", "ui-backdrop--side"] },
  { key: "toast", name: "Toast", kind: "component", what: "A short note in the corner: saved, refused, failed. It goes by itself.", when: "After an action, to say it worked or why it didn't. Not for anything people must read later.", code: `// Once: <Toaster><App /></Toaster>\nconst toast = useToast();\ntoast("Invoice INV-0042 saved", "good");`, uses: ["Toaster", "useToast"], classes: ["ui-toasts", "ui-toast", "ui-toast--good", "ui-toast--bad"] },
  { key: "card", name: "Card", kind: "component", what: "A sheet of paper. With copies, a pink and a yellow copy peek out underneath, like a carbon set.", when: "Figures, summaries and a record's header. Use copies once per screen at most.", code: `<Card copies>…</Card>`, uses: ["Card"], classes: ["ui-card", "ui-card--copies"] },
  { key: "empty", name: "Empty state", kind: "component", what: "A drawing, what is missing, and the action that fills it.", when: "Every list that can be empty. Say what to do, not that there's nothing.", code: `<EmptyState art="box" title="No bins yet"\n  action={<Button>Add a bin</Button>}>Add the racks and shelves first.</EmptyState>`, uses: ["EmptyState"], classes: ["ui-empty"] },
  { key: "skeleton", name: "Skeleton", kind: "component", what: "Grey lines with a light sweeping across, where content is about to load.", when: "Lists and records that take a moment. Not for under 300 ms; it then flickers.", code: `{loading ? <Skeleton lines={5} /> : <DataTable … />}`, uses: ["Skeleton"], classes: ["ui-skeleton"] },
  { key: "progress", name: "Progress bar", kind: "component", what: "How far along something is, or a moving bar when nobody knows.", when: "Imports, salary runs, uploads.", code: `<Progress label="Importing" value={60} />\n<Progress label="Working" />`, uses: ["Progress"], classes: ["ui-progress", "ui-progress--busy"] },
  { key: "accordion", name: "Accordion", kind: "component", what: "A heading that opens to show more. It grows to its own height.", when: "Rules, details and help that most people don't need every time.", code: `<Accordion title="How PF is worked out">…</Accordion>`, uses: ["Accordion"], classes: ["ui-accordion", "ui-accordion-panel"] },
  { key: "timeline", name: "Timeline", kind: "component", what: "Things that happened, in order, on a line.", when: "A record's history and approval steps.", code: `<Timeline items={[{ title: "Approved by Accounts", meta: "22 Dec, 10:40" }]} />`, uses: ["Timeline"], classes: ["ui-timeline"] },
  { key: "tooltip", name: "Tooltip", kind: "component", what: "A short label on hover or keyboard focus.", when: "Explaining an icon or short term. Never for anything people need to do their job.", code: `<Tooltip label="Loss of pay"><abbr>LOP</abbr></Tooltip>`, uses: ["Tooltip"], classes: ["ui-tooltip"] },

  { key: "stamp", name: "Rubber stamp", kind: "effect", what: "APPROVED lands on the page big and tilted, then settles, like a stamp on paper.", when: "The moment a record is approved, paid or cancelled. Once per action, not on every load.", code: `<Stamp key={record.status}>APPROVED</Stamp>\n<Stamp tone="bad">CANCELLED</Stamp>`, uses: ["Stamp"], classes: ["ui-stamp", "ui-stamp--bad"] },
  { key: "tick", name: "Tick that draws itself", kind: "effect", what: "A circle pops in and a tick is drawn inside it.", when: "Finishing something with several steps: an import, a salary run, a filing.", code: `<Tick label="Imported" />`, uses: ["Tick"], classes: ["ui-tick"] },
  { key: "shake", name: "Shake on refusal", kind: "effect", what: "The field the server refused shakes once, like a head saying no.", when: "Automatically on Field when it gets an error.", code: `<Field label="Amount" error="Only ₹6,800 is due.">…</Field>`, uses: ["Field"], classes: ["ui-field--bad"] },
  { key: "flash", name: "Highlighter flash", kind: "effect", what: "A row glows yellow, like a highlighter, then dries.", when: "The row someone just added or changed, so they find it in the list.", code: `<DataTable flash={new Set([saved.id])} … />`, uses: ["DataTable"], classes: ["ui-flash"] },
  { key: "countup", name: "Count-up number", kind: "effect", what: "A figure counts up to its new value.", when: "Totals on a dashboard or a run's summary when they change.", code: `<CountUp value={net} format={(n) => inr(Math.round(n))} />`, uses: ["CountUp"] },
  { key: "pulse", name: "Pulse", kind: "effect", what: "A dot that sends out rings.", when: "Unread or live: a new notification, something waiting for you.", code: `<Pulse label="3 waiting for you" />`, uses: ["Pulse"], classes: ["ui-pulse"] },
  { key: "press", name: "Carbon press", kind: "effect", what: "Buttons sit on a copy of themselves and press down onto it.", when: "Built into Button.", code: `<Button>Post journal</Button>`, uses: ["Button"], classes: ["ui-btn"] },
  { key: "shimmer", name: "Shimmer", kind: "effect", what: "Light sweeps across loading lines.", when: "Built into Skeleton.", code: `<Skeleton />`, uses: ["Skeleton"], classes: ["ui-skeleton"] },

  { key: "rise", name: "Rise in", kind: "transition", what: "Dialogs rise a little and settle; toasts too.", when: "Something new on top of the page.", code: `.ui-modal { animation: ui-rise … }`, classes: ["ui-modal"] },
  { key: "slide", name: "Slide from the side", kind: "transition", what: "A drawer slides in from the right edge.", when: "Opening a record from a list.", code: `<Drawer …/>`, classes: ["ui-drawer"] },
  { key: "stagger", name: "One after another", kind: "transition", what: "List items arrive in quick turn, top to bottom.", when: "The first time a short list appears. Not on every refresh.", code: `<ul className="ui-stagger">{items.map((it, i) => <li style={{ "--i": i }}>…</li>)}</ul>`, classes: ["ui-stagger"] },
  { key: "view", name: "View change", kind: "transition", what: "The new view slides in from the side the tab sits on.", when: "Switching tabs, so people feel where they went.", code: `<section key={tab} className="ui-enter--right">…</section>`, classes: ["ui-enter", "ui-enter--left", "ui-enter--right"] },
  { key: "underline", name: "Sliding underline", kind: "transition", what: "One underline moves to the chosen tab.", when: "Built into Tabs.", code: `<Tabs …/>`, uses: ["Tabs"], classes: ["ui-tabs-bar"] },
  { key: "grow", name: "Grow open", kind: "transition", what: "A panel opens to exactly its own height (no fixed max-height).", when: "Built into Accordion; the CSS works on any grid wrapper.", code: `.panel { display: grid; grid-template-rows: 0fr; transition: grid-template-rows … }\n.open .panel { grid-template-rows: 1fr }`, uses: ["Accordion"], classes: ["ui-accordion-panel"] },
  { key: "pillchange", name: "Status change", kind: "transition", what: "A pill scales in when its status changes; status steps fill in.", when: "Built into Pill and Steps: re-key the pill on status.", code: `<Pill key={status} status={status} />`, uses: ["Pill"], classes: ["ui-pill"] },

  { key: "art-inbox", name: "Inbox", kind: "illustration", what: "An in-tray with papers.", when: "Empty inboxes, notifications and approvals.", code: `<Illustration name="inbox" />`, uses: ["Illustration"] },
  { key: "art-box", name: "Box", kind: "illustration", what: "A taped carton.", when: "Stock, bins, pick lists.", code: `<Illustration name="box" />`, uses: ["Illustration"] },
  { key: "art-receipt", name: "Receipt", kind: "illustration", what: "A torn-off bill with a pink copy.", when: "Invoices, expenses, payments, attachments.", code: `<Illustration name="receipt" />`, uses: ["Illustration"] },
  { key: "art-people", name: "People", kind: "illustration", what: "Two people.", when: "Employees, customers, sign-in users.", code: `<Illustration name="people" />`, uses: ["Illustration"] },
  { key: "art-calendar", name: "Calendar", kind: "illustration", what: "A month page with one day marked.", when: "Due dates, leave, attendance.", code: `<Illustration name="calendar" />`, uses: ["Illustration"] },
  { key: "art-ledger", name: "Ledger", kind: "illustration", what: "A ruled book in two columns.", when: "Accounts, journals, reports.", code: `<Illustration name="ledger" />`, uses: ["Illustration"] },
  { key: "art-search", name: "Search", kind: "illustration", what: "A magnifier.", when: "No results for a search or filter.", code: `<Illustration name="search" />`, uses: ["Illustration"] },
  { key: "art-shield", name: "Shield", kind: "illustration", what: "A shield with a tick.", when: "Risks, compliance, access and sign-in.", code: `<Illustration name="shield" />`, uses: ["Illustration"] },
];
