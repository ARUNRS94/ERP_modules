# @erp/enquiries

Enquiries as purplerings runs them: a lead can have several enquiries (a wedding's reception, mehendi and sangeet), each numbered from the lead.

- Numbering: lead `L-00001` gives `E-00001-1`, `E-00001-2`…; `PR-L-500` gives `PR-E-500-1`. Change it with `numberFromLead`. An enquiry for a customer without a lead gets its own number (`ENQ-{seq:5}`).
- Details: type, category, scope, aspects (Stage, Flowers, Light…), event date (or tentative), time, venue, guests, budget (or approximate), seriousness (S25, S50, S75, S100), contact mode, expected and actual meeting dates, and who handles it.
- Statuses: ongoing → quoted → converted, plus on hold, lost and cancelled. Lost and cancelled keep the reason and remarks. A converted enquiry can't be lost: cancel the order instead. `reopen` (permission `enquiries.reopen`) takes a lost, cancelled or on-hold enquiry back to ongoing.
- The lead follows its enquiries through `leads.enquiryLink()`: the first enquiry qualifies it, a conversion wins it, losing every enquiry loses it, and re-opening brings it back.
- When an enquiry is lost or cancelled, the `quotations` hook rejects its draft and sent revisions.
- `summary()` gives enquiries by type with lost % and conversion %, and open enquiries by seriousness.
- `link()` is the port quotations use: it gives the enquiry's number and client, and marks it quoted or converted.

Table: `eq_enquiries`. Permissions: `enquiries.view`, `enquiries.manage`, `enquiries.reopen`.
