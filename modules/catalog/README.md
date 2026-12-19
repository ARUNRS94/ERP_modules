# @erp/catalog

What you sell, buy and make.

- **Items**: SKU, kind (product, material or service), category and subcategory, tax code, unit, sale and purchase price, size, image and variant attributes.
- **Categories**: typed (item, expense…) with parents. `requiresReference` makes purchases in that category need a job or site reference (t3test's rule).
- **Tax codes** (HSN/SAC with a rate), **units** and **attributes** (e.g. Type, Size and Colour values for magu's variants).
- **Prices**: dated sale or purchase prices, optionally per customer or vendor and minimum quantity. `priceFor(item, party, date, qty)` picks the party price, then the list price, then the item price.
- `directory()` (`ItemDirectory`) and `categoryDirectory()` are ports for the other modules.

Tables: `ct_items`, `ct_categories`, `ct_tax_codes`, `ct_units`, `ct_attributes`, `ct_prices`. Permissions: `catalog.view`, `catalog.manage` (items and prices), `catalog.masters` (categories, tax codes, units, attributes).
