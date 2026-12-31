import { ADMIN_PHONES, REGION, app, devMode } from '../app.ts';
import { callerIp, checkOtp, codeChannel, issueOtp } from '../lib/auth.ts';
import { limited, normPhone } from '../lib/helpers.ts';
import { one, run } from '../db.ts';
import { auditAs, isBanned, roleOf, suspension } from '../lib/admin.ts';
import { flag } from '../lib/ops.ts';
import { pinTicket, startSession } from '../lib/pin.ts';
import { normLang } from '../lib/lang.ts';
import { isEmail, normalizeEmail } from '../../core/email.ts';
import { PW_MAX, checkPassword, dummyHash, strike, strikeUnknown, unknownLocked } from '../lib/staffLogin.ts';

app.post('/api/auth/request', async c => {
  const { phone: raw, lang: wanted } = await c.req.json().catch(() => ({}));
  const phone = normPhone(raw);
  if (!phone) return c.json({ error: 'invalid_phone' }, 400);
  if (isBanned(phone)) return c.json({ error: 'account_unavailable' }, 403);   // a banned number gets no SMS (and costs nothing)
  const known = !!one('SELECT 1 FROM users WHERE phone = ?', phone);
  if (!known && !flag('signups_open')) return c.json({ error: 'signups_closed' }, 403);   // before any SMS is paid for
  const r = await issueOtp(c, phone, wanted);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ ok: true, newUser: !known, channel: codeChannel(), ...(r.devCode ? { devCode: r.devCode } : {}) });
});
app.post('/api/auth/verify', async c => {
  const body = await c.req.json().catch(() => ({}));
  const phone = normPhone(body.phone);
  const code = String(body.code ?? '');
  if (!phone) return c.json({ error: 'invalid_phone' }, 400);
  if (isBanned(phone)) return c.json({ error: 'account_unavailable' }, 403);
  const checked = checkOtp(phone, code);
  if (checked !== 'ok') return c.json({ error: checked }, 400);

  let user = one('SELECT id, is_admin, pin_hash, pin_reset_at FROM users WHERE phone = ?', phone);
  if (!user) {
    if (!flag('signups_open')) return c.json({ error: 'signups_closed' }, 403);
    const name = String(body.name ?? '').trim().slice(0, 60);
    if (!name) return c.json({ error: 'name_required' }, 400);
    const first = ADMIN_PHONES.size === 0 && devMode() && !one('SELECT 1 FROM users LIMIT 1'); // dev-only bootstrap
    const admin = first || ADMIN_PHONES.has(phone);
    const lang = normLang(body.lang, 'ar');
    const r = run('INSERT INTO users (phone, name, lang, is_admin, admin_role, region) VALUES (?, ?, ?, ?, ?, ?)', phone, name, lang, admin ? 1 : 0, admin ? 'owner' : null, REGION);
    user = { id: Number(r.lastInsertRowid) };
  } else {
    if (ADMIN_PHONES.has(phone) && !user.is_admin) run("UPDATE users SET is_admin = 1, admin_role = COALESCE(admin_role, 'owner') WHERE id = ?", user.id); // promoted by configuration, not by being first
    const blocked = suspension(user.id);
    if (blocked) return c.json({ error: 'suspended', until: blocked.until }, 403);
    if (user.pin_hash) {
      // Two-step verification: the code alone is not enough. A forgotten PIN can be reset only after 7 days of waiting (the owner of the number can wait, a thief cannot easily).
      if (user.pin_reset_at && Date.now() >= user.pin_reset_at) run('UPDATE users SET pin_hash = NULL, pin_fails = 0, pin_locked_until = NULL, pin_reset_at = NULL WHERE id = ?', user.id);
      else return c.json({ ok: true, needPin: true, ticket: await pinTicket(user.id) });
    }
  }
  startSession(c, user.id);
  return c.json({ ok: true });
});

// Staff sign in with an email and a password (no WhatsApp code). One answer, `bad_login`, for an unknown address, a wrong password,
// a removed or suspended admin: the route must not tell anyone which addresses are staff. Five misses lock the address for 15 minutes,
// whether or not it exists. Then the panel's own gates apply as for everyone: a new password if one is due, the PIN, the authenticator code.
app.post('/api/auth/admin-login', async c => {
  const b = await c.req.json().catch(() => ({}));
  const email = normalizeEmail(typeof b.email === 'string' ? b.email : '');
  const password = typeof b.password === 'string' ? b.password : '';
  if (!email || !isEmail(email) || !password || password.length > PW_MAX) return c.json({ error: 'bad_login' }, 400);
  const ip = callerIp(c);
  if ((ip && await limited(`admin-login-ip:${ip}`, 30, 15 * 60_000)) || await limited(`admin-login:${email}`, 15, 15 * 60_000)) return c.json({ error: 'too_many_requests' }, 429);
  const row = one(`SELECT l.user_id, l.pw_hash, l.fails, l.locked_until, l.disabled_at, l.must_change, u.admin_role, u.is_admin, u.pin_hash
                     FROM staff_logins l JOIN users u ON u.id = l.user_id WHERE l.email = ?`, email);
  if (!row) {
    if (await unknownLocked(email)) return c.json({ error: 'login_locked' }, 429);
    await checkPassword(password, await dummyHash());
    return (await strikeUnknown(email)) === 'locked' ? c.json({ error: 'login_locked' }, 429) : c.json({ error: 'bad_login' }, 400);
  }
  if (row.locked_until && row.locked_until > Date.now()) return c.json({ error: 'login_locked' }, 429);
  const right = await checkPassword(password, String(row.pw_hash));
  const actor = { id: row.user_id, admin_role: row.admin_role, is_admin: row.is_admin };
  if (!right) {
    const r = strike(row.user_id, Number(row.fails ?? 0));
    auditAs(actor, r === 'locked' ? 'staff.login_locked' : 'staff.login_failed', { type: 'user', id: row.user_id });
    return r === 'locked' ? c.json({ error: 'login_locked' }, 429) : c.json({ error: 'bad_login' }, 400);
  }
  // A right password for someone who is no longer staff (or is suspended) opens nothing, and says nothing more.
  if (row.disabled_at || !roleOf(actor) || suspension(row.user_id)) return c.json({ error: 'bad_login' }, 400);
  run("UPDATE staff_logins SET fails = 0, locked_until = NULL, last_login_at = datetime('now') WHERE user_id = ?", row.user_id);
  auditAs(actor, 'staff.login', { type: 'user', id: row.user_id }, { by: 'email' });
  // An account with a PIN finishes on /api/auth/pin, exactly as the phone sign-in does: the password alone is not enough.
  if (row.pin_hash) return c.json({ ok: true, mustChange: !!row.must_change, needPin: true, ticket: await pinTicket(row.user_id) });
  startSession(c, row.user_id);
  return c.json({ ok: true, mustChange: !!row.must_change });
});
