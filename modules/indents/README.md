# @erp/indents

Material requests from sites, kitchens or departments (from Freshmakers).

- An indent (`IND-{seq:5}`) has a route (e.g. WAREHOUSE or DIRECT), a requesting unit, a priority and a needed-by date.
- It climbs an approval chain of roles, which can differ per route: `approvalChain: { WAREHOUSE: ["OPS_HEAD"], DIRECT: ["OPS_HEAD", "SCM_MANAGER"] }`. The person acting must hold the step's role in `ctx.roles` (`overrideRoles` such as admin can act at any step). The chain is copied onto the indent when it is raised.
- Each step can lower quantities, send the indent back (the requester corrects and resubmits it, starting again at step 1) or reject it. `awaitingMe()` lists what is waiting for the person's roles.
- Fulfilment may be partial and issues from stock through the `StockPort`. `close` short-closes it. Every action is kept in the indent's history.

Tables: `ix_indents`, `ix_lines`, `ix_actions`. Permissions: `indents.view`, `indents.raise`, `indents.approve`, `indents.fulfil`.
