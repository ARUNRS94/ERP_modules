# @erp/projects

Projects, budgets and cost tracking (project_cost_tracker's budgets and pricing, purplerings' committed/actual/forecast view).

- Projects (`PRJ-{seq:4}`) have a customer, dates, a status, a budget and a contract value. Without a contract value the price is suggested as budget × 1.35 (`defaultMarkup`).
- The budget is split by cost head (Civil, Electrical…). Tasks have weights, so progress is weighted, and overdue tasks are counted.
- `costSummary(project)` gathers costs from `costSources` (purchasing gives PO commitments, expenses give actuals) and reports, overall and per cost head: committed, actual, **forecast** (spend without a PO, plus for each PO the larger of its value and what was billed against it), variance against budget, utilization, and margin against the price.
- `portfolio()` shows every project's cost position and progress, for a dashboard. `summariseCosts` is exported to use on costs gathered elsewhere.

Tables: `pj_projects`, `pj_budget_lines`, `pj_tasks`. Permissions: `projects.view`, `projects.manage`, `projects.tasks`.
