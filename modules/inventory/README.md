# @erp/inventory

Stock by item and location, valued at moving average cost (magu's inventory and Freshmakers' stock ledger).

- Every change goes through one function that locks the stock row, re-averages the cost on receipts, takes value at the average on issues and writes a ledger row with the running balance.
- `receive` (or opening stock), `issue`, `transfer` between locations, `adjust` (needs a reason of at least 5 characters and is audited) and `count` (a physical count posts the differences).
- Stock can't go negative unless `allowNegative` is set. Issuing the last unit takes all the remaining value, so no rounding is left over.
- Reports: `balances`, `ledger(item)`, `valuation`, `lowStock` (at or below the reorder level) and `byReference(document)`.
- A "MAIN" location is created the first time one is needed. `stockPort()` is used by purchasing, manufacturing and indents.

Tables: `in_locations`, `in_stock`, `in_movements`, `in_counts`. Permissions: `inventory.view`, `inventory.move`, `inventory.adjust`, `inventory.settings`.
