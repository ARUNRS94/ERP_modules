# @erp/warehouse — Warehouse

Bins inside warehouses, batches with expiry, putaway, bin-to-bin moves and FEFO pick lists. Works next to the inventory module, which keeps quantities per location.

## Use it

```ts
const wh = createWarehouse({ db });
const bin = await wh.saveBin(ctx, { warehouse: "Main", code: "A-01" });
await wh.putaway(ctx, { binId: bin.id, itemId, itemName: "Milk powder", batch: "B1", expiry: "2027-06-30", quantity: 10 });
const pick = await wh.createPick(ctx, { warehouse: "Main", ref: "SO-0001", lines: [{ itemId, quantity: 6 }] });
```

Mount `warehouseRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET/POST warehouse/bins
- GET warehouse/stock, warehouse/expiring?days=, warehouse/moves
- POST warehouse/putaway, warehouse/move
- GET/POST warehouse/picks; POST warehouse/picks/:id/confirm | cancel

## Rules

- Picks take the earliest expiry first and skip expired batches.
- Stock held by an open pick can't be moved.
- A bin with stock can't be switched off.
