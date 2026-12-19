# @erp/leads

Leads and follow-ups (from purplerings).

- Statuses run new → contacted → qualified → proposal → won or lost. Lost needs a reason and can only reopen to contacted; won is final.
- Follow-ups (call, visit, email…) attach to a lead or to any record by `refType` and `refId`. Completing one moves a new lead to contacted.
- `funnel()` gives counts by status and source, the win rate and the open pipeline value.

Tables: `ld_leads`, `ld_follow_ups`. Permissions: `leads.view`, `leads.manage`.
