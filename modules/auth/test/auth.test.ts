import { beforeEach, describe, expect, it } from "vitest";
import { createHandler, listAudit, manifest as core, toDb, type Pool } from "@erp/core";
import { authRoutes, createAuth, manifest, sessionCookie, tokenFrom, totpCode, type SignedIn } from "@erp/auth";
import { ctx, otherCtx, rejects, testDb } from "../../../test/db";

const secret = "a-test-secret-that-is-long-enough-123";

describe("auth", () => {
  let pool: Pool;
  let auth: ReturnType<typeof createAuth>;
  let sent: { email: string; token: string }[];

  beforeEach(async () => {
    pool = await testDb([core, manifest]);
    sent = [];
    auth = createAuth({ db: pool, secret, bcryptCost: 4, maxAttempts: 3, deliverReset: (to, token) => void sent.push({ email: to.email, token }) });
  });

  const asha = () => auth.createUser(ctx, { email: "Asha@Acme.test", name: "Asha", password: "first-pass1" });

  it("needs a long secret", () => {
    expect(() => createAuth({ db: pool, secret: "short" })).toThrow(/32 characters/);
  });

  it("signs in with the right password, in any letter case, and the token finds the session", async () => {
    const u = await asha();
    expect(u.email).toBe("asha@acme.test");
    expect(u).not.toHaveProperty("passwordHash");
    const signedIn = (await auth.login("acme", { email: "ASHA@acme.test", password: "first-pass1" }, { ip: "10.0.0.1" })) as SignedIn;
    expect(signedIn.mustChangePassword).toBe(true);
    const s = await auth.verify(signedIn.token);
    expect(s?.userId).toBe(u.id);
    expect(s?.workspaceId).toBe("acme");
    expect(await auth.verify(signedIn.token + "x")).toBeNull();
    expect(await auth.verify("not a token")).toBeNull();
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    await asha();
    await rejects(auth.login("acme", { email: "nobody@acme.test", password: "whatever1" }), /^That email and password don't match\.$/);
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "wrong-pass1" }), /^That email and password don't match\.$/);
  });

  it("keeps workspaces apart", async () => {
    await asha();
    await rejects(auth.login("globex", { email: "asha@acme.test", password: "first-pass1" }), /don't match/);
    expect(await auth.listUsers(otherCtx)).toEqual([]);
  });

  it("locks the account after too many wrong passwords, and an admin can unlock it", async () => {
    const u = await asha();
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "wrong-pass1" }), /don't match\.$/);
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "wrong-pass1" }), /don't match\.$/);
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "wrong-pass1" }), /locked for 15 minutes/);
    // Even the right password is refused while it is locked.
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "first-pass1" }), /Try again in 15 minutes/);
    expect((await auth.getUser(ctx, u.id)).state).toBe("locked");
    await auth.unlock(ctx, u.id);
    expect((await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" })).token).toBeTruthy();
    const history = await auth.loginHistory(ctx);
    expect(history.map((h) => h.action)).toEqual(["signed_in", "failed", "failed", "failed", "failed"]);
    expect(history[1]!.reason).toBe("locked");
  });

  it("signs out one session, or every session", async () => {
    const u = await asha();
    const a = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    const b = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    expect(await auth.logout(a.token)).toEqual({ signedOut: true });
    expect(await auth.verify(a.token)).toBeNull();
    expect(await auth.verify(b.token)).not.toBeNull();
    expect(await auth.logout(a.token)).toEqual({ signedOut: false });
    expect(await auth.signOutEverywhere(ctx, u.id)).toEqual({ sessionsEnded: 1 });
    expect(await auth.verify(b.token)).toBeNull();
  });

  it("changes a password, keeping only the current session", async () => {
    await asha();
    const a = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    const b = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    await rejects(auth.changePassword(a.token, { current: "nope", next: "second-pass2" }), /current password isn't right/);
    await rejects(auth.changePassword(a.token, { current: "first-pass1", next: "short1" }), /at least 8/);
    await rejects(auth.changePassword(a.token, { current: "first-pass1", next: "lettersonly" }), /letter and one digit/);
    const u = await auth.changePassword(a.token, { current: "first-pass1", next: "second-pass2" });
    expect(u.mustChangePassword).toBe(false);
    expect(await auth.verify(a.token)).not.toBeNull();
    expect(await auth.verify(b.token)).toBeNull();
    await rejects(auth.login("acme", { email: "asha@acme.test", password: "first-pass1" }), /don't match/);
    await auth.login("acme", { email: "asha@acme.test", password: "second-pass2" });
  });

  it("resets a forgotten password with a one-time link", async () => {
    await asha();
    const quiet = await auth.requestReset("acme", "nobody@acme.test");
    const real = await auth.requestReset("acme", "asha@acme.test");
    expect(quiet).toEqual(real);
    expect(sent).toHaveLength(1);
    const session = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    await auth.resetPassword("acme", { token: sent[0]!.token, password: "fresh-pass3" });
    expect(await auth.verify(session.token)).toBeNull();
    await rejects(auth.resetPassword("acme", { token: sent[0]!.token, password: "again-pass4" }), /already used/);
    await auth.login("acme", { email: "asha@acme.test", password: "fresh-pass3" });
  });

  it("lets an admin issue a reset link, which replaces earlier ones", async () => {
    const u = await asha();
    const first = await auth.issueReset(ctx, u.id);
    const second = await auth.issueReset(ctx, u.id);
    await rejects(auth.resetPassword("acme", { token: first.token, password: "fresh-pass3" }), /already used/);
    await rejects(auth.resetPassword("globex", { token: second.token, password: "fresh-pass3" }), /isn't valid/);
    await auth.resetPassword("acme", { token: second.token, password: "fresh-pass3" });
  });

  it("switches accounts off, but not your own", async () => {
    // The test context acts as asha@acme.test.
    const me = await asha();
    const u = await auth.createUser(ctx, { email: "ravi@acme.test", name: "Ravi", password: "ravi-pass1" });
    const s = await auth.login("acme", { email: "ravi@acme.test", password: "ravi-pass1" });
    await auth.setActive(ctx, u.id, false);
    expect(await auth.verify(s.token)).toBeNull();
    await rejects(auth.login("acme", { email: "ravi@acme.test", password: "ravi-pass1" }), /switched off/);
    await rejects(auth.setActive(ctx, me.id, false), /your own account/);
    await auth.setActive(ctx, u.id, true);
    await auth.login("acme", { email: "ravi@acme.test", password: "ravi-pass1" });
  });

  it("refuses a second account with the same email", async () => {
    await asha();
    await rejects(auth.createUser(ctx, { email: "asha@ACME.test", name: "Asha 2", password: "first-pass1" }), /already has an account/);
    const ravi = await auth.createUser(ctx, { email: "ravi@acme.test", name: "Ravi", password: "first-pass1" });
    await rejects(auth.updateUser(ctx, ravi.id, { email: "asha@acme.test" }), /already has an account/);
  });

  it("writes every account change to the audit log, never the password", async () => {
    const u = await asha();
    await auth.issueReset(ctx, u.id);
    const events = await listAudit(toDb(pool), ctx, { module: "auth" });
    expect(events.map((e) => e.action)).toEqual(["reset_issued", "create"]);
    expect(JSON.stringify(events)).not.toMatch(/first-pass1/);
  });

  it("works over HTTP, with the token in a cookie", async () => {
    await asha();
    const handle = createHandler({ basePath: "/api", getContext: () => ({ ...ctx, permissions: [] }), groups: [authRoutes(auth, { cookie: { secure: false } })] });
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      handle(new Request(`http://x/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    const res = await post("login", { email: "asha@acme.test", password: "first-pass1" });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^erp_session=.+HttpOnly; SameSite=Lax/);
    const token = tokenFrom(new Request("http://x", { headers: { cookie: cookie.split(";")[0]! } }));
    const me = await handle(new Request("http://x/api/auth/session", { headers: { cookie: `a=b; ${cookie.split(";")[0]}` } }));
    expect((await me.json()).user.email).toBe("asha@acme.test");
    expect(tokenFrom(new Request("http://x", { headers: { authorization: `Bearer ${token}` } }))).toBe(token);
    const out = await post("logout", {}, { cookie: cookie.split(";")[0]! });
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await handle(new Request("http://x/api/auth/session", { headers: { authorization: `Bearer ${token}` } }))).status).toBe(401);
    // Managing accounts needs permission.
    expect((await handle(new Request("http://x/api/auth/users"))).status).toBe(403);
    expect(sessionCookie("t", new Date(0).toISOString())).toMatch(/Secure$/);
  });
  it("turns on two-step sign-in and asks for a code each time, once per code", async () => {
    const u = await asha();
    const first = (await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" })) as SignedIn;
    await rejects(auth.confirmTwoStep(first.token, { code: "123456" }), /Start setting up/);
    const { secret, uri } = await auth.setupTwoStep(first.token);
    expect(uri.startsWith("otpauth://totp/ERP%3Aasha%40acme.test?secret=")).toBe(true);
    await rejects(auth.confirmTwoStep(first.token, { code: "000000" === totpCode(secret) ? "111111" : "000000" }), /code isn't right/);
    const on = await auth.confirmTwoStep(first.token, { code: totpCode(secret) });
    expect(on.recoveryCodes).toHaveLength(8);
    expect(on.user.twoStepAt).toBeTruthy();
    expect(on.user).not.toHaveProperty("twoStepSecret");
    await rejects(auth.setupTwoStep(first.token), /already on/);

    const step = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    expect(step).toMatchObject({ twoStep: true });
    expect(step.token).toBeUndefined();
    if (!("ticket" in step)) throw new Error("expected a ticket");
    expect(await auth.verify(step.ticket)).toBeNull();
    // The code used to confirm can't be used again.
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: totpCode(secret) }), /code isn't right/);
    await rejects(auth.verifyTwoStep("globex", { ticket: step.ticket, code: totpCode(secret, Date.now() + 30_000) }), /took too long/);
    const next = totpCode(secret, Date.now() + 30_000);
    const signedIn = await auth.verifyTwoStep("acme", { ticket: step.ticket, code: next });
    expect((await auth.verify(signedIn.token))?.userId).toBe(u.id);
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: next }), /code isn't right/);

    const rc = on.recoveryCodes[0]!;
    const viaCode = await auth.verifyTwoStep("acme", { ticket: step.ticket, code: rc.toUpperCase() });
    expect(viaCode.recoveryCodesLeft).toBe(7);
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: rc }), /code isn't right|locked/);

    await auth.resetTwoStep(ctx, u.id);
    expect((await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" })).token).toBeTruthy();
  });

  it("locks the account after too many wrong codes", async () => {
    await asha();
    const s = (await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" })) as SignedIn;
    const { secret } = await auth.setupTwoStep(s.token);
    await auth.confirmTwoStep(s.token, { code: totpCode(secret) });
    const step = await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" });
    if (!("ticket" in step)) throw new Error("expected a ticket");
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: "aaaa-bbbb" }), /isn't right/);
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: "aaaa-bbbb" }), /isn't right/);
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: "aaaa-bbbb" }), /locked for 15 minutes/);
    await rejects(auth.verifyTwoStep("acme", { ticket: step.ticket, code: totpCode(secret, Date.now() + 30_000) }), /Too many wrong tries/);
  });

  it("gives API keys that act as their owner but can't manage sign-in", async () => {
    const u = await asha();
    const s = (await auth.login("acme", { email: "asha@acme.test", password: "first-pass1" })) as SignedIn;
    const k = await auth.createKey(s.token, { name: "Tally sync", days: 30 });
    expect(k.key).toMatch(/^erpk_/);
    expect(k.prefix).toBe(k.key.slice(0, 12));
    const who = await auth.verify(k.key);
    expect(who).toMatchObject({ userId: u.id, via: "key" });
    await rejects(auth.createKey(k.key, { name: "Another" }), /Sign in with your password/);
    await rejects(auth.changePassword(k.key, { current: "first-pass1", next: "second-pass2" }), /Sign in with your password/);
    expect(await auth.logout(k.key)).toEqual({ signedOut: false });
    const mine = await auth.myKeys(s.token);
    expect(mine).toHaveLength(1);
    expect(mine[0]).not.toHaveProperty("keyHash");
    expect((await auth.getUser(ctx, u.id)).apiKeys).toHaveLength(1);
    await rejects(auth.adminRevokeKey(otherCtx, u.id, k.id), /Key not found/);
    await auth.revokeKey(s.token, k.id);
    expect(await auth.verify(k.key)).toBeNull();
    const k3 = await auth.createKey(s.token, { name: "Backup" });
    await auth.setActive({ ...ctx, actor: "boss@acme.test" }, u.id, false);
    expect(await auth.verify(k3.key)).toBeNull();
  });
});
