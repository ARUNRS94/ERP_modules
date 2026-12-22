# @erp/crm

Sales pipeline: contacts, deals that move through stages with a chance of winning at each, calls, emails, meetings and tasks against them, an agenda of what is due, the weighted pipeline, a monthly forecast, and deals nobody has touched for a while.

```ts
const crm = createCrm({ db: pool, customers: customers.directory() /* optional, fills in the company */ });

const meera = await crm.saveContact(ctx, { name: "Meera Iyer", email: "meera@interiors.in", company: "Meera Interiors" });
const deal = await crm.createDeal(ctx, { title: "40 office chairs", contactId: meera.id, amount: 320000, expectedClose: "2027-01-31" });
await crm.logActivity(ctx, { kind: "task", subject: "Send the quote", dealId: deal.id, dueOn: "2026-12-24" });
await crm.move(ctx, deal.id, { stage: "proposal" });
await crm.move(ctx, deal.id, { stage: "lost", reason: "Went with a cheaper supplier" });
```

- **Stages** (`stages`, `saveStage`, `deleteStage`): each has a name, an order, a chance of winning in per cent, and a kind (`open`, `won` or `lost`). A workspace starts with `DEFAULT_STAGES`: new 10%, qualified 25%, proposal 50%, negotiation 75%, won 100%, lost 0%. Changing a stage's chance re-weighs its open deals. A stage that deals are in can't be removed, and there is always at least one open, one won and one lost stage.
- **Contacts** (`contacts`, `saveContact`, `contact`): name, email (unique per workspace, any case), phone, job title, company or a customer from the customers module, owner, tags and notes. `contact` returns their deals and activities as well.
- **Deals** (`D-0001`): title, contact, amount, stage, expected close date and owner. The weighted amount is the amount times the stage's chance. `move` changes the stage; moving to a won or lost stage closes the deal (lost needs a reason), and moving a closed deal back to an open stage reopens it. Every move is kept in the deal's history (`deal`).
- **Activities** (`logActivity`, `complete`): calls, emails, meetings, notes and tasks, on a contact, a deal or both. A task has a due date. Logging one marks the deal as touched.
- **Reports**: `agenda` (tasks late, due today, and coming up for a person), `pipeline` (open deals by stage with their weighted value, and the win rate), `forecast` (what should close each month, weighed, against what was won), `stale` (open deals with nothing logged for `days`, default 14).

Statuses: `open → won | lost`, `won → open`, `lost → open` (`DEAL_FLOW`).

Routes (`crmRoutes`): `GET`/`PUT crm/stages`, `DELETE crm/stages/:key`, `GET`/`POST crm/contacts`, `GET crm/contacts/:id`, `GET`/`POST crm/deals`, `GET`/`PATCH crm/deals/:id`, `POST crm/deals/:id/move`, `POST crm/activities`, `POST crm/activities/:id/done`, `GET crm/agenda | pipeline | forecast | stale`.

Permissions: `crm.view`, `crm.manage` (contacts, deals, activities), `crm.stages`. Tables: `cr_stages`, `cr_contacts`, `cr_deals`, `cr_deal_history`, `cr_activities`. Every change goes to the audit log.
