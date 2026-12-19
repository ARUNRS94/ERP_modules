# @erp/leads

Leads and follow-ups (from purplerings).

- Statuses run new → contacted → qualified → proposal → won or lost. Lost needs a reason and can only reopen to contacted; won is final.
- Follow-ups (call, visit, email…) attach to a lead or to any record by `refType` and `refId`. Completing one moves a new lead to contacted.
- A lead can point at its customer record (`customerId`), which its enquiries and quotations use when an order is made.
- `enquiryLink()` is given to enquiries, which move the lead for you: the first enquiry qualifies it, a conversion wins it, losing every enquiry loses it, and re-opening one brings it back to qualified.
- `funnel()` gives counts by status and source, the win rate and the open pipeline value.

Tables: `ld_leads`, `ld_follow_ups`. Permissions: `leads.view`, `leads.manage`.
