/*
 * Plain-language guides for each module: what it is for, where it sits in the business, what each
 * status means and how a record moves on. Written for people who don't know the code or ERP jargon.
 * guides.test.ts checks the statuses and moves against the modules' own lists and flows.
 */

export interface Move {
  /** The status it moves to. */
  to: string;
  /** What makes it move, in plain words. */
  how: string;
}

export interface StatusInfo {
  key: string;
  label: string;
  meaning: string;
  next: Move[];
  /** On the usual path from start to finish (shown in order at the top). */
  main?: boolean;
}

export interface Link {
  module: string;
  why: string;
}

export interface Guide {
  module: string;
  /** What it is for, for someone who has never used an ERP. */
  plain: string;
  /** Who uses it day to day. */
  who: string;
  before: Link[];
  after: Link[];
  /** What a record is called here, e.g. "an order". */
  record?: string;
  statuses?: StatusInfo[];
  actions: { name: string; meaning: string }[];
  rules: string[];
  terms?: { term: string; meaning: string }[];
}

const GST = [
  { term: "GST", meaning: "Goods and Services Tax, added to the price. Within your own state it is split into CGST and SGST; to another state it is charged as IGST." },
  { term: "CGST / SGST / IGST", meaning: "Central and State GST (half each) for a buyer in your state; Integrated GST (the full rate) for a buyer in another state." },
];

export const GUIDES: Guide[] = [
  {
    module: "crm",
    plain: "Your list of people and the sales you are chasing. Each deal sits at a stage (new, qualified, proposal sent, negotiation) with a chance of winning, so the pipeline shows not just how much you might sell but how much you will probably sell, and when. Every call, email and meeting is noted on the person and the deal, and tasks remind you what to do next.",
    who: "Sales people every day; the owner for the pipeline and forecast.",
    before: [
      { module: "leads", why: "A qualified lead becomes a contact and a deal here." },
      { module: "customers", why: "A contact or deal can be linked to the customer company." },
    ],
    after: [{ module: "quotations", why: "A deal at the proposal stage is usually backed by a quotation." }],
    record: "a deal",
    statuses: [
      { key: "open", label: "Open", meaning: "Being worked on, at one of the open stages. Its amount counts in the forecast, weighed by the stage's chance.", main: true, next: [{ to: "won", how: "Move it to the won stage." }, { to: "lost", how: "Move it to the lost stage, saying why." }] },
      { key: "won", label: "Won", meaning: "They bought. It counts as won in the month it closed.", main: true, next: [{ to: "open", how: "Move it back to an open stage if it fell through." }] },
      { key: "lost", label: "Lost", meaning: "They went elsewhere. The reason is kept, to learn from.", next: [{ to: "open", how: "Move it back to an open stage if they come back." }] },
    ],
    actions: [
      { name: "Contacts", meaning: "Name, email, phone, job title, company and tags such as decision-maker." },
      { name: "Deals", meaning: "What you hope to sell, for how much, to whom, and when it should close." },
      { name: "Move a deal", meaning: "Drag it on to the next stage; its chance of winning follows the stage." },
      { name: "Log an activity", meaning: "A call, email, meeting or note, on the person and the deal." },
      { name: "Tasks", meaning: "Something to do by a date. The agenda shows what is late, due today and coming up." },
      { name: "Pipeline and forecast", meaning: "Deals by stage, the win rate, and what should close each month, weighed by chance." },
    ],
    rules: [
      "Each email belongs to one contact.",
      "A deal lost needs a reason.",
      "Won and lost deals can't be edited until they are moved back to an open stage.",
      "Changing a stage's chance re-weighs every open deal at that stage.",
      "There is always one open, one won and one lost stage; a stage with deals in it can't be removed.",
    ],
    terms: [
      { term: "Pipeline", meaning: "All the open deals, by stage." },
      { term: "Weighted amount", meaning: "A deal's amount times its chance of winning: ₹1,00,000 at 25% counts as ₹25,000." },
      { term: "Stale deal", meaning: "An open deal nobody has done anything with for two weeks." },
    ],
  },
  {
    module: "helpdesk",
    plain: "Where customers' questions and complaints go, so none are forgotten. Each becomes a ticket with a number. Depending on how urgent it is, it must be answered within a few hours and solved within a day or two; the helpdesk counts down and shows anything running late.",
    who: "Support staff answer tickets; the manager watches the deadlines and ratings.",
    before: [{ module: "customers", why: "A ticket can be linked to the customer who raised it." }],
    after: [{ module: "notifications", why: "The customer is told when you reply." }],
    record: "a ticket",
    statuses: [
      { key: "new", label: "New", meaning: "Just came in. Nobody has answered yet; the first-answer clock is running.", main: true, next: [{ to: "open", how: "Reply to the customer." }, { to: "pending", how: "Reply and ask them for something." }, { to: "resolved", how: "Solve it straight away." }, { to: "closed", how: "Close it without answering (spam or a duplicate), saying why." }] },
      { key: "open", label: "Open", meaning: "Being worked on.", main: true, next: [{ to: "pending", how: "Ask the customer for something." }, { to: "resolved", how: "Mark it solved." }] },
      { key: "pending", label: "Waiting on customer", meaning: "You asked them for something. The solve clock is stopped.", next: [{ to: "open", how: "They reply, or you move it back." }, { to: "resolved", how: "Mark it solved." }] },
      { key: "resolved", label: "Solved", meaning: "Fixed. The customer can rate it, or reply to open it again.", main: true, next: [{ to: "open", how: "The customer replies: it opens again." }, { to: "closed", how: "Three days pass without a reply, or you close it." }] },
      { key: "closed", label: "Closed", meaning: "Finished. A new problem needs a new ticket.", main: true, next: [] },
    ],
    actions: [
      { name: "Raise a ticket", meaning: "Who asked, how (email, phone, WhatsApp…), what about, and how urgent." },
      { name: "Reply or note", meaning: "A reply goes to the customer; an internal note is only for your team." },
      { name: "Canned replies", meaning: "Answers you send often, filled in with the customer's name and the ticket number." },
      { name: "Assign", meaning: "Give the ticket to someone. Whoever answers first takes it if nobody has." },
      { name: "Rate", meaning: "The customer scores the help from 1 to 5." },
      { name: "Response times", meaning: "Hours to the first answer and to a solution, for each priority." },
    ],
    rules: [
      "Urgent: answer within 1 hour, solve within 4. High: 4 and 24. Normal: 8 and 48. Low: 24 and 96. Each company can change these.",
      "Only replies to the customer stop the first-answer clock; internal notes don't.",
      "While waiting on the customer the solve clock stops, and the waiting time is added to the deadline.",
      "Closing a new ticket without an answer needs a reason.",
      "A ticket is rated once, after it is solved.",
    ],
    terms: [
      { term: "SLA", meaning: "Service level agreement: the promised time to answer and to solve." },
      { term: "Breached", meaning: "Past its deadline and still not answered or solved." },
      { term: "CSAT", meaning: "Customer satisfaction: the average of the 1–5 ratings." },
    ],
  },
  {
    module: "timesheets",
    plain: "Who spent how many hours on which project. People note their hours each day (or press start and stop on a timer) and send in their week; a manager checks and approves it. Approved hours become the project's labour cost, and the hours you can charge for show what to bill the customer.",
    who: "Everyone who works on projects logs time; managers approve; the owner reads the reports.",
    before: [{ module: "projects", why: "Time is logged against open projects." }],
    after: [{ module: "projects", why: "Approved hours, at each person's cost per hour, are added to the project's actual cost." }],
    record: "a week's timesheet",
    statuses: [
      { key: "draft", label: "Being filled in", meaning: "The person is still adding their hours for the week.", main: true, next: [{ to: "submitted", how: "Send the week for approval." }] },
      { key: "submitted", label: "Waiting for approval", meaning: "Sent in. The hours can't be changed now.", main: true, next: [{ to: "approved", how: "A manager approves it." }, { to: "rejected", how: "A manager sends it back with a note." }, { to: "draft", how: "The person withdraws it to change something." }] },
      { key: "rejected", label: "Sent back", meaning: "Needs changes. The note says what.", next: [{ to: "submitted", how: "Fix it and send it again." }] },
      { key: "approved", label: "Approved", meaning: "Checked. Its hours count as the project's cost.", main: true, next: [{ to: "draft", how: "A manager reopens it for a correction, saying why." }] },
    ],
    actions: [
      { name: "Log time", meaning: "A day, a project, what you did, how many hours, and whether the customer pays for it." },
      { name: "Timer", meaning: "Start it when you begin, stop it when you finish; the time is rounded up to the next quarter hour." },
      { name: "My week", meaning: "Your hours as a grid, projects down and days across, with totals." },
      { name: "Approve", meaning: "Managers approve a week or send it back with a note." },
      { name: "Rates", meaning: "What an hour of each person costs you, and what you charge for it." },
      { name: "Reports", meaning: "Utilization (billable hours against a full week) and hours, cost and billable value per project." },
    ],
    rules: [
      "Hours go in quarter hours, never more than 24 in a day, and not for days that haven't come yet.",
      "Closed projects can't take more time.",
      "A week can only change while it is being filled in or after it is sent back.",
      "Nobody approves their own week, and sending one back needs a note.",
      "Only approved hours count as project cost.",
    ],
    terms: [
      { term: "Billable", meaning: "Hours the customer pays for. Travel or internal meetings usually aren't." },
      { term: "Utilization", meaning: "Billable hours as a share of a full working week (8 hours a weekday)." },
    ],
  },
  {
    module: "billing",
    plain: "For selling something people pay for every month or year: software, a maintenance contract, a membership. You set up plans; each customer subscribes to one, perhaps after a free trial. When a period ends the next bill is raised on its own, and an unpaid bill first marks the customer late and later cancels them.",
    who: "The owner or accounts team; customers usually choose and change their plan themselves in your app.",
    before: [{ module: "customers", why: "A subscription can be linked to a customer, to use their name and email." }],
    after: [{ module: "tenancy", why: "Software sold by subscription usually gives each customer their own organization." }],
    record: "a subscription",
    statuses: [
      { key: "trialing", label: "Free trial", meaning: "Using it for free until the trial ends. Nothing has been billed.", main: true, next: [{ to: "active", how: "The trial ends; the next renewal run raises the first bill." }, { to: "cancelled", how: "Cancel during the trial: it ends at once, with nothing to pay." }] },
      { key: "active", label: "Active", meaning: "Paying. A bill is raised at the start of every period.", main: true, next: [{ to: "past_due", how: "A bill is still unpaid after its due date (7 days after it was raised)." }, { to: "paused", how: "Pause it: no bills until it resumes." }, { to: "cancelled", how: "Cancel: at the end of the period already paid for, or at once." }] },
      { key: "past_due", label: "Late", meaning: "A bill is overdue. It still works, but it is chased.", next: [{ to: "active", how: "The overdue bills are paid." }, { to: "cancelled", how: "Still unpaid 30 days after the due date, or cancelled by hand." }] },
      { key: "paused", label: "Paused", meaning: "On hold (a seasonal business). No bills are raised.", next: [{ to: "active", how: "Resume it: a new period starts that day, with its bill." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "cancelled", label: "Cancelled", meaning: "Ended. To come back, start a new subscription.", main: true, next: [] },
    ],
    actions: [
      { name: "Plans", meaning: "A name, a price per seat, monthly or yearly, a free trial of some days, GST, what it includes and usage limits." },
      { name: "Subscribe", meaning: "A customer starts a plan, with a number of seats." },
      { name: "Change plan", meaning: "Move up or down, or change seats. The difference for the days left is billed now, or kept as credit for the next bill." },
      { name: "Cancel or keep", meaning: "Cancel at the end of the period (and take it back if they change their mind), or at once." },
      { name: "Run renewals", meaning: "Done every day: raises the bills that are due and chases late ones. Running it twice raises nothing new." },
      { name: "Record usage", meaning: "Count what they use (invoices sent, GB stored) against the plan's limit." },
      { name: "Pay or void a bill", meaning: "Mark a bill paid, or cancel one raised by mistake." },
    ],
    rules: [
      "Each period is billed once, however often renewals run.",
      "A customer can't have the same plan twice at once.",
      "Changing between monthly and yearly credits the unused days and starts a new period that day.",
      "Credit from a downgrade is taken off the next bills, before GST.",
      "Existing subscribers keep their price when a plan's price changes, until they change plan.",
      "A retired plan can't be chosen by new customers.",
    ],
    terms: [
      { term: "MRR", meaning: "Monthly recurring revenue: what all paying subscriptions bring in each month, with yearly plans counted as a twelfth." },
      { term: "Proration", meaning: "Charging only for the days left when someone changes plan part-way through a period." },
      { term: "Seat", meaning: "One user (or unit) of a plan; the price is per seat." },
    ],
  },
  {
    module: "tenancy",
    plain: "For one app that many companies use, each with their own separate data. Each company is an organization with its own web address (kaveri.yourapp.com). Whoever starts it owns it and can invite colleagues by email link, choosing who may manage the organization.",
    who: "Owners and admins of each organization; the people who run the app look after all of them.",
    before: [{ module: "auth", why: "People sign in before they start or join an organization." }],
    after: [
      { module: "access", why: "Inside an organization, roles decide what each member may do." },
      { module: "billing", why: "Each organization can have its own subscription." },
    ],
    record: "an organization",
    statuses: [
      { key: "active", label: "Open", meaning: "In use. Its members can sign in to it.", main: true, next: [{ to: "suspended", how: "The people who run the app suspend it (unpaid, misuse)." }, { to: "closed", how: "An owner closes it, typing its web address to confirm." }] },
      { key: "suspended", label: "Suspended", meaning: "Nobody can use it for now. Its data is kept.", next: [{ to: "active", how: "The people who run the app reopen it." }, { to: "closed", how: "An owner closes it." }] },
      { key: "closed", label: "Closed", meaning: "Shut by its owner. Its data is kept, and open invitations are cancelled.", main: true, next: [{ to: "active", how: "The people who run the app reopen it." }] },
    ],
    actions: [
      { name: "Start an organization", meaning: "A name and a web address; you become its owner." },
      { name: "Invite", meaning: "By email, as an owner, admin or member. The link works once, for 7 days, and only for that email." },
      { name: "Change roles or remove", meaning: "Owners and admins manage members." },
      { name: "Hand over ownership", meaning: "Make another member the owner; you stay on as an admin." },
      { name: "Leave or close", meaning: "Leave an organization, or (as owner) close it." },
    ],
    rules: [
      "There is always at least one owner: the last owner can't leave, be removed or lose the role.",
      "Only owners make, change or remove owners. Admins manage everyone else.",
      "Someone who isn't a member is told the organization doesn't exist.",
      "Some web addresses (www, admin, api…) are kept for the app itself.",
      "Each organization's data is kept apart by its id, in every module.",
    ],
    terms: [
      { term: "Tenant", meaning: "One customer company using a shared app, with its own private data." },
      { term: "Owner, admin, member", meaning: "Owners can do everything, including closing it; admins manage members; members just use it." },
    ],
  },
  {
    module: "leads",
    plain: "A lead is someone who might buy from you: a call, an Instagram message, a walk-in. This module keeps the list of them, reminds you to follow up, and shows how many turn into customers.",
    who: "Sales people and the owner.",
    before: [{ module: "customers", why: "An existing customer can be linked to a new lead." }],
    after: [{ module: "enquiries", why: "When the lead asks for something specific, record it as an enquiry." }],
    record: "a lead",
    statuses: [
      { key: "new", label: "New", meaning: "Just came in. Nobody has spoken to them yet.", main: true, next: [{ to: "contacted", how: "Complete a follow-up (a call, visit or message), or move it by hand." }, { to: "lost", how: "Mark it lost, with a reason." }] },
      { key: "contacted", label: "Contacted", meaning: "You have spoken to them at least once.", main: true, next: [{ to: "qualified", how: "Record their first enquiry, or move it by hand." }, { to: "lost", how: "Mark it lost, with a reason." }] },
      { key: "qualified", label: "Qualified", meaning: "They have a real need you can quote for.", main: true, next: [{ to: "proposal", how: "Move it by hand when you have sent a proposal." }, { to: "won", how: "One of their enquiries becomes an order." }, { to: "lost", how: "All their enquiries are lost or cancelled, or you mark it lost." }] },
      { key: "proposal", label: "Proposal", meaning: "You have sent them a price and are waiting for an answer.", main: true, next: [{ to: "won", how: "One of their enquiries becomes an order." }, { to: "lost", how: "All their enquiries are lost or cancelled, or you mark it lost." }] },
      { key: "won", label: "Won", meaning: "They placed an order. This is final.", main: true, next: [] },
      { key: "lost", label: "Lost", meaning: "They went elsewhere or stopped responding. The reason is kept.", next: [{ to: "contacted", how: "Re-open it by moving it back to contacted (or re-open one of its enquiries)." }] },
    ],
    actions: [
      { name: "Add a lead", meaning: "Name, phone, where they came from (Instagram, referral…), and how much it might be worth." },
      { name: "Plan a follow-up", meaning: "A call, visit or message on a date. Due follow-ups show up as a to-do list." },
      { name: "Mark it hot, warm or cold", meaning: "How likely they are to buy, so you call the hot ones first." },
      { name: "See the funnel", meaning: "How many leads are at each stage, where they came from, and how many you win." },
    ],
    rules: ["A lost lead needs a reason.", "A won lead can't change status.", "A lost lead can only be re-opened to contacted."],
    terms: [{ term: "Funnel", meaning: "The count of leads at each stage, from new to won. It shows where you lose people." }],
  },
  {
    module: "enquiries",
    plain: "An enquiry is a specific request from a lead: “decorate our reception on 14 Feb at the Leela, about 400 guests, budget ₹2.5 lakh”. One lead can have several (reception, mehendi, sangeet), and each gets a number based on the lead's.",
    who: "Sales people who meet clients and prepare quotations.",
    before: [
      { module: "leads", why: "Every enquiry belongs to a lead (or directly to a customer)." },
      { module: "customers", why: "Needed later to make an order." },
    ],
    after: [{ module: "quotations", why: "You price the enquiry in a quotation." }],
    record: "an enquiry",
    statuses: [
      { key: "ongoing", label: "Ongoing", meaning: "You are talking to the client and preparing a price.", main: true, next: [{ to: "quoted", how: "A quotation for it is sent." }, { to: "on_hold", how: "Put it on hold (the client asked you to wait)." }, { to: "converted", how: "An order is made from its quotation." }, { to: "lost", how: "Mark it lost, with a reason." }, { to: "cancelled", how: "Cancel it (the client called the event off)." }] },
      { key: "quoted", label: "Quoted", meaning: "The client has a price and you are waiting or negotiating.", main: true, next: [{ to: "on_hold", how: "Put it on hold." }, { to: "converted", how: "An order is made from its quotation." }, { to: "lost", how: "Mark it lost, with a reason." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "converted", label: "Converted", meaning: "It became an order. Its lead is marked won.", main: true, next: [] },
      { key: "on_hold", label: "On hold", meaning: "Paused, for example until the client fixes the date.", next: [{ to: "quoted", how: "A quotation for it is sent." }, { to: "converted", how: "An order is made from its quotation." }, { to: "ongoing", how: "Re-open it." }, { to: "lost", how: "Mark it lost." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "lost", label: "Lost", meaning: "The client chose someone else (the reason is kept). Its open quotation revisions are rejected.", next: [{ to: "ongoing", how: "Re-open it (needs the re-open permission)." }] },
      { key: "cancelled", label: "Cancelled", meaning: "The client called it off, so nobody won it.", next: [{ to: "ongoing", how: "Re-open it." }] },
    ],
    actions: [
      { name: "Record an enquiry", meaning: "Event type, date (or “tentative”), venue, guests, budget, what they want (stage, flowers, lights…) and how serious they seem." },
      { name: "Put on hold, lose, cancel or re-open", meaning: "Keep the list honest; lost ones keep the reason for later analysis." },
      { name: "See the summary", meaning: "Enquiries by type, with how many were won and lost." },
    ],
    rules: [
      "Numbered from the lead: lead L-00001 gives enquiries E-00001-1, E-00001-2…",
      "The first enquiry moves its lead to qualified; a converted one makes the lead won.",
      "When every enquiry of a lead is lost or cancelled, the lead is lost too.",
      "A converted enquiry can't be lost: cancel the order instead.",
      "Only open enquiries (ongoing, quoted, on hold) can be changed.",
    ],
    terms: [{ term: "Seriousness (S25–S100)", meaning: "Your guess of how likely the client is to book: 25%, 50%, 75% or 100%." }],
  },
  {
    module: "quotations",
    plain: "A quotation is the price you send for an enquiry, item by item. When the client negotiates you don't overwrite it: you make a new revision (Rev 1, Rev 2…), so you can always see what was offered and what changed.",
    who: "Sales people, and the owner who checks margins.",
    before: [
      { module: "enquiries", why: "Each quotation prices one enquiry and shares its number." },
      { module: "catalog", why: "Items and rates can come from the catalog." },
    ],
    after: [{ module: "sales-orders", why: "When the client agrees, the accepted revision becomes an order." }],
    record: "a revision (Rev 0, Rev 1…)",
    statuses: [
      { key: "draft", label: "Draft", meaning: "Being prepared. Only a draft can be edited, and there is only one at a time.", main: true, next: [{ to: "sent", how: "Send it to the client." }, { to: "accepted", how: "Make the order straight from the draft." }, { to: "rejected", how: "The enquiry is lost or cancelled." }] },
      { key: "sent", label: "Sent", meaning: "With the client. It is locked: to change anything, start the next revision.", main: true, next: [{ to: "accepted", how: "The order is made from this revision." }, { to: "superseded", how: "A newer revision is sent, or another revision is accepted." }, { to: "rejected", how: "The enquiry is lost or cancelled." }] },
      { key: "accepted", label: "Accepted", meaning: "The client agreed to this revision and the order was made from it.", main: true, next: [] },
      { key: "superseded", label: "Superseded", meaning: "Replaced by a newer revision. Kept to show how the price changed.", next: [] },
      { key: "rejected", label: "Rejected", meaning: "The enquiry was lost or cancelled while this revision was open.", next: [] },
    ],
    actions: [
      { name: "Start the quotation", meaning: "Opens Rev 0 for an enquiry, with today's date and a validity period." },
      { name: "Fill in items", meaning: "Grouped by aspect (Stage, Flowers…): item, size, quantity, rate, and your own cost for the margin." },
      { name: "Send", meaning: "Locks the revision and marks the enquiry quoted." },
      { name: "Revise", meaning: "Copies the latest revision into a new draft with a note of why (e.g. “client cut the flower budget”)." },
      { name: "Compare revisions", meaning: "Shows what was added, removed or changed and how the total moved." },
      { name: "Negotiation report", meaning: "How much the first price dropped by the time the client agreed." },
    ],
    rules: [
      "Sent revisions can't be edited.",
      "Only one draft at a time.",
      "The discount can't be more than the total of the items.",
      "People without the cost permission don't see your costs or margins.",
      "To make an order, the client must be linked to a customer record.",
    ],
    terms: [
      { term: "Revision", meaning: "One version of the price. Rev 0 is the first; each change makes the next." },
      { term: "Margin", meaning: "The price after discount minus your own cost: what you keep." },
      ...GST,
    ],
  },
  {
    module: "sales-orders",
    plain: "An order is what the client has agreed to buy. This module follows it from the moment it is booked, through the advance payment and production, until it is delivered.",
    who: "Sales, production and dispatch teams.",
    before: [
      { module: "quotations", why: "An order is usually made from an accepted quotation." },
      { module: "customers", why: "Every order is for a customer." },
    ],
    after: [
      { module: "manufacturing", why: "Plan production for what was ordered." },
      { module: "invoicing", why: "Bill the client for what was ordered." },
      { module: "payments", why: "Record the advance and the balance." },
    ],
    record: "an order",
    statuses: [
      { key: "order_received", label: "Order received", meaning: "Booked, nothing done yet.", main: true, next: [{ to: "advance_pending", how: "Move it while you wait for the advance." }, { to: "confirmed", how: "Confirm it, or record the first payment (it confirms itself)." }, { to: "cancelled", how: "Cancel it (only with no payments), with a reason." }] },
      { key: "advance_pending", label: "Advance pending", meaning: "Waiting for the client's advance before starting.", next: [{ to: "confirmed", how: "Record the advance, or confirm it by hand." }, { to: "cancelled", how: "Cancel it (only with no payments)." }] },
      { key: "confirmed", label: "Confirmed", meaning: "Go-ahead given. Items and prices can still be changed until work starts.", main: true, next: [{ to: "in_production", how: "Start making it." }, { to: "ready_for_dispatch", how: "It's in stock, so it's ready to send." }, { to: "delivered", how: "Deliver it straight away." }, { to: "cancelled", how: "Cancel it (only with no payments)." }] },
      { key: "in_production", label: "In production", meaning: "Being made. The order can't be edited any more.", main: true, next: [{ to: "production_done", how: "Everything is made." }, { to: "ready_for_dispatch", how: "Packed and ready." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "production_done", label: "Production done", meaning: "Everything is made.", main: true, next: [{ to: "ready_for_dispatch", how: "Packed and ready to send." }, { to: "delivered", how: "Deliver it." }] },
      { key: "ready_for_dispatch", label: "Ready for dispatch", meaning: "Packed and waiting for transport.", main: true, next: [{ to: "delivered", how: "Record the delivery." }] },
      { key: "delivered", label: "Delivered", meaning: "The client has everything.", main: true, next: [{ to: "closed", how: "Close it once it is billed and paid." }] },
      { key: "closed", label: "Closed", meaning: "Finished. Nothing more to do.", main: true, next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Called off. The reason is kept.", next: [] },
    ],
    actions: [
      { name: "Take an order", meaning: "Directly, or from a quotation revision (quantities and prices can be adjusted)." },
      { name: "Record finished units", meaning: "How many of each item production has made." },
      { name: "Record deliveries", meaning: "All at once or in parts; the order becomes delivered when everything has gone." },
      { name: "Raise a service order", meaning: "A repair or complaint on an earlier order. It gets that order's number with an S (SO-00012S), and is free unless you add prices." },
    ],
    rules: [
      "An order can only move along the allowed steps (you can't deliver an unconfirmed order).",
      "It can be edited only until production starts, and never below what is made or billed.",
      "You can't deliver more than was ordered.",
      "An order with payments can't be cancelled.",
    ],
    terms: [{ term: "Advance", meaning: "Part of the price paid before work starts." }, ...GST],
  },
  {
    module: "invoicing",
    plain: "An invoice is the bill you give the client, with GST worked out. You can bill an order all at once or in parts, and any advance already paid is taken off what is due.",
    who: "Accounts.",
    before: [
      { module: "sales-orders", why: "Most invoices bill an order." },
      { module: "customers", why: "A direct invoice (e.g. a design fee) is for a customer." },
    ],
    after: [{ module: "payments", why: "Record what the client pays against the invoice." }],
    record: "an invoice",
    statuses: [
      { key: "issued", label: "Issued", meaning: "A valid bill. What is still due falls as payments come in.", main: true, next: [{ to: "cancelled", how: "Cancel it with a reason (only if nothing has been paid against it)." }] },
      { key: "cancelled", label: "Cancelled", meaning: "Withdrawn. Its number is kept so there are no gaps; issue a new one instead.", next: [] },
    ],
    actions: [
      { name: "Preview", meaning: "See what can still be billed on an order." },
      { name: "Bill an order", meaning: "All of it, or some quantities now and the rest later." },
      { name: "Direct invoice", meaning: "A bill not tied to an order, such as a consultation fee." },
      { name: "Ageing", meaning: "Who owes you how much, and how overdue: not yet due, 1–30, 31–60, 61–90 or more than 90 days." },
    ],
    rules: [
      "Invoices are never edited: cancel and issue a new one.",
      "You can't bill more than was ordered.",
      "A paid invoice can't be cancelled.",
      "GST is split into CGST and SGST in your state, IGST outside it.",
    ],
    terms: [...GST, { term: "Ageing", meaning: "Unpaid bills grouped by how many days overdue they are." }],
  },
  {
    module: "payments",
    plain: "Money in and money out: what clients pay you (receipts) and what you pay vendors and others (payouts). Each payment can be linked to the bill or order it settles, and the module stops you recording more than is due.",
    who: "Accounts and the owner.",
    before: [
      { module: "invoicing", why: "Receipts settle invoices." },
      { module: "sales-orders", why: "Advances are paid against orders." },
      { module: "purchasing", why: "Payouts settle purchase orders." },
      { module: "expenses", why: "Payouts settle approved expenses." },
    ],
    after: [{ module: "cashflow", why: "Actual money in and out feeds the cash flow plan." }],
    record: "a payment",
    statuses: [
      { key: "recorded", label: "Recorded", meaning: "The money moved. It counts against the bill it settles.", main: true, next: [{ to: "voided", how: "Void it with a reason (for example the cheque bounced)." }] },
      { key: "voided", label: "Voided", meaning: "Reversed. It stays on record but no longer counts.", next: [] },
    ],
    actions: [
      { name: "Record a receipt", meaning: "Money from a client: amount, how it was paid (cash, UPI, bank…) and the reference." },
      { name: "Record a payout", meaning: "Money to a vendor or anyone else." },
      { name: "Ledger", meaning: "Every payment in a period, with running totals." },
    ],
    rules: ["You can't record more than is still due on a bill.", "The same reference twice, or the same payee, amount and date, is flagged as a likely duplicate.", "Payments are voided, never deleted."],
    terms: [{ term: "Receipt / payout", meaning: "Money coming in / going out." }, { term: "Void", meaning: "Cancel a payment while keeping it on record." }],
  },
  {
    module: "purchasing",
    plain: "A purchase order (PO) is what you send a vendor to buy materials or a service. It is approved before it goes out, and when goods arrive you record what came and what was damaged.",
    who: "Purchase team, the approver (owner or manager), and stores.",
    before: [
      { module: "vendors", why: "Every PO is to a vendor." },
      { module: "projects", why: "A PO can be charged to a project and cost head." },
    ],
    after: [
      { module: "inventory", why: "Goods received go into stock." },
      { module: "payments", why: "Pay the vendor against the PO." },
      { module: "expenses", why: "The vendor's bill can be linked to the PO." },
    ],
    record: "a PO",
    statuses: [
      { key: "draft", label: "Draft", meaning: "Being prepared. It can be edited freely.", main: true, next: [{ to: "pending_approval", how: "Submit it for approval." }, { to: "approved", how: "Approve it directly (if you can approve)." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "pending_approval", label: "Waiting for approval", meaning: "Submitted; an approver has to check it.", main: true, next: [{ to: "approved", how: "The approver approves it." }, { to: "draft", how: "The approver sends it back for changes, with a reason." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "approved", label: "Approved", meaning: "Cleared to buy. It now counts as money you have committed.", main: true, next: [{ to: "sent", how: "Mark it sent to the vendor." }, { to: "partially_received", how: "Some goods arrive." }, { to: "received", how: "Everything arrives." }, { to: "cancelled", how: "Cancel it (only if nothing has arrived)." }] },
      { key: "sent", label: "Sent to vendor", meaning: "The vendor has the order.", main: true, next: [{ to: "partially_received", how: "Some goods arrive." }, { to: "received", how: "Everything arrives." }, { to: "cancelled", how: "Cancel it (only if nothing has arrived)." }] },
      { key: "partially_received", label: "Partly received", meaning: "Some goods have arrived; the rest is still expected.", next: [{ to: "received", how: "The rest arrives." }, { to: "closed", how: "Close it: the rest won't come." }] },
      { key: "received", label: "Received", meaning: "Everything ordered has arrived.", main: true, next: [{ to: "closed", how: "Close it once it is paid." }] },
      { key: "closed", label: "Closed", meaning: "Finished.", main: true, next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Called off before anything arrived.", next: [] },
    ],
    actions: [
      { name: "Raise a PO", meaning: "Vendor, items, quantities, rates and GST." },
      { name: "Submit, approve or send back", meaning: "The approval step before money is committed." },
      { name: "Receive goods (GRN)", meaning: "What arrived and how much was damaged. Good items go into stock." },
      { name: "Vendor balances", meaning: "What each vendor has been ordered, received and paid, and what you still owe." },
      { name: "Duplicate", meaning: "Copy a PO into a new draft for a repeat order." },
    ],
    rules: [
      "Goods can only be received on an approved PO.",
      "Damaged items don't go into stock.",
      "You can't receive more than was ordered (unless allowed).",
      "A PO with goods received can't be cancelled, only closed.",
    ],
    terms: [{ term: "PO", meaning: "Purchase order: your written order to a vendor." }, { term: "GRN", meaning: "Goods receipt note: the record of what actually arrived." }, ...GST],
  },
  {
    module: "expenses",
    plain: "Day-to-day spending that isn't a purchase order: travel, a tea bill, an electrician's charge, a vendor's bill. Someone other than the person who spent checks and approves it before it is paid.",
    who: "Everyone who spends; a manager approves.",
    before: [
      { module: "vendors", why: "A bill can be from a known vendor." },
      { module: "purchasing", why: "A vendor's bill can be linked to its PO so it isn't counted twice." },
      { module: "projects", why: "An expense can be charged to a project and cost head." },
    ],
    after: [
      { module: "payments", why: "Approved expenses are paid." },
      { module: "projects", why: "Approved expenses count as the project's actual cost." },
    ],
    record: "an expense",
    statuses: [
      { key: "submitted", label: "Submitted", meaning: "Recorded and waiting for someone to review it.", main: true, next: [{ to: "approved", how: "A reviewer (not the person who recorded it) approves it." }, { to: "rejected", how: "The reviewer rejects it, with a reason." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "approved", label: "Approved", meaning: "Accepted. It can be paid and counts as spent.", main: true, next: [{ to: "cancelled", how: "Cancel it with a reason." }] },
      { key: "rejected", label: "Rejected", meaning: "Not accepted, for example no bill attached.", next: [{ to: "submitted", how: "Fix it and submit it again." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "cancelled", label: "Cancelled", meaning: "Withdrawn.", next: [] },
    ],
    actions: [
      { name: "Record a spend", meaning: "Who was paid, what for, and the lines with amounts and GST." },
      { name: "Approve or reject", meaning: "The review step." },
      { name: "Summary", meaning: "Spending by category, project or period." },
    ],
    rules: [
      "You can't approve an expense you recorded yourself.",
      "Small amounts can be set to approve themselves.",
      "The same bill number from the same vendor is flagged as a duplicate.",
    ],
  },
  {
    module: "inventory",
    plain: "Your stock: how much of each item you have in each store or site, and what it is worth. Every movement in or out is recorded, so you can always see why the number is what it is.",
    who: "Stores and purchase teams.",
    before: [
      { module: "purchasing", why: "Goods received on a PO come into stock." },
      { module: "catalog", why: "The items being stocked." },
    ],
    after: [
      { module: "manufacturing", why: "Production uses materials from stock and puts finished goods back." },
      { module: "indents", why: "Sites and kitchens ask stores for items." },
    ],
    actions: [
      { name: "Receive", meaning: "Items come in at a cost. The average cost per unit is updated." },
      { name: "Issue", meaning: "Items go out for a job." },
      { name: "Transfer", meaning: "Move items from one store to another." },
      { name: "Adjust", meaning: "Correct the count (broken, lost, found), with a reason." },
      { name: "Count", meaning: "Enter what you physically counted; the difference is adjusted for you." },
      { name: "Reorder level", meaning: "The level below which an item shows as running low." },
      { name: "Ledger and value", meaning: "Every movement of an item, and the value of everything in stock." },
    ],
    rules: ["You can't issue more than is in stock.", "Every adjustment needs a reason.", "Nothing is edited after the fact: corrections are new movements."],
    terms: [{ term: "Moving average cost", meaning: "The average price paid per unit, updated each time new stock arrives at a different price." }, { term: "Reorder level", meaning: "The minimum you want to keep; below it, it's time to buy more." }],
  },
  {
    module: "manufacturing",
    plain: "Making things: what goes into each product (its recipe), production orders for what was ordered, the materials used, and the finished items going into stock.",
    who: "The production manager and workshop.",
    before: [
      { module: "sales-orders", why: "Production is planned for confirmed orders." },
      { module: "catalog", why: "Products and materials." },
      { module: "inventory", why: "Materials are taken from stock." },
    ],
    after: [
      { module: "inventory", why: "Finished items go into stock." },
      { module: "sales-orders", why: "The order shows how many units are finished." },
    ],
    record: "a production order",
    statuses: [
      { key: "planned", label: "Planned", meaning: "Created with the materials needed; work hasn't started. The plan can still change.", main: true, next: [{ to: "in_progress", how: "Start it, or record the first material used." }, { to: "cancelled", how: "Cancel it with a reason." }] },
      { key: "in_progress", label: "In progress", meaning: "Being made. It moves through the workshop stages (carpentry, finishing, packing).", main: true, next: [{ to: "completed", how: "Record that every item is finished." }, { to: "cancelled", how: "Cancel it with a reason." }] },
      { key: "completed", label: "Completed", meaning: "Everything is made and in stock.", main: true, next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Stopped.", next: [] },
    ],
    actions: [
      { name: "Bill of materials", meaning: "What one unit needs, e.g. a crib needs 4.5 cft of teak and 0.75 l of polish." },
      { name: "Plan production for an order", meaning: "Works out the materials needed from the recipe." },
      { name: "Use materials", meaning: "Takes them out of stock." },
      { name: "Record finished items", meaning: "Puts them into stock and onto the order." },
      { name: "Board", meaning: "How many production orders are at each stage." },
    ],
    rules: ["You can't use more material than is in stock.", "An order can have only one production order.", "A product can't be one of its own materials."],
    terms: [{ term: "BOM (bill of materials)", meaning: "The recipe: materials and quantities for one unit." }, { term: "Wastage", meaning: "Extra material allowed for offcuts and spills." }],
  },
  {
    module: "indents",
    plain: "An indent is a request for items from your own stores, like a site asking for 30 kg of rice. It goes up a chain of approvers, then stores issue it, all at once or in parts.",
    who: "Sites, kitchens or departments that ask; managers who approve; stores who issue.",
    before: [
      { module: "access", why: "Approvers are decided by their roles." },
      { module: "inventory", why: "Items are issued from stock." },
    ],
    after: [{ module: "inventory", why: "Issuing takes the items out of stock." }],
    record: "an indent",
    statuses: [
      { key: "pending", label: "Waiting for approval", meaning: "Raised; each approver in the chain has to approve in turn.", main: true, next: [{ to: "approved", how: "The last approver approves (they can lower quantities)." }, { to: "sent_back", how: "An approver sends it back for changes." }, { to: "rejected", how: "An approver rejects it." }, { to: "cancelled", how: "The person who raised it cancels it." }] },
      { key: "sent_back", label: "Sent back", meaning: "An approver asked for changes.", next: [{ to: "pending", how: "Change it and submit again; approval starts over." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "approved", label: "Approved", meaning: "Cleared; stores can issue it.", main: true, next: [{ to: "partially_fulfilled", how: "Stores issue part of it." }, { to: "fulfilled", how: "Stores issue everything." }, { to: "closed", how: "Close it: it isn't needed any more." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "partially_fulfilled", label: "Partly issued", meaning: "Some items given; the rest is still to come.", next: [{ to: "fulfilled", how: "Stores issue the rest." }, { to: "closed", how: "Close it: the rest isn't needed." }] },
      { key: "fulfilled", label: "Issued", meaning: "Everything asked for has been given.", main: true, next: [] },
      { key: "rejected", label: "Rejected", meaning: "Not approved.", next: [] },
      { key: "closed", label: "Closed", meaning: "Ended before everything was issued.", next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Withdrawn before anything was issued.", next: [] },
    ],
    actions: [
      { name: "Raise an indent", meaning: "What is needed, how much, by when, and how urgent." },
      { name: "Waiting for me", meaning: "The indents you have to approve now." },
      { name: "Approve, send back or reject", meaning: "Each approver in the chain decides in turn." },
      { name: "Issue", meaning: "Stores give the items, in parts if needed." },
    ],
    rules: ["Approvers act in order; an admin can approve at any level.", "Stores can't issue more than was approved, or more than is in stock.", "Once something is issued it can't be cancelled, only closed."],
    terms: [{ term: "Indent", meaning: "An internal request for items from your own stores." }],
  },
  {
    module: "projects",
    plain: "A project is a job for a client, like fitting out a flat. You set a budget by cost head (carpentry, electrical…), and the module shows what is committed in POs, what is actually spent, and whether the job will make money.",
    who: "Project managers and the owner.",
    before: [{ module: "customers", why: "A project is usually for a customer." }],
    after: [
      { module: "purchasing", why: "POs charged to the project are its committed cost." },
      { module: "expenses", why: "Approved expenses charged to it are its actual cost." },
    ],
    record: "a project",
    statuses: [
      { key: "planning", label: "Planning", meaning: "Being scoped and budgeted.", main: true, next: [{ to: "active", how: "Set it active when work starts." }, { to: "on_hold", how: "Pause it." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "active", label: "Active", meaning: "Work is going on.", main: true, next: [{ to: "on_hold", how: "Pause it." }, { to: "completed", how: "Set it completed when the job is done." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "on_hold", label: "On hold", meaning: "Paused, for example waiting for the client.", next: [{ to: "active", how: "Resume it." }, { to: "cancelled", how: "Cancel it." }] },
      { key: "completed", label: "Completed", meaning: "The job is finished.", main: true, next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Called off.", next: [] },
    ],
    actions: [
      { name: "Budget by cost head", meaning: "How much you plan to spend on carpentry, electrical and so on." },
      { name: "Cost against budget", meaning: "Committed (POs), actual (expenses and bills), forecast, and the margin on the contract value." },
      { name: "Tasks", meaning: "The work to do, with progress weighted by size." },
      { name: "Portfolio", meaning: "All projects side by side." },
    ],
    rules: ["Each cost head appears only once in a budget.", "A PO and its bill aren't counted twice in the forecast."],
    terms: [
      { term: "Cost head", meaning: "A category of cost within a job, like carpentry or electrical." },
      { term: "Committed", meaning: "Money promised in approved POs, even if not paid yet." },
      { term: "Forecast", meaning: "What the job is expected to cost in the end." },
    ],
  },
  {
    module: "customers",
    plain: "Your list of clients, with their GST number, addresses, how long they get to pay, and the sites you work at for them.",
    who: "Sales and accounts.",
    before: [],
    after: [
      { module: "leads", why: "A lead can be linked to a customer." },
      { module: "sales-orders", why: "Orders are for customers." },
      { module: "invoicing", why: "Invoices are addressed to customers." },
      { module: "projects", why: "Projects are for customers." },
    ],
    record: "a customer",
    statuses: [
      { key: "active", label: "Active", meaning: "Can be used on new documents.", main: true, next: [{ to: "inactive", how: "Mark them inactive." }] },
      { key: "inactive", label: "Inactive", meaning: "Hidden from new documents; their history stays.", next: [{ to: "active", how: "Mark them active again." }] },
    ],
    actions: [
      { name: "Add a customer", meaning: "Name, contact, GST number, billing and shipping address, state, payment terms and credit limit." },
      { name: "Add sites", meaning: "Places you deliver to or work at for them." },
    ],
    rules: ["Each customer gets a code (CUST-00001).", "The state decides whether GST is CGST + SGST or IGST."],
    terms: [{ term: "GSTIN", meaning: "The customer's GST registration number, printed on invoices." }, { term: "Payment terms", meaning: "How many days they have to pay a bill." }],
  },
  {
    module: "vendors",
    plain: "The people and companies you buy from, with their bank and UPI details so they can be paid, the categories they supply, and a rating.",
    who: "Purchase team and accounts.",
    before: [],
    after: [
      { module: "purchasing", why: "POs are sent to vendors." },
      { module: "expenses", why: "Bills come from vendors." },
    ],
    record: "a vendor",
    statuses: [
      { key: "active", label: "Active", meaning: "Can be used on new POs.", main: true, next: [{ to: "inactive", how: "Mark them inactive." }] },
      { key: "inactive", label: "Inactive", meaning: "Not used for new orders; history stays.", next: [{ to: "active", how: "Mark them active again." }] },
    ],
    actions: [
      { name: "Add a vendor", meaning: "Name, contact, GST and PAN, bank account and UPI, payment terms." },
      { name: "Rate them", meaning: "1 to 5, to remember who delivers well." },
    ],
    rules: ["Each vendor gets a code (VEN-0001)."],
  },
  {
    module: "catalog",
    plain: "The list of everything you sell or buy: products, materials and services, with their prices, GST rate, unit (nos, kg, sheet) and variants such as colour or size.",
    who: "Whoever sets up prices and products.",
    before: [],
    after: [
      { module: "quotations", why: "Items and rates fill quotations." },
      { module: "sales-orders", why: "Items fill orders." },
      { module: "purchasing", why: "Materials fill POs." },
      { module: "inventory", why: "Items are what is stocked." },
      { module: "manufacturing", why: "Products have recipes made of materials." },
    ],
    actions: [
      { name: "Add items", meaning: "SKU (your code), name, kind (product, material, service), unit, sale and purchase price, tax code." },
      { name: "Categories and tax codes", meaning: "Group items, and set the GST rate once for many items." },
      { name: "Price lists", meaning: "Special prices for a customer or vendor, or lower prices from a quantity (e.g. ₹14,000 each from 5)." },
    ],
    rules: ["Each SKU is used once.", "Units can't be removed while items use them."],
    terms: [{ term: "SKU", meaning: "Stock-keeping unit: your own short code for an item." }, { term: "HSN / SAC code", meaning: "The government's code for a product or service, which sets its GST rate." }],
  },
  {
    module: "cashflow",
    plain: "A week-by-week and month-by-month plan of money coming in and going out, next to what actually happened, so you can see a cash shortage coming.",
    who: "The owner and accounts.",
    before: [{ module: "payments", why: "Actual receipts and payouts can be brought in." }],
    after: [],
    actions: [
      { name: "Plan", meaning: "Expected money in and out by week or month." },
      { name: "Actuals", meaning: "What really came in and went out, to compare with the plan." },
    ],
    rules: [],
  },
  {
    module: "core",
    plain: "The shared machinery every other module uses: GST arithmetic, document numbering, a log of who changed what, and the database setup. You don't use it directly.",
    who: "Set up once by whoever runs the system.",
    before: [],
    after: [{ module: "sales-orders", why: "And every other module: they all use it." }],
    actions: [
      { name: "Number formats", meaning: "How documents are numbered, e.g. SO-00001 or SO/2026-27/0001." },
      { name: "Audit log", meaning: "Who did what, and when, in every module." },
    ],
    rules: ["Document numbers never repeat or skip.", "Every change is logged."],
    terms: [{ term: "Audit log", meaning: "A permanent record of every change and who made it." }],
  },
  {
    module: "access",
    plain: "Who may do what. You make roles (owner, accountant, site lead…), choose what each role may see and do, and give people roles.",
    who: "The owner or administrator.",
    before: [],
    after: [{ module: "indents", why: "Approval chains use roles. Every module checks permissions." }],
    actions: [
      { name: "Roles", meaning: "A named set of permissions, like “Site lead: see orders, raise indents”." },
      { name: "Give roles", meaning: "Assign one or more roles to a person." },
      { name: "Who can?", meaning: "Pick a permission, such as paying vendors, and see every role and person that has it." },
      { name: "Duty rules", meaning: "Two things one person must not do alone, like adding vendors and paying them. Suggested rules are ready to add." },
      { name: "Rule breakers", meaning: "People whose roles already break a rule (roles given before the rule was added)." },
    ],
    rules: [
      "The administrator role always keeps every permission.",
      "Built-in roles can be changed but not removed.",
      "A role that people have can't be deleted.",
      "Giving someone roles that together break a duty rule is refused, and so is changing a role so that someone who has it would break one.",
      "Administrators hold everything by design and are left out of duty rules; the audit log records what they do.",
    ],
    terms: [
      { term: "Permission", meaning: "Permission to do one thing, like “approve purchase orders”." },
      { term: "Separation of duties", meaning: "Splitting risky work between two people, so no one can, say, invent a vendor and pay them." },
    ],
  },
  {
    module: "auth",
    plain: "Signing in. Each person gets an account with their email and a password; signing in starts a session that lasts the working day. It locks an account after repeated wrong passwords and lets people reset a forgotten one.",
    who: "Everyone signs in; the owner or administrator adds people and helps them when they are locked out.",
    before: [],
    after: [
      { module: "access", why: "Once someone is signed in, their roles decide what they may do." },
      { module: "audit", why: "Every sign-in, failed attempt and account change is written to the audit log." },
    ],
    record: "an account",
    statuses: [
      {
        key: "active",
        label: "Active",
        meaning: "The person can sign in.",
        main: true,
        next: [
          { to: "locked", how: "5 wrong passwords in a row lock it for 15 minutes." },
          { to: "inactive", how: "An administrator switches the account off, for example when someone leaves." },
        ],
      },
      {
        key: "locked",
        label: "Locked",
        meaning: "Too many wrong passwords. Even the right password is refused until the lock ends.",
        next: [
          { to: "active", how: "Wait 15 minutes, or an administrator unlocks it." },
          { to: "inactive", how: "An administrator switches it off." },
        ],
      },
      {
        key: "inactive",
        label: "Switched off",
        meaning: "The person can't sign in, and every session they had was ended. Their history stays.",
        next: [{ to: "active", how: "An administrator switches it back on." }],
      },
    ],
    actions: [
      { name: "Sign in", meaning: "Email and password. You get a session that lasts 12 hours." },
      { name: "Sign out", meaning: "Ends this session. “Sign out everywhere” ends all of them, for a lost phone." },
      { name: "Change password", meaning: "Needs your current password. Your other sessions are signed out." },
      { name: "Forgot password", meaning: "Sends a link to your email that lets you choose a new password once, within an hour." },
      { name: "Add a person", meaning: "An administrator gives them a first password, which they change after signing in." },
      { name: "Reset link", meaning: "An administrator makes a one-time link to hand to someone who can't get the email." },
      { name: "Two-step sign-in", meaning: "Add the account to an authenticator app on your phone. After the password, it asks for the 6-digit code the app shows." },
      { name: "Recovery codes", meaning: "Eight one-time codes you get when turning two-step on, for when the phone is lost." },
      { name: "API keys", meaning: "A long secret that lets another program (a Tally sync, a script) act as you. You see it once." },
    ],
    rules: [
      "Passwords need at least 8 characters, with a letter and a digit.",
      "A wrong email and a wrong password get the same message, so nobody can find out who has an account.",
      "Passwords are stored only as a scrambled hash; nobody, not even an administrator, can read them.",
      "A reset link works once and for one hour; asking for a new one cancels the old one.",
      "You can't switch off your own account.",
      "A code from the app works once, and only for about a minute. Wrong codes count towards the lock like wrong passwords.",
      "An API key can do what its owner can, but can't change passwords, two-step sign-in or keys. Switching the owner off stops their keys too.",
      "Only scrambled copies of keys, recovery codes and reset links are kept.",
    ],
    terms: [
      { term: "Session", meaning: "Being signed in on one device. It ends when you sign out, after 12 hours, or when an administrator ends it." },
      { term: "Token", meaning: "The proof of your session that the app keeps in a cookie. It is signed, so it can't be forged." },
      { term: "Authenticator app", meaning: "A phone app (Google Authenticator, Microsoft Authenticator, 1Password…) that shows a new 6-digit code every 30 seconds." },
    ],
  },
  {
    module: "dashboard",
    plain: "The first screen after signing in: a few important numbers from across the business, such as money still to collect, orders in progress and stock running low, so you see what needs attention without opening each module.",
    who: "The owner and managers, and anyone who wants a quick look.",
    before: [
      { module: "invoicing", why: "Money to collect and how much of it is overdue." },
      { module: "sales-orders", why: "Orders in progress and the work they are worth." },
      { module: "inventory", why: "Items running low and the value of stock." },
      { module: "leads", why: "Open leads and how many are won." },
      { module: "expenses", why: "Expenses waiting for approval." },
    ],
    after: [],
    actions: [
      { name: "See the dashboard", meaning: "Every tile you are allowed to see, worked out now." },
      { name: "Choose your tiles", meaning: "Pick which tiles you see and in what order. Only your own dashboard changes." },
      { name: "Set the default", meaning: "An administrator chooses the tiles everyone starts with." },
      { name: "Go back to the default", meaning: "Throw away your own choice." },
    ],
    rules: [
      "You see only the figures of the modules you are allowed to see.",
      "If one figure can't be worked out, it says so and the others still show.",
      "The dashboard only reads: nothing you do here changes a record.",
    ],
    terms: [{ term: "Tile", meaning: "One box on the dashboard with one number, a short note under it and a colour: green good, amber needs a look, red needs action." }],
  },
  {
    module: "audit",
    plain: "A diary the app keeps by itself: every time anyone creates, changes, approves, cancels or deletes something, it notes who, what and when. This module lets you read that diary in plain sentences, see the full story of one record, and download it.",
    who: "The owner, accountants and auditors.",
    before: [
      { module: "core", why: "Every module writes to the audit log as part of each change." },
      { module: "auth", why: "Sign-ins and failed attempts are written there too." },
    ],
    after: [],
    actions: [
      { name: "Search", meaning: "By module, person, action, document number or dates." },
      { name: "History of a record", meaning: "Everything that ever happened to one order, invoice or customer, in order." },
      { name: "Activity", meaning: "How much was done each day, and by whom." },
      { name: "Download", meaning: "A spreadsheet (CSV) of what you searched for, for an auditor." },
    ],
    rules: [
      "The audit log can't be edited or deleted, by anyone.",
      "An entry is written in the same step as the change, so there is never a change without its entry.",
      "Passwords are never written to it.",
    ],
    terms: [{ term: "Audit trail", meaning: "The record of who changed what and when, kept so mistakes and fraud can be traced." }],
  },
  {
    module: "logs",
    plain: "The app's own notebook for problems. When something fails, it writes down the time, the person and what went wrong, and gives the person a short reference to quote. Anyone can also report a problem in their own words. Whoever looks after the app works through the list and marks each one fixed.",
    who: "Everyone can report a problem; the administrator or a developer reads the logs and fixes the problems.",
    before: [],
    after: [],
    record: "a problem",
    statuses: [
      { key: "open", label: "Open", meaning: "It happened and nobody has fixed it yet. If it happens again to the same person the same day, its count goes up.", main: true, next: [{ to: "resolved", how: "Whoever fixed it marks it resolved, with a note on what was done." }] },
      { key: "resolved", label: "Resolved", meaning: "Fixed. If it happens again, it comes back as a new open problem.", main: true, next: [{ to: "open", how: "Open it again if the fix didn't work." }] },
    ],
    actions: [
      { name: "Report a problem", meaning: "Say what went wrong, with any document number. The page you were on, your recent steps and your device type go with it, never what you typed. You get a reference." },
      { name: "Find a problem", meaning: "Type the reference someone quoted, or words from the message, the page or the person." },
      { name: "Resolve", meaning: "Mark a problem fixed, with a note. It goes in the audit log." },
      { name: "Read the logs", meaning: "Newest first; filter by how serious, where it came from, words, or dates." },
      { name: "Summary", meaning: "How many notes of each kind in the last day, and the errors that happen most." },
      { name: "Follow one request", meaning: "Every note made while handling one click, by its request id." },
      { name: "Clear old logs", meaning: "Remove notes older than some days, keeping the serious ones if you like." },
    ],
    rules: [
      "Passwords, tokens, pay and bank details, Aadhaar and PAN are hidden before anything is written.",
      "If the log can't be written within 3 seconds, the work carries on anyway.",
      "The same problem again for the same person within a day is counted, not repeated.",
      "Each person can send up to 20 reports an hour.",
      "Each company sees only its own logs.",
    ],
    terms: [
      { term: "Level", meaning: "How serious a note is: debug (detail for developers), info (normal), warn (worth a look, like a refused request) and error (something broke)." },
      { term: "Reference", meaning: "8 letters and digits (never 0, O, 1 or I, so they can be read out over the phone) given to each click or call. A failure shows it, and it finds every note and problem it caused." },
    ],
  },
  {
    module: "settings",
    plain: "Your company's details and preferences in one place: name, GSTIN, state, currency, when the financial year starts, time zone and date format. Each person also has a few settings of their own, such as how many rows a page shows.",
    who: "The owner or administrator for company settings; everyone for their own.",
    before: [],
    after: [
      { module: "invoicing", why: "The company's name, GSTIN and state go on invoices and decide CGST/SGST or IGST." },
      { module: "audit", why: "Every change to a company setting is written to the audit log, with the old and new value." },
    ],
    actions: [
      { name: "Change company settings", meaning: "Only people allowed to manage settings can." },
      { name: "Change my settings", meaning: "Colours, rows per page and emails: only yours change." },
      { name: "Back to default", meaning: "Undo a company setting to what the app started with." },
    ],
    rules: [
      "Each value is checked: a GSTIN must have 15 characters in the right pattern, a time zone must be real, a choice must be one on the list.",
      "A setting you haven't changed follows the app's default.",
    ],
    terms: [{ term: "GSTIN", meaning: "Your 15-character GST registration number. The first two digits are your state's code." }],
  },
  {
    module: "notifications",
    plain: "The bell icon. When something needs someone's attention (an approval waiting, stock running low, a payment due) the app leaves them a message. Each person sees their own list, unread first, and can choose which messages also come by email or WhatsApp.",
    who: "Everyone reads their own; other modules send them.",
    before: [{ module: "approvals", why: "An approval waiting for you arrives here." }],
    after: [],
    actions: [
      { name: "Send", meaning: "A title, a short message and a link to the record, to one or more people." },
      { name: "Mark read", meaning: "One message, or all of them at once." },
      { name: "My choices", meaning: "For each kind of message: show it in the app, and send it by email or other channels too." },
    ],
    rules: ["Some kinds (like system warnings) can't be switched off.", "If email fails, the message still shows in the app, with the failure noted.", "Links only go to pages inside the app."],
  },
  {
    module: "attachments",
    plain: "A paper clip for any record: the vendor's bill on an expense, a photo of damaged goods on a receipt, a signed PDF on an order. Files are checked to really be the type they say they are.",
    who: "Anyone who adds or reads records.",
    before: [],
    after: [{ module: "audit", why: "Adding and removing files is written to the audit log." }],
    actions: [
      { name: "Attach", meaning: "Pick a JPG, PNG, WebP, PDF, Excel, Word, CSV or text file up to 3 MB." },
      { name: "Download", meaning: "Pictures and PDFs open in the browser; other files download." },
      { name: "Remove", meaning: "Takes the file off the record." },
    ],
    rules: ["A file must really be what its name says: a renamed program is refused.", "The same file can't be attached twice to one record.", "Up to 20 files per record."],
  },
  {
    module: "import-export",
    plain: "Moving lists in and out through spreadsheets. Download a template, fill in your customers, vendors, items or staff, and upload it. The app checks every row first and tells you exactly which line and column is wrong before anything is saved.",
    who: "Whoever sets the app up, and anyone who wants a list in Excel.",
    before: [],
    after: [
      { module: "customers", why: "Imported customers appear there." },
      { module: "employees", why: "Imported staff appear there." },
    ],
    actions: [
      { name: "Download template", meaning: "A CSV with the right headings (* means required), a hint row and an example row." },
      { name: "Check (dry run)", meaning: "Reads the file and lists every problem, saving nothing." },
      { name: "Import", meaning: "Saves all the rows, or none if any row is wrong." },
      { name: "Export", meaning: "Downloads the list as a CSV that opens in Excel." },
    ],
    rules: ["All or nothing: a file with one bad row saves nothing, so you never get half an import.", "Cells starting with = + - or @ are made safe so Excel doesn't run them as formulas.", "Every import is kept in a history with who did it and how many rows."],
    terms: [{ term: "CSV", meaning: "A plain spreadsheet file, one row per line, with commas between cells. Excel and Google Sheets open and save it." }],
  },
  {
    module: "employees",
    plain: "The staff list: who works here, in which department and role, who their manager is, and when they joined or left. It draws the org chart and gives the other people modules (approvals, payroll) one place to look people up.",
    who: "HR and managers; everyone can see the directory.",
    before: [],
    after: [
      { module: "approvals", why: "A 'manager' step goes to the person's manager here." },
      { module: "payroll", why: "Salaries are run for the people on this list." },
    ],
    record: "an employee",
    statuses: [
      { key: "active", label: "Active", meaning: "Working here now.", main: true, next: [{ to: "on_notice", how: "They resign or are given notice." }, { to: "exited", how: "Mark them exited with a last day." }] },
      { key: "on_notice", label: "On notice", meaning: "Leaving soon, still working their notice period.", main: true, next: [{ to: "active", how: "They stay after all." }, { to: "exited", how: "Their last day comes." }] },
      { key: "exited", label: "Exited", meaning: "No longer works here. Their reportees move to their manager.", main: true, next: [{ to: "active", how: "They rejoin." }] },
    ],
    actions: [
      { name: "Add a person", meaning: "Name, contact, department, designation and joining date. They get a code like EMP-0001." },
      { name: "Departments and designations", meaning: "Designations form a tree (Site Manager reports to Ops Head), which sets each person's default manager." },
      { name: "Org chart", meaning: "Who reports to whom, from the top." },
    ],
    rules: ["Nobody can report to themselves or to someone below them.", "PAN, UAN and bank details show as •••• plus the last 4 unless you may see private details.", "A department or designation name can't be used twice."],
    terms: [{ term: "UAN", meaning: "Universal Account Number: an employee's 12-digit PF account number, which stays with them across jobs." }],
  },
  {
    module: "approvals",
    plain: "Rules for who must say yes before something goes ahead. For example: purchase orders need the requester's manager; above ₹50,000 they also need Accounts. Each request walks through its steps in order, and each approver sees what waits for them in an inbox.",
    who: "Anyone who asks for something, and the managers and teams who approve.",
    before: [
      { module: "employees", why: "Knows each person's manager for 'manager' steps." },
      { module: "purchasing", why: "A purchase order, expense or leave can be sent for approval." },
    ],
    after: [{ module: "notifications", why: "The next approver is told a request is waiting." }],
    record: "a request",
    statuses: [
      { key: "pending", label: "Waiting", meaning: "Waiting for the current step's approver.", main: true, next: [{ to: "approved", how: "The last step's approver approves it." }, { to: "rejected", how: "Any approver rejects it, with a reason." }, { to: "withdrawn", how: "The person who asked takes it back." }] },
      { key: "approved", label: "Approved", meaning: "Everyone needed has said yes. The record can go ahead.", main: true, next: [] },
      { key: "rejected", label: "Rejected", meaning: "Someone said no and said why. It can be changed and asked again.", next: [] },
      { key: "withdrawn", label: "Withdrawn", meaning: "The person who asked took it back.", next: [] },
    ],
    actions: [
      { name: "Set a rule", meaning: "For a kind of record and an amount from which it applies: the steps, in order (a manager, a role or a person)." },
      { name: "Ask for approval", meaning: "With no rule for that amount, it is approved straight away." },
      { name: "Approve / reject", meaning: "From your inbox. Rejecting needs a reason." },
    ],
    rules: ["Nobody can approve their own request.", "One person can't approve two steps of the same request.", "A record can have only one request waiting at a time.", "The highest rule the amount reaches is the one used."],
  },
  {
    module: "accounting",
    plain: "The company's books, kept the way an accountant expects: every rupee is recorded twice, once where it went and once where it came from, so the books always balance. From those entries come the ledger of any account, the trial balance, profit & loss and the balance sheet.",
    who: "The accountant and the owner. Other modules post into it automatically.",
    before: [
      { module: "invoicing", why: "Sales and GST can be posted from invoices." },
      { module: "payroll", why: "An approved salary run posts its journal here." },
    ],
    after: [{ module: "compliance", why: "GST and TDS payable here are what the returns pay off." }],
    record: "a journal",
    statuses: [
      { key: "draft", label: "Draft", meaning: "Written but not in the books yet. It can still be changed or deleted.", main: true, next: [{ to: "posted", how: "Post it. The date must be after the lock date." }] },
      { key: "posted", label: "Posted", meaning: "In the books. It can't be edited.", main: true, next: [{ to: "reversed", how: "Reverse it: a new journal with the opposite amounts undoes it." }] },
      { key: "reversed", label: "Reversed", meaning: "Undone by a reversing journal. Both stay on record.", next: [] },
    ],
    actions: [
      { name: "Set up the standard chart", meaning: "Adds the usual accounts for an Indian small business: cash, bank, customers, GST input and payable, sales, salaries…" },
      { name: "Write a journal", meaning: "Lines of debits and credits that must add up to the same total." },
      { name: "Reports", meaning: "Ledger of one account, trial balance, profit & loss for dates, balance sheet on a date." },
      { name: "Lock date", meaning: "Close the books up to a date (say, after filing), so nothing can be posted into it." },
    ],
    rules: ["Debits must equal credits, to the paisa.", "Posted journals are never edited or deleted, only reversed.", "An account that already has entries can't change its type."],
    terms: [
      { term: "Debit / credit", meaning: "The two sides of every entry. Money into the bank is a debit to Bank; a sale is a credit to Sales." },
      { term: "Trial balance", meaning: "Every account's balance in two columns. If the columns match, the books add up." },
      { term: "Balance sheet", meaning: "What the business owns (assets) against what it owes (liabilities) and the owner's share (equity) on one day." },
    ],
  },
  {
    module: "warehouse",
    plain: "Where exactly things are kept: which rack and shelf, which batch, and when it expires. When an order needs picking, it makes a list that sends the picker to the batches that expire soonest, so nothing goes off at the back of a shelf.",
    who: "Store-keepers and pickers.",
    before: [{ module: "purchasing", why: "Received goods are put away into bins." }],
    after: [{ module: "sales-orders", why: "Pick lists are made for orders to dispatch." }],
    record: "a pick list",
    statuses: [
      { key: "open", label: "Open", meaning: "Made and waiting to be picked. The stock on it is held for this order.", main: true, next: [{ to: "picked", how: "The picker confirms they took everything." }, { to: "cancelled", how: "Cancel it; the stock is free again." }] },
      { key: "picked", label: "Picked", meaning: "Taken off the shelves. The bins' stock went down.", main: true, next: [] },
      { key: "cancelled", label: "Cancelled", meaning: "Not needed any more. Nothing left the shelves.", next: [] },
    ],
    actions: [
      { name: "Bins", meaning: "Set up places in each warehouse, like A-01 in the dry zone." },
      { name: "Put away", meaning: "Put received goods in a bin, with batch number and expiry date." },
      { name: "Move", meaning: "Shift stock from one bin to another in the same warehouse." },
      { name: "Expiring soon", meaning: "Batches expiring in the next days, with expired ones marked." },
    ],
    rules: ["Pick lists use the earliest expiry first and never pick expired stock.", "Stock on an open pick list can't be moved.", "A bin with stock in it can't be switched off."],
    terms: [{ term: "FEFO", meaning: "First expiry, first out: use the batch that expires soonest first." }],
  },
  {
    module: "compliance",
    plain: "Two lists that keep a business out of trouble. The risk register lists what could go wrong, how likely and how bad, who owns it and the plan. The compliance calendar lists every return and payment due (GSTR-1 on the 11th, GSTR-3B on the 20th, TDS on the 7th…) and shows what is overdue, due soon, filed or filed late.",
    who: "The owner, the accountant and whoever files returns.",
    before: [{ module: "accounting", why: "The books hold the GST and TDS amounts the returns report." }],
    after: [],
    record: "a risk",
    statuses: [
      { key: "open", label: "Open", meaning: "Known, not yet being dealt with.", main: true, next: [{ to: "treating", how: "Write a plan and start on it." }, { to: "closed", how: "With a plan, close it if it no longer matters." }] },
      { key: "treating", label: "Treating", meaning: "Someone is working the plan.", main: true, next: [{ to: "closed", how: "The plan is done." }, { to: "open", how: "The plan stalled." }] },
      { key: "closed", label: "Closed", meaning: "Dealt with or no longer a risk.", main: true, next: [{ to: "open", how: "It comes back." }] },
    ],
    actions: [
      { name: "Add a risk", meaning: "Likelihood and impact from 1 to 5; the score is the two multiplied, from low to critical." },
      { name: "Add Indian due dates", meaning: "Adds GST, TDS, PF, ESI, advance tax and yearly returns to the calendar." },
      { name: "Mark filed", meaning: "With the date and acknowledgement number. A filing after its due date shows as late." },
    ],
    rules: ["A risk needs a written plan before it can be treated or closed.", "A due date past the month's end falls on the last day (31 → 28 February).", "Due dates change: check them against the latest government notices."],
    terms: [
      { term: "GSTR-1 / GSTR-3B", meaning: "Monthly GST returns: GSTR-1 lists your sales; GSTR-3B sums up and pays the tax." },
      { term: "TDS", meaning: "Tax deducted at source: tax you hold back from a payment (salary, rent, fees) and pay to the government." },
    ],
  },
  {
    module: "payroll",
    plain: "Everything to pay staff each month. Leave types and balances, leave requests, attendance, each person's salary breakup, and a monthly run that works out loss of pay, PF, ESI, professional tax and TDS, then makes payslips.",
    who: "HR and the accountant; employees ask for leave.",
    before: [
      { module: "employees", why: "Salaries are run for people on the staff list, from their joining date." },
      { module: "approvals", why: "Leave and runs can go through approvals." },
    ],
    after: [{ module: "accounting", why: "An approved run posts salaries, PF/ESI and TDS payable to the books." }],
    record: "a salary run",
    statuses: [
      { key: "draft", label: "Draft", meaning: "Worked out, not final. Fix attendance and recalculate as often as needed.", main: true, next: [{ to: "approved", how: "Approve it. Attendance and leave for the month are then closed." }] },
      { key: "approved", label: "Approved", meaning: "Final. The salary journal is posted.", main: true, next: [{ to: "paid", how: "Mark it paid once the bank transfer is done." }, { to: "draft", how: "Reopen it (only before anything is posted to the books)." }] },
      { key: "paid", label: "Paid", meaning: "Salaries are in people's accounts.", main: true, next: [] },
    ],
    actions: [
      { name: "Salary structure", meaning: "Basic, HRA, special allowance, whether PF and ESI apply, the state for professional tax, and monthly TDS." },
      { name: "Leave", meaning: "Ask, approve or reject. Paid leave can't go past what is left for the year." },
      { name: "Attendance", meaning: "Mark present, absent, half day, leave, holiday or week off." },
      { name: "Run a month", meaning: "Works out everyone's pay; people without a salary structure are listed as skipped." },
    ],
    rules: ["Absent days, half days and unpaid leave reduce pay (loss of pay).", "PF is 12% of basic, on basic up to ₹15,000.", "ESI applies when monthly gross is ₹21,000 or less: 0.75% from the employee, 3.25% from the company.", "Nobody can approve their own leave."],
    terms: [
      { term: "LOP", meaning: "Loss of pay: days not paid for." },
      { term: "PF / ESI", meaning: "Provident Fund (retirement savings) and Employees' State Insurance (health cover), both paid partly by employee and company." },
      { term: "Professional tax", meaning: "A small monthly state tax on salaries, different in each state." },
    ],
  },
];

export const guideFor = (module: string) => GUIDES.find((g) => g.module === module) ?? null;

/** Which statuses lead to `key`. */
export const comesFrom = (statuses: StatusInfo[], key: string) => statuses.filter((s) => s.next.some((m) => m.to === key));
