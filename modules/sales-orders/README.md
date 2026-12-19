# @erp/sales-orders

Sales orders (magu's order flow and t3test's quotation → order conversion).

- The status flow is configurable. The default is order received → advance pending → confirmed → in production → production done → ready for dispatch → delivered → closed, and an order can be cancelled (with a reason, and only with no payments).
- Orders can be made directly, from a quotation (`createFromQuotation`), or as service orders on a parent order (`SO-00012S`, `S2`…).
- Each line tracks completed, delivered and invoiced quantities. Editing is allowed only in the early statuses and never below what is done or invoiced.
- Options: `confirmOnPayment` (an advance confirms the order), `invoiceOnlyCompleted` (bill only finished units), `onStatusChange` hook.
- Ports provided: `payable()` (payments), `billable()` (invoicing) and `productionTarget()` (manufacturing).

Tables: `so_orders`, `so_lines`. Permissions: `sales-orders.view`, `sales-orders.manage`, `sales-orders.status`.
