# @erp/billing

Subscriptions: plans billed every month or year (software, maintenance contracts, memberships), free trials, renewals that raise their own bills, plan changes charged for the days left, usage limits, and overdue bills that mark a subscription late and finally cancel it.

```ts
const billing = createBilling({ db: pool, customers: customers.directory() /* optional */, dueDays: 7, cancelAfterDays: 30 });

await billing.savePlan(ctx, { code: "pro", name: "Pro", price: 1000, interval: "month", trialDays: 14, taxRate: 18, limits: { invoices: 100 } });
const sub = await billing.subscribe(ctx, { customerName: "Kaveri Foods", email: "accounts@kaveri.in", plan: "pro", quantity: 2 });
await billing.run(ctx);                 // daily: renew what is due, chase late bills
await billing.change(ctx, sub.id, { plan: "team" });
if (!(await billing.allows(ctx, sub.id, "invoices"))) throw new Error("Upgrade to send more invoices");
```

- **Plans** (`savePlan`, by code): price per seat for one interval (`month` or `year`), trial days, GST rate, features in words and usage limits. Changing a plan's price doesn't change existing subscribers until they change plan; a plan with `active: false` can't be chosen by new customers.
- **Subscriptions** keep the plan as it was (name, price, interval, tax). With a trial they start `trialing` and the first bill comes when it ends; without one they start `active` with the first bill at once. The renewal day is kept (the 31st becomes the month's last day). One live subscription per email per plan.
- **Renewals.** `run(ctx, { date?, subscriptionId? })` rolls every period that has ended up to the date, with one bill each (a unique index makes running it twice harmless), ends trials, and ends subscriptions set to cancel. Then it marks subscriptions with a bill past its due date `past_due`, and cancels those still unpaid `cancelAfterDays` after the due date. Paying the overdue bills (`pay`) makes them active again.
- **Changing plan** (`change`): on the same interval, the difference for the days left is billed now (an upgrade) or kept as credit (a downgrade); credit comes off the next bills before tax. Switching between monthly and yearly credits the unused days and starts a new period that day. During a trial the plan just changes.
- **Cancel** at the period end (default; `keep` takes it back) or at once. A trial or a paused subscription ends at once. `pause` stops billing; `resume` starts a new period with its bill.
- **Usage.** `recordUsage(ctx, id, { metric, quantity })` adds to the current period and says whether it is over the plan's limit; `usage`, `allows(ctx, id, metric, more)`.
- **Bills** (`SB-00001`): lines, subtotal, credit used, tax, total, due date. `pay(ctx, id, { date, ref })`, `voidBill(ctx, id, { reason })` (credit used goes back). A bill that comes to nothing is paid at once.
- **Summary**: MRR (yearly plans count a twelfth), ARR, subscriptions by status, cancellations this month, open and overdue bills.

Statuses: `trialing → active | cancelled`, `active → past_due | paused | cancelled`, `past_due → active | cancelled`, `paused → active | cancelled` (`SUBSCRIPTION_FLOW`). Bills: `open → paid | void`.

Routes (`billingRoutes`): `GET`/`PUT billing/plans`, `GET`/`POST billing/subscriptions`, `GET billing/subscriptions/:id`, `POST billing/subscriptions/:id/change | cancel | keep | pause | resume | usage`, `GET billing/subscriptions/:id/usage`, `GET billing/bills`, `GET billing/bills/:id`, `POST billing/bills/:id/pay | void`, `POST billing/run`, `GET billing/summary`.

Permissions: `billing.view`, `billing.manage`, `billing.collect` (pay, void), `billing.run`. Tables: `bl_plans`, `bl_subscriptions`, `bl_invoices`, `bl_usage`. Every change goes to the audit log.
