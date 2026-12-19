# @erp/access

Roles and permissions per workspace (from t3test's permission matrix and Freshmakers' role-based approvals).

- Role templates are created the first time a workspace lists its roles: admin (`*`), sales, purchase, stores, production, accounts and viewer (`*.view`). Pass your own as `templates`.
- `saveRole`, `deleteRole` (not built-in or assigned roles), `assign(ctx, userId, roleKeys)`, `rolesOf`, `permissionsFor`.
- `contextFor({ workspaceId, userId })` returns the `RequestContext` for `createHandler`'s `getContext`, including `roles` for approval chains such as indents.
- `permissionCatalog(manifests)` lists every permission the installed modules check, for a roles screen.

Tables: `ac_roles`, `ac_user_roles`. Permissions: `access.view`, `access.manage`.
