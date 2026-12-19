# @erp/enquiries

Customer enquiries (from t3test), with configurable types. The defaults are new_order (needs items), amc (needs a period) and service (needs an issue; can't be quoted).

- Each type sets whether it needs items, a reference, an issue description or a period, and whether it can be quoted.
- Statuses are open, quoted, converted, lost and closed. Lost and closed need a reason. Comments keep the conversation.
- `link()` is the port quotations and sales orders use: it marks an enquiry quoted, converted or lost, and gives its items to an order.

Tables: `eq_enquiries`, `eq_items`, `eq_comments`. Permissions: `enquiries.view`, `enquiries.manage`.
