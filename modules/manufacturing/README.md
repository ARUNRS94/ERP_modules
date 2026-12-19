# @erp/manufacturing

Bills of materials and manufacturing orders (from magu's furniture production).

- **BOM**: material quantity per unit of a product, with a wastage percentage.
- **Manufacturing orders** (`MO-{seq:5}`): for stock, or `createFor("sales-order", id)` to make what is still to be made on an order (one open MO per order). Planned material = outputs × BOM.
- Statuses are planned, in progress, completed and cancelled. Stages while in progress are configurable (default carpentry → finishing → packing), and `board()` counts orders per stage.
- `consume` issues material from stock at moving average cost. `complete` records finished units, updates the sales order line's completed quantity, puts finished goods into stock at material cost (`stockOutputs`), and moves the order to production done when everything is made.
- `requirements()` lists material still needed by open orders against stock on hand, i.e. what to buy.

Tables: `mf_boms`, `mf_orders`, `mf_outputs`, `mf_materials`, `mf_consumptions`. Permissions: `manufacturing.view`, `manufacturing.manage`, `manufacturing.bom`.
