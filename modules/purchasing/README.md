# @erp/purchasing

Purchase orders and goods receipts (t3test's vendor POs, purplerings' commitments).

- Goods or service POs with vendor, category, project and cost head. A category with `requiresReference` needs a job or site reference.
- Flow: draft → pending approval → approved → sent → partially received → received → closed, or cancelled. Options: `requireApproval` (default on), `autoApproveUpTo` (amount), `noSelfApproval`. Approvers can send a PO back to draft.
- Goods receipts (`GRN-{seq:5}`) record received and damaged quantities. Only accepted goods go to stock through the `StockPort`. Receiving more than was ordered is refused unless `allowExcess` is set.
- A PO with receipts can't be cancelled; `close` it short instead, and its commitment drops to what was received. A PO with payments can't be cancelled.
- `vendorBalances()` shows ordered, paid and outstanding per vendor. `duplicate` copies a PO for a repeat order.
- Ports provided: `payable()` (payouts), `poLookup()` (expenses) and `projectCosts()` (commitments for projects).

Tables: `pu_orders`, `pu_lines`, `pu_receipts`, `pu_receipt_lines`. Permissions: `purchasing.view`, `purchasing.manage`, `purchasing.approve`, `purchasing.receive`, `purchasing.cancel`.
