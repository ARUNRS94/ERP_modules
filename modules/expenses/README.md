# @erp/expenses

Expenses and vendor bills (project_cost_tracker's expense register, purplerings' bills against POs).

- Either a vendor or just a payee name (petty cash, labour). Lines are quantity × rate plus tax. Optional category, project, cost head, bill number and date, attachment, and who paid it.
- Linking a PO fills in its vendor, project and cost head, so the projects module counts the PO once (the larger of its value and what was billed).
- The same bill number from the same vendor can't be recorded twice.
- Approval: submitted → approved or rejected (a rejected expense can be corrected and resubmitted). Options: `requireApproval`, `autoApproveUpTo`, `noSelfApproval` (on by default).
- `summary()` totals by category and month, with pending expenses shown separately.
- Ports provided: `payable()` (payouts on approved expenses) and `projectCosts()` (actual cost before tax).

Tables: `ex_expenses`, `ex_lines`. Permissions: `expenses.view`, `expenses.manage`, `expenses.approve`.
