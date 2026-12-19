# @erp/vendors

Suppliers and service providers, with GSTIN and PAN, bank and UPI details, payment terms, the categories they supply and a 1–5 rating.

- `list` filters by status, category and search text. `setStatus` switches a vendor between active and inactive, and inactive vendors can't get new POs.
- `directory()` provides the `PartyDirectory` port for purchasing, expenses and payments.

Tables: `vn_vendors`. Permissions: `vendors.view`, `vendors.manage`.
