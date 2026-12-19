# @erp/quotations

Quotations as purplerings runs them: one quotation per enquiry, sharing its number, made of revisions.

- `create({ enquiryId })` starts the quotation with a draft Rev 0 (asking again returns the same one). A quotation for a customer without an enquiry gets its own number (`QT-{seq:5}`).
- Items have an aspect (the heading they print under), element, sub item, details, size, unit, quantity, rate and an internal cost. Discount (amount or %) and GST (default 18%) apply to the whole revision; the discount never exceeds the subtotal.
- Only a draft can be edited (`saveRevision`). `send` locks it, supersedes the earlier sent revision and marks the enquiry quoted. `revise(summary)` copies the latest revision into the next draft with the reason for the change; there is only one draft at a time. A draft after Rev 0 can be discarded.
- `diff(revisionId)` compares a revision with the one before it, matching items on aspect + element + sub item: added, removed, and changed (details, size, quantity, unit, rate). `negotiation()` compares Rev 0 with the accepted value.
- `orderSource()` lets sales orders convert a revision (the one chosen, else the latest sent, else the draft). It is accepted, the other sent ones are superseded, the enquiry is converted and the lead won. The revision discount is spread over the order lines by value. The client must be linked to a customer record first.
- `enquiryHooks()` is given to enquiries: a lost or cancelled enquiry rejects its draft and sent revisions.
- People without `quotations.cost` don't see costs or margins.

Tables: `qt_quotations`, `qt_revisions`, `qt_items`. Permissions: `quotations.view`, `quotations.manage`, `quotations.cost`.
