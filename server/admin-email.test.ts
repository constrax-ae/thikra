process.env.THIKRA_DEV = '1';
process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_ADMIN_PHONES = '+971500770001';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const work = mkdtempSync(join(tmpdir(), 'thikra-admin-email-'));
process.env.THIKRA_BLOBS = join(work, 'blobs');
process.env.THIKRA_BACKUPS = join(work, 'backups');

import { test } from 'node:test';
import assert from 'node:assert/strict';
const { app } = await import('./index.ts');
const { all, one, run } = await import('./db.ts');
const { tempPassword, maskEmail, hashPassword, checkPassword } = await import('./lib/staffLogin.ts');
const { normalizePhone } = await import('../core/phone.ts');

const call = async (cookie: string | undefined, path: string, body?: unknown, method?: string) => {
  const res = await app.request(path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
async function signUp(phone: string, name: string) {
  const code = (await call(undefined, '/api/auth/request', { phone })).json.devCode as string;
  const v = await call(undefined, '/api/auth/verify', { phone, code, name });
  return { cookie: v.cookie!, id: (await call(v.cookie, '/api/me')).json.id as number };
}
const login = (email: string, password: string) => call(undefined, '/api/auth/admin-login', { email, password });
/** Adds an email admin, signs them in and sets their own password: a ready-to-use email admin. */
async function emailAdmin(email: string, role = 'moderator', pw = 'my-own-password-1') {
  const add = await call(owner.cookie, '/api/admin/staff', { email, name: email.split('@')[0], role });
  assert.equal(add.status, 200, JSON.stringify(add.json));
  const l = await login(email, add.json.tempPassword);
  assert.equal(l.status, 200);
  assert.equal((await call(l.cookie, '/api/admin/me/password', { current: add.json.tempPassword, next: pw })).status, 200);
  return { id: add.json.id as number, cookie: l.cookie!, pw };
}

const owner = await signUp('+971500770001', 'Owner');
const member = await signUp('+971500770002', 'Member');

test('helpers: a readable 16-character temporary password, a salted scrypt hash, a masked address', async () => {
  const p = tempPassword();
  assert.equal(p.length, 16); assert.match(p, /^[A-HJ-NP-Za-hj-km-np-z2-9]+$/); assert.match(p, /[A-Z]/); assert.match(p, /[a-z]/); assert.match(p, /\d/);
  const [h1, h2] = [await hashPassword('same password'), await hashPassword('same password')];
  assert.notEqual(h1, h2, 'a fresh salt each time');
  assert.ok(await checkPassword('same password', h1)); assert.ok(!(await checkPassword('same passwore', h1))); assert.ok(!(await checkPassword('x', '!')));
  assert.equal(maskEmail('info@tamtim.com'), 'i**@tamtim.com');
});

test('a super admin adds an admin by email: a bare account, a temporary password once, signing in works and starts a normal session', async () => {
  const r = await call(owner.cookie, '/api/admin/staff', { email: 'Info@Tamtim.com', name: 'Info Desk', role: 'support' });
  assert.equal(r.status, 200);
  assert.equal(typeof r.json.tempPassword, 'string'); assert.equal(r.json.tempPassword.length, 16);
  const u = one('SELECT phone, name, admin_role, is_admin FROM users WHERE id = ?', r.json.id)!;
  assert.equal(u.name, 'Info Desk'); assert.equal(u.admin_role, 'support'); assert.equal(u.is_admin, 1);
  assert.match(String(u.phone), /^staff:[a-z]{20}$/, 'a placeholder, not a number');
  assert.equal(normalizePhone(u.phone), null, 'no input normalises to it, so it can never sign in by phone');
  assert.ok(!one('SELECT pw_hash FROM staff_logins WHERE user_id = ?', r.json.id)!.pw_hash.includes(r.json.tempPassword), 'only a hash is stored');

  const l = await login('info@tamtim.com', r.json.tempPassword);
  assert.equal(l.status, 200); assert.deepEqual(l.json, { ok: true, mustChange: true });
  assert.ok(l.cookie?.startsWith('thikra_session='));
  const me = await call(l.cookie, '/api/me');
  assert.equal(me.status, 200); assert.equal(me.json.id, r.json.id);

  // The team list shows how each person signs in, and the address masked.
  const row = ((await call(owner.cookie, '/api/admin/staff')).json as any[]).find(s => s.id === r.json.id);
  assert.equal(row.signIn, 'email'); assert.equal(row.email, 'i**@tamtim.com'); assert.equal(row.phone, '');
  const ownerRow = ((await call(owner.cookie, '/api/admin/staff')).json as any[]).find(s => s.id === owner.id);
  assert.equal(ownerRow.signIn, 'phone'); assert.equal(ownerRow.email, null);

  // The same address again: only the role changes, no new account, no new password.
  const again = await call(owner.cookie, '/api/admin/staff', { email: 'info@tamtim.com', name: 'Whoever', role: 'moderator' });
  assert.equal(again.status, 200); assert.equal(again.json.id, r.json.id); assert.equal(again.json.tempPassword, undefined);
  assert.equal(one('SELECT admin_role FROM users WHERE id = ?', r.json.id)!.admin_role, 'moderator');
  assert.equal(one('SELECT COUNT(*) n FROM staff_logins WHERE email = ?', 'info@tamtim.com')!.n, 1);
  // Bad input
  assert.equal((await call(owner.cookie, '/api/admin/staff', { email: 'not-an-email', name: 'X', role: 'support' })).json.error, 'invalid_email');
  assert.equal((await call(owner.cookie, '/api/admin/staff', { email: 'new@tamtim.com', name: '  ', role: 'support' })).json.error, 'name_required');
  assert.equal((await call(owner.cookie, '/api/admin/staff', { email: 'new@tamtim.com', name: 'N', role: 'wizard' })).json.error, 'invalid_role');
});

test('an email-only account is not a person: phone sign-in, contacts and the direct-chat lookup never reach it', async () => {
  const add = await call(owner.cookie, '/api/admin/staff', { email: 'hidden@tamtim.com', name: 'Hidden', role: 'support' });
  const phone = one('SELECT phone FROM users WHERE id = ?', add.json.id)!.phone as string;
  assert.equal((await call(undefined, '/api/auth/request', { phone })).json.error, 'invalid_phone');
  assert.equal((await call(undefined, '/api/auth/verify', { phone, code: '000000' })).json.error, 'invalid_phone');
  const found = await call(member.cookie, '/api/contacts/lookup', { phones: [phone] });
  assert.ok(!JSON.stringify(found.json).includes('Hidden'));
});

test('a wrong password and an unknown address get the same bad_login; five misses lock for 15 minutes either way', async () => {
  const add = await call(owner.cookie, '/api/admin/staff', { email: 'lock@tamtim.com', name: 'Lock', role: 'support' });
  const wrong = await login('lock@tamtim.com', 'not the password');
  const unknown = await login('nobody@tamtim.com', 'not the password');
  assert.equal(wrong.status, 400); assert.equal(unknown.status, 400);
  assert.deepEqual(wrong.json, { error: 'bad_login' }); assert.deepEqual(unknown.json, wrong.json, 'the answer does not tell which addresses exist');
  for (let i = 0; i < 3; i++) { await login('lock@tamtim.com', 'nope nope nope'); await login('nobody@tamtim.com', 'nope nope nope'); }
  const fifth = await login('lock@tamtim.com', 'nope nope nope');
  const fifthUnknown = await login('nobody@tamtim.com', 'nope nope nope');
  assert.equal(fifth.status, 429); assert.equal(fifth.json.error, 'login_locked');
  assert.deepEqual(fifthUnknown.json, fifth.json, 'an unknown address locks the same way');
  const right = await login('lock@tamtim.com', add.json.tempPassword);
  assert.equal(right.status, 429, 'locked: even the right password waits'); assert.equal(right.json.error, 'login_locked');
  assert.ok(all("SELECT action FROM admin_audit WHERE target_id = ? AND action LIKE 'staff.login%'", String(add.json.id)).some(r => r.action === 'staff.login_locked'));
  run('UPDATE staff_logins SET locked_until = ? WHERE user_id = ?', Date.now() - 1, add.json.id);
  assert.equal((await login('lock@tamtim.com', add.json.tempPassword)).status, 200, 'after the lock runs out');
  assert.equal(one('SELECT fails FROM staff_logins WHERE user_id = ?', add.json.id)!.fails, 0);
});

test('a new password is due first: every admin route answers password_change_required until it is changed', async () => {
  const add = await call(owner.cookie, '/api/admin/staff', { email: 'due@tamtim.com', name: 'Due', role: 'moderator' });
  const l = await login('due@tamtim.com', add.json.tempPassword);
  for (const p of ['/api/admin/stats', '/api/admin/reports', '/api/admin/security/status']) {
    const r = await call(l.cookie, p);
    assert.equal(r.status, 403, p); assert.equal(r.json.error, 'password_change_required', p);
  }
  assert.equal((await call(l.cookie, '/api/me')).status, 200, '/api/me still answers');
  assert.equal((await call(l.cookie, '/api/admin/me/password', { current: 'wrong wrong wrong', next: 'a-brand-new-password' })).json.error, 'wrong_password');
  assert.equal((await call(l.cookie, '/api/admin/me/password', { current: add.json.tempPassword, next: 'short' })).json.error, 'weak_password');
  assert.equal((await call(l.cookie, '/api/admin/me/password', { current: add.json.tempPassword, next: add.json.tempPassword })).json.error, 'same_password');
  assert.equal((await call(l.cookie, '/api/admin/me/password', { current: add.json.tempPassword, next: 'a-brand-new-password' })).status, 200);
  assert.equal((await call(l.cookie, '/api/admin/stats')).status, 200, 'open now');
  assert.equal(one('SELECT must_change FROM staff_logins WHERE user_id = ?', add.json.id)!.must_change, 0);
  assert.equal((await login('due@tamtim.com', add.json.tempPassword)).json.error, 'bad_login', 'the temporary password is gone');
  const again = await login('due@tamtim.com', 'a-brand-new-password');
  assert.deepEqual(again.json, { ok: true, mustChange: false });
  // A phone admin has no email login to change.
  assert.equal((await call(owner.cookie, '/api/admin/me/password', { current: 'x', next: 'yyyyyyyyyyyy' })).status, 404);
  assert.equal((await call(member.cookie, '/api/admin/me/password', { current: 'x', next: 'yyyyyyyyyyyy' })).status, 403);
  assert.equal((await call(undefined, '/api/admin/me/password', { current: 'x', next: 'yyyyyyyyyyyy' })).status, 401);
});

test('only a super admin adds by email or resets a password', async () => {
  const mod = await emailAdmin('mod@tamtim.com', 'moderator');
  assert.equal((await call(mod.cookie, '/api/admin/staff', { email: 'evil@tamtim.com', name: 'Evil', role: 'owner' })).status, 403);
  assert.equal(one('SELECT 1 FROM staff_logins WHERE email = ?', 'evil@tamtim.com'), undefined);
  const other = await emailAdmin('other@tamtim.com', 'support');
  assert.equal((await call(mod.cookie, `/api/admin/staff/${other.id}/reset-password`, {})).status, 403);
  assert.equal((await call(member.cookie, `/api/admin/staff/${other.id}/reset-password`, {})).status, 403);
  assert.equal((await call(owner.cookie, `/api/admin/staff/${owner.id}/reset-password`, {})).json.error, 'not_yourself');
  assert.equal((await call(owner.cookie, `/api/admin/staff/${member.id}/reset-password`, {})).status, 404, 'no email login to reset');
});

test('a reset gives a new temporary password once, ends every session of that person, and asks for a new password again', async () => {
  const a = await emailAdmin('reset@tamtim.com', 'support');
  const second = await login('reset@tamtim.com', a.pw);
  assert.equal((await call(a.cookie, '/api/admin/stats')).status, 200);
  const r = await call(owner.cookie, `/api/admin/staff/${a.id}/reset-password`, {});
  assert.equal(r.status, 200); assert.equal(r.json.tempPassword.length, 16);
  assert.equal((await call(a.cookie, '/api/me')).status, 401, 'signed out');
  assert.equal((await call(second.cookie, '/api/me')).status, 401, 'everywhere');
  assert.equal((await login('reset@tamtim.com', a.pw)).json.error, 'bad_login', 'the old password no longer works');
  const l = await login('reset@tamtim.com', r.json.tempPassword);
  assert.deepEqual(l.json, { ok: true, mustChange: true });
  assert.equal((await call(l.cookie, '/api/admin/stats')).json.error, 'password_change_required');
});

test('removing an admin disables the email login; adding the address again makes a new temporary password', async () => {
  const a = await emailAdmin('gone@tamtim.com', 'support');
  assert.equal((await call(owner.cookie, `/api/admin/users/${a.id}/role`, { role: null })).status, 200);
  assert.equal((await call(a.cookie, '/api/me')).status, 401, 'sessions ended');
  const l = await login('gone@tamtim.com', a.pw);
  assert.equal(l.status, 400); assert.equal(l.json.error, 'bad_login', 'the right password opens nothing');
  assert.ok(one('SELECT disabled_at FROM staff_logins WHERE user_id = ?', a.id)!.disabled_at);
  assert.ok(!((await call(owner.cookie, '/api/admin/staff')).json as any[]).some(s => s.id === a.id));
  const back = await call(owner.cookie, '/api/admin/staff', { email: 'gone@tamtim.com', name: 'Gone', role: 'support' });
  assert.equal(back.json.id, a.id, 'the same account'); assert.equal(typeof back.json.tempPassword, 'string');
  assert.equal((await login('gone@tamtim.com', back.json.tempPassword)).json.mustChange, true);
});

test('no password, temporary or chosen, is ever written to the audit log', async () => {
  const add = await call(owner.cookie, '/api/admin/staff', { email: 'audit@tamtim.com', name: 'Audit', role: 'support' });
  const l = await login('audit@tamtim.com', add.json.tempPassword);
  await call(l.cookie, '/api/admin/me/password', { current: add.json.tempPassword, next: 'chosen-secret-pass' });
  const reset = await call(owner.cookie, `/api/admin/staff/${add.json.id}/reset-password`, {});
  const log = all('SELECT action, detail FROM admin_audit').map(r => `${r.action} ${r.detail ?? ''}`).join('\n');
  for (const secret of [add.json.tempPassword, reset.json.tempPassword, 'chosen-secret-pass', 'audit@tamtim.com']) assert.ok(!log.includes(secret), `"${secret}" is in the audit log`);
  for (const action of ['staff.add_email', 'staff.login', 'staff.password_change', 'staff.reset_password']) assert.ok(log.includes(action), `${action} is audited`);
});

test('the PIN gate still applies after an email sign-in, and once there is a PIN the password alone is not enough', async () => {
  process.env.THIKRA_ADMIN_REQUIRE_PIN = '1';
  try {
    assert.equal((await call(owner.cookie, '/api/me/pin', { pin: '135790' })).status, 200);   // the super admin passes the same gate to add anyone
    const a = await emailAdmin('pin@tamtim.com', 'moderator');
    assert.equal((await call(a.cookie, '/api/admin/stats')).json.error, 'admin_requires_pin');
    assert.equal((await call(a.cookie, '/api/me/pin', { pin: '246810' })).status, 200);
    assert.equal((await call(a.cookie, '/api/admin/stats')).status, 200);
    const l = await login('pin@tamtim.com', a.pw);
    assert.equal(l.status, 200); assert.equal(l.json.needPin, true); assert.equal(l.cookie, undefined, 'no session before the PIN');
    assert.equal((await call(undefined, '/api/auth/pin', { ticket: l.json.ticket, pin: '000000' })).json.error, 'wrong_pin');
    const p = await call(undefined, '/api/auth/pin', { ticket: l.json.ticket, pin: '246810' });
    assert.equal(p.status, 200);
    assert.equal((await call(p.cookie, '/api/admin/stats')).status, 200);
  } finally { delete process.env.THIKRA_ADMIN_REQUIRE_PIN; }
});

test('a suspended email admin cannot sign in, and the answer is the same bad_login', async () => {
  const a = await emailAdmin('susp@tamtim.com', 'support');
  run("UPDATE users SET suspended_at = datetime('now') WHERE id = ?", a.id);
  assert.deepEqual((await login('susp@tamtim.com', a.pw)).json, { error: 'bad_login' });
});

test('an email-only admin runs the admin screen and nothing else; /api/me shows no number', async () => {
  const a = await emailAdmin('desk-only@tamtim.com', 'support');
  const me = await call(a.cookie, '/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.phone, null, 'the placeholder never leaves the server');
  assert.equal(me.json.staff_only, 1);
  for (const path of ['/api/circles', '/api/calls', '/api/memory']) assert.equal((await call(a.cookie, path)).status, 403, path);
  assert.equal((await call(a.cookie, '/api/circles', { name: 'Mine', kind: 'group' })).json.error, 'staff_only');
  assert.equal((await call(a.cookie, '/api/me', undefined, 'DELETE')).status, 403, 'the account cannot be deleted from here');
  assert.equal((await call(a.cookie, '/api/me', { name: 'Desk' }, 'PATCH')).status, 200, 'own name still changes');
  assert.equal((await call(a.cookie, '/api/admin/stats')).status, 200, 'the admin screen works');
  // A phone admin is unaffected.
  assert.equal((await call(owner.cookie, '/api/circles')).status, 200);
  assert.notEqual((await call(owner.cookie, '/api/me')).json.staff_only, 1);
});

test('a password reset also clears the PIN and the authenticator, so a locked-out admin starts over', async () => {
  const a = await emailAdmin('reset-pin@tamtim.com', 'support');
  run('UPDATE users SET pin_hash = ? WHERE id = ?', 'x', a.id);
  run('INSERT OR REPLACE INTO admin_totp (user_id, secret, enabled) VALUES (?, ?, 1)', a.id, 'JBSWY3DPEHPK3PXP');
  const r = await call(owner.cookie, `/api/admin/staff/${a.id}/reset-password`, {});
  assert.equal(r.status, 200);
  assert.equal(one('SELECT pin_hash FROM users WHERE id = ?', a.id)!.pin_hash, null);
  assert.equal(one('SELECT COUNT(*) n FROM admin_totp WHERE user_id = ?', a.id)!.n, 0);
});
