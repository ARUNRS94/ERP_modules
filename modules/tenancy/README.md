# @erp/tenancy

Organizations on one installation (multi-tenancy). Each organization is a tenant: its id is the workspace id every other module keeps its rows under, so one database serves many companies without mixing their data. This module keeps who belongs to which organization, with a simple role, invitations by link, ownership transfer, and suspending or closing. What a member may do inside the organization's data stays with [access](../access) roles.

```ts
const tenancy = createTenancy({ db: pool, deliverInvite: (to, token) => mail(to.email, `https://app.example/join?code=${token}`) });

const org = await tenancy.create(ctx, { name: "Kaveri Foods" });            // you are the owner; org.slug = "kaveri-foods"
await tenancy.invite(ctx, org.id, { email: "ravi@kaveri.in", role: "admin" });
await tenancy.accept(ravisCtx, token);                                      // only as ravi@kaveri.in

// Per request: which organization, and may this person enter it?
const { id } = await tenancy.resolve(ctx, { host: request.headers.get("host")!, baseDomain: "yourapp.com" });
const role = await tenancy.membership(ctx, id, session.user.email);         // null: not a member, or not open
if (role) return access.contextFor({ workspaceId: id, userId: session.userId });
```

- **Organizations**: a name and a web address (`slug`, made from the name if not given, unique, not one of `RESERVED_SLUGS`). `create`, `mine` (with your role, for a switcher), `get` (members; owners and admins also see open invitations), `rename`. Up to 10 open organizations per creator (`maxOwned`).
- **Roles**: `owner` (everything, including closing), `admin` (manage members), `member`. Only owners make, change or remove owners, and there is always at least one owner. `setRole`, `remove`, `leave`, `transfer` (the old owner stays as admin).
- **Invitations**: by email, for 7 days (`inviteDays`), only for the address they were sent to. A new one to the same address replaces the old. Only a SHA-256 of each link is stored. `invite` returns the token once and calls `deliverInvite`; `previewInvite`, `accept`, `revokeInvite`.
- **Privacy**: someone who isn't a member gets "not found", not "forbidden".
- **Status**: `active → suspended | closed`, `suspended → active | closed`, `closed → active` (`ORG_FLOW`). An owner closes by typing the slug; people with `tenancy.admin` see every organization (`all`), `suspend` and `reopen`. Closing cancels open invitations; data is kept.
- **Realms**: `realmOf(ctx)` separates sets of organizations (several products on one database, or the demo's per-visitor sandboxes). Default: one realm.
- **Audit**: changes go to each organization's own audit log (its id is its workspace).

Helpers: `slugify(name)`, `slugFromHost(host, baseDomain)`, `inviteState(invite)`.

Routes (`tenancyRoutes`): `GET`/`POST tenancy/orgs`, `GET`/`PATCH tenancy/orgs/:id`, `POST tenancy/orgs/:id/invites`, `POST tenancy/orgs/:id/invites/:inviteId/revoke`, `POST tenancy/orgs/:id/members/role | members/remove | leave | transfer | close`, `POST tenancy/invites/preview | accept` (`{ token }`), `GET tenancy/resolve?slug=` or `?host=&base=`, and with `tenancy.admin`: `GET tenancy/admin/orgs`, `POST tenancy/admin/orgs/:id/suspend | reopen`. Member routes need no permission: the person's role in that organization decides.

Tables: `tn_orgs`, `tn_members`, `tn_invites`.
