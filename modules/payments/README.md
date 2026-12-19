# @erp/payments

Money in (receipts, `RCPT-{seq:5}`) and money out (payouts, `PAY-{seq:5}`), against any document or on account.

- Register the documents money can be recorded against: `documents: { "sales-order": { direction: "in", source: orders.payable() }, … }`.
- Each payment is checked against the document: the right direction, not blocked (e.g. cancelled), and not more than is due. A payment that looks like a duplicate (same reference, or same party, amount and date) needs `allowDuplicate`.
- A payment before the document is invoiced is marked as an advance. The document's `afterPayment` hook runs in the same transaction (e.g. an advance confirms the order).
- Payments are voided with a reason, never deleted. `ledger()` lists money in and out with a running balance (for a date range or one party), `partySummary(party)` totals a party, and `balances(type, ids)` totals payments per document.
- `paidLookup()` is the port orders, invoices, POs and expenses use. `cashflowIncome()` feeds receipts into the cashflow planner.

Tables: `pm_payments`. Permissions: `payments.view`, `payments.receive`, `payments.pay`, `payments.void`.
