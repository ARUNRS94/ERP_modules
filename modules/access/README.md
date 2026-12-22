# @erp/access

Roles and permissions per workspace (from t3test's permission matrix and Freshmakers' role-based approvals).

- Role templates are created the first time a workspace lists its roles: admin (`*`), sales, purchase, stores, production, accounts and viewer (`*.view`). Pass your own as `templates`.
- `saveRole`, `deleteRole` (not built-in or assigned roles), `assign(ctx, userId, roleKeys)`, `rolesOf`, `permissionsFor`.
- `contextFor({ workspaceId, userId })` returns the `RequestContext` for `createHandler`'s `getContext`, including `roles` for approval chains such as indents.
- `permissionCatalog(manifests)` lists every permission the installed modules check, for a roles screen.
- **Who can?** `whoCan(ctx, "payments.pay")` lists the roles that grant a permission (patterns like `payments.*` count) and the people who have it through them.
- **Separation of duties.** `saveDutyRule(ctx, { key, name, first, second, note })` names two permissions one person must not hold together. `assign` refuses roles that together break a rule, and `saveRole` refuses a change that would make someone who has the role break one. `dutyConflicts(ctx)` lists people who already break a rule (roles given before it was added). Administrators (`*`) are left out: they hold everything by design. `SUGGESTED_DUTY_RULES` has four common ones (add vendors / pay them, raise / approve POs, record / approve expenses, prepare payroll / pay it); none are on until added.

Routes: `GET access/roles`, `PUT access/roles`, `DELETE access/roles/:key`, `GET access/permissions`, `GET`/`PUT access/users/:userId/roles`, `GET access/who-can?permission=`, `GET`/`PUT access/duty-rules`, `GET access/duty-rules/suggested`, `DELETE access/duty-rules/:key`, `GET access/duty-conflicts`, `GET access/me`.

Tables: `ac_roles`, `ac_user_roles`, `ac_duty_rules`. Permissions: `access.view`, `access.manage`.
