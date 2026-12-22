# @erp/auth

Sign-in for the ERP, taken from t3test and magu (bcrypt password hashes, a signed session token in an http-only cookie) and made reusable. It answers "who is this?"; what they may do stays with [access](../access).

- **Accounts per workspace.** `createUser`, `updateUser`, `setActive` (switching an account off signs it out everywhere; you can't switch off your own), `listUsers` with each account's state: `active`, `locked` or `inactive`. Emails are unique per workspace, in any letter case.
- **Passwords.** At least 8 characters with a letter and a digit, hashed with bcrypt (cost 10). Accounts an administrator creates are flagged `mustChangePassword` until the person picks their own.
- **Sign-in.** `login(workspaceId, { email, password }, { ip, userAgent })` returns a signed token (HS256, from `jose`) and its expiry, 12 hours by default. An unknown email and a wrong password get the same answer in the same time, so the form can't be used to find accounts.
- **Lockout.** 5 wrong passwords in a row lock the account for 15 minutes (both configurable). An administrator can `unlock` it sooner.
- **Sessions you can end.** Each sign-in is a row in `auth_sessions`, so `verify(token)` refuses a session that was signed out, expired, or whose account was switched off, even if the token itself is still valid. `logout`, `signOutEverywhere`. Changing a password signs out every other session.
- **Password resets.** `requestReset(workspaceId, email)` calls your `deliverReset(to, token, expiresAt)` to send a link, and says the same thing whether or not the account exists. Administrators can `issueReset(ctx, userId)` to hand a link over. Links work once, for 60 minutes; only a SHA-256 of each is stored, and a new link cancels the old one.
- **Two-step sign-in.** Codes from an authenticator app (RFC 6238: 6 digits, every 30 seconds, one step of clock drift allowed). `setupTwoStep(token)` returns the secret and an `otpauth://` link; `confirmTwoStep(token, { code })` turns it on and returns eight one-time recovery codes; `disableTwoStep(token, { password })` turns it off. Then `login` returns `{ twoStep: true, ticket }` instead of a token, and `verifyTwoStep(workspaceId, { ticket, code })` finishes signing in with a code or a recovery code. Each code works once, wrong codes count towards the lock, and the secret is stored encrypted (AES-256-GCM, with a key made from `secret`). An administrator can `resetTwoStep(ctx, userId)` for a lost phone.
- **API keys.** `createKey(token, { name, days })` returns a key (`erpk_…`) once; only its SHA-256 is kept. `verify(key)` accepts it like a session token (with `via: "key"`), so `Authorization: Bearer erpk_…` works wherever a session does. A key can't change passwords, two-step sign-in or keys, and stops working when revoked, expired or its owner is switched off. Up to 10 live keys a person (`maxKeys`). `myKeys`, `revokeKey`, and `adminRevokeKey` for administrators.
- **History.** Every sign-in, sign-out, failed attempt (with the reason) and account change goes to the audit log. Passwords never do. `loginHistory(ctx)` lists the sign-in events.

```ts
const auth = createAuth({ db: pool, secret: process.env.AUTH_SECRET!, deliverReset: (to, token) => mail(to.email, `https://app.example/reset?token=${token}`) });

// createHandler's getContext:
async getContext(request) {
  const s = await auth.verify(tokenFrom(request)); // the erp_session cookie or "Authorization: Bearer …"
  if (s) return access.contextFor({ workspaceId: s.workspaceId, userId: s.userId, actor: s.user.email });
  // Not signed in: let only the sign-in routes through.
  return new URL(request.url).pathname.startsWith("/api/erp/auth/") ? { workspaceId: "acme", permissions: [] } : null;
}
```

Routes (`authRoutes(auth, { cookie: { secure: true } })` also sets and clears the session cookie):

| Route | Who | Does |
| --- | --- | --- |
| `POST auth/login` | anyone | `{ email, password }` → `{ token, expiresAt, user, mustChangePassword }` |
| `POST auth/logout` | anyone | Ends the session in the cookie, header or `{ token }` |
| `GET` / `POST auth/session` | anyone | The signed-in person, or 401 |
| `POST auth/password` | signed in | `{ current, next }` |
| `POST auth/forgot` | anyone | `{ email }`: sends a reset link if the account exists |
| `POST auth/reset` | anyone | `{ token, password }` |
| `POST auth/two-step` | anyone | `{ ticket, code }` → a session, like `login` |
| `POST auth/two-step/setup`, `…/confirm`, `…/off` | signed in with a password | Turn two-step sign-in on or off |
| `GET auth/keys`, `POST auth/keys/mine`, `POST auth/keys`, `POST auth/keys/:id/revoke` | signed in | Your API keys |
| `GET auth/users`, `GET auth/users/:id`, `GET auth/logins` | `auth.view` | Accounts (with sessions) and sign-in history |
| `POST auth/users`, `PATCH auth/users/:id`, `POST auth/users/:id/active`, `…/unlock`, `…/reset-link`, `…/sign-out`, `…/two-step-off`, `…/keys/:keyId/revoke` | `auth.manage` | Manage accounts |

Tables: `auth_users`, `auth_sessions`, `auth_reset_tokens`, `auth_recovery_codes`, `auth_api_keys`. Needs `bcryptjs` and `jose`.
