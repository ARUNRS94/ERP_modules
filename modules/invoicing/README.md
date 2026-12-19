# @erp/invoicing

GST invoices.

- `issue` invoices what is left on a source document (a sales order via `billable()`), or chosen quantities. Prices, percentage discounts and tax come from the source line, and a flat discount is shared pro rata.
- Tax is split into CGST and SGST, or IGST for another state. Optional rounding to whole rupees.
- Money already paid on the source and not used by earlier invoices is applied as advance, and the balance due is the rest.
- `issueDirect` makes an invoice with no source document. Numbers are automatic (`INV-{seq:5}`) or typed in (`manualNumbers`), and are unique regardless of case.
- Invoices never change: `cancel` (with a reason, and only with no payments) frees the quantities to be invoiced again.
- `aging()` buckets unpaid invoices by days overdue. `payable()` lets payments be recorded against invoices.

Tables: `iv_invoices`, `iv_lines`. Permissions: `invoicing.view`, `invoicing.manage`, `invoicing.cancel`.
