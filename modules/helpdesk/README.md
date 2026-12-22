# @erp/helpdesk

Customer support: tickets from email, phone, web, WhatsApp or chat, with response-time targets by priority, public replies and internal notes, canned replies, assignment, a pause while waiting on the customer, auto-close of solved tickets, and customer ratings.

```ts
const helpdesk = createHelpdesk({
  db: pool,
  customers: customers.directory(), // optional
  autoCloseDays: 3,
  notifyCustomer: (ticket, message) => mail.send(ticket.requesterEmail, `Re: ${ticket.subject}`, message.body),
});

const t = await helpdesk.create(ctx, { subject: "Invoice shows the wrong GSTIN", body: "…", requesterName: "Ravi", requesterEmail: "ravi@traders.in", priority: "high" });
await helpdesk.reply(ctx, t.id, { body: "Fixed: a corrected invoice is attached.", status: "resolved" });
await helpdesk.run(ctx); // hourly or daily: closes tickets solved more than autoCloseDays ago
```

- **Tickets** (`HD-00001`): subject, the customer's name and email (or a customer from the customers module), channel, priority, category, tags and assignee. Each gets two deadlines from its priority: the first answer and the solution (`DEFAULT_SLA`: urgent 1 and 4 hours, high 4 and 24, normal 8 and 48, low 24 and 96). Change them with `setSla`.
- **Replies** (`reply`): a public reply is sent to the customer through `notifyCustomer`; the first one sets the first-response time, gives the ticket to whoever answered if nobody had it, and moves a new ticket to open. An internal note (`internal: true`) is never shown to the customer. `customerView` returns the ticket as the customer sees it, without internal notes. `customerReply` adds the customer's answer and reopens a pending or solved ticket.
- **Waiting on the customer** (`pending`) pauses the clock; when the ticket is reopened, the solution deadline moves on by the time it waited.
- **Canned replies** (`macros`, `saveMacro`, `useMacro`): text with `{requester}`, `{number}` and `{agent}` filled in, which can also change the status.
- **Closing**: solved tickets close on their own after `autoCloseDays` (`run`). Closing a new ticket directly needs a reason (spam, duplicate). Customers can rate a solved or closed ticket 1–5 (`rate`).
- **Lists and summary**: `list` filters by status (`active` means not closed), priority, assignee (`me`, `none` or a name), search, and `breached` (past a deadline). `summary` gives counts by status and priority, deadlines missed, average first-response time and the average rating.

Statuses: `new → open | pending | resolved | closed`, `open → pending | resolved`, `pending → open | resolved`, `resolved → open | closed` (`TICKET_FLOW`).

Routes (`helpdeskRoutes`): `GET`/`POST helpdesk/tickets`, `GET helpdesk/tickets/:id`, `GET helpdesk/tickets/:id/customer-view`, `POST helpdesk/tickets/:id/reply | customer-reply | status | assign | priority | macro | rate`, `GET`/`PUT helpdesk/macros`, `DELETE helpdesk/macros/:key`, `GET`/`PUT helpdesk/sla`, `POST helpdesk/run`, `GET helpdesk/summary`.

Permissions: `helpdesk.view`, `helpdesk.work` (reply, assign, change status), `helpdesk.admin` (canned replies, response times, run). Tables: `hd_tickets`, `hd_messages`, `hd_macros`, `hd_sla`. Every change goes to the audit log.
