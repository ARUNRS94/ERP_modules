# @erp/quotations

Quotations with revisions (from t3test).

- Lines use the shared priced line, plus a cost price, a section heading and an image. Totals, cost and margin are stored. People without `quotations.cost` don't see cost or margin.
- Flow: draft → sent → confirmed or order_confirmed → ordered; a draft or sent quotation can be marked lost (with a reason) or cancelled. `revise` copies the latest quotation into `QT-00012-R1`, `-R2`… and `diff` shows what changed.
- An enquiry can have only one active quotation. Customer PO details and the PO file (PDF or image, up to 3 MB) can be attached.
- `orderSource()` lets sales orders be created from a confirmed quotation.

Tables: `qt_quotations`, `qt_lines`. Permissions: `quotations.view`, `quotations.manage`, `quotations.cost`.
