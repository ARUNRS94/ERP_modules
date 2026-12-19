# @erp/customers

Customers (individuals or businesses) and their sites or delivery addresses.

- Codes are generated as `CUST-{seq:5}` unless one is given. Fields include GSTIN and PAN, billing and shipping addresses, state (for GST), payment terms and credit limit.
- `uniqueMobile: true` refuses a second customer with the same mobile number (magu's rule).
- `directory()` provides the `PartyDirectory` port that enquiries, quotations, orders, invoices, payments and projects use.

Tables: `cu_customers`, `cu_sites`. Permissions: `customers.view`, `customers.manage`.
