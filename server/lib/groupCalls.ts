// Group voice calls (TAM-09). Voice only. Two ways, fixed when the call starts (lib/callProvider.ts):
//   mesh   (calls on WebRTC + Cloudflare TURN): every two people in the call have their own peer-to-peer connection, so
//          there is no media server and no per-minute cost. Each phone sends its voice once per other person, so a call
//          holds at most THIKRA_GCALL_MESH_MAX people (default 5). The connections are set up through this server:
//          POST /api/groupcalls/:id/signal {to, sig} reaches the other person as gcall_sig {call, from, sig}, where sig is
//          {kind: 'offer'|'answer', sdp} or {kind: 'ice', candidate} or {kind: 'restart'}. Whoever joined later makes the
//          offer to each person already in the call (by joinedAt in gcall_state; the same instant: the higher user id),
//          so two people never offer to each other at once.
//   agora  (the old path, while Agora is still the provider): everyone joins one Agora channel named after the call id,
//          with a token from lib/agora.ts.
//
// This file keeps who is in each call, rings the group's members, and writes the call into the chat when it ends.
// The ringing goes through the same devices as one-to-one calls (calls.ts toUser: the socket or the HTTP long poll):
//   gcall_ring   {call, circle, title, from:{id,name,avatarAt}, ring_ms}   a call to answer
//   gcall_stop   {call, reason}                                          stop ringing (answered on another device, declined, timed out, ended)
//   gcall_state  {call: State}                                           who is in the call now (to everyone in it)
//   gcall_end    {call, reason}                                          the call is over
// A joined device says it is still there every ~10 s (beat); one that stops for 35 s is taken out of the call.
// Like one-to-one calls, the state lives in memory on this node: a restart ends every call.
import { randomBytes } from 'node:crypto';
import { all, one, run } from '../db.ts';
import { photoSql } from './audience.ts';
import { isFrozen, systemMessage } from './helpers.ts';
import { suspension } from './admin.ts';
import { maintenanceNow } from './announce.ts';
import { agoraPass } from './agora.ts';
import { agoraForCalls } from './callProvider.ts';
import { canPushRing, inDirectCall, pushRing, reachable, setGroupBusy, setOnAttach, toUser } from './calls.ts';
import { count } from '../metrics.ts';
import { rememberCall } from './callQuality.ts';

/** At most this many people in one call at once (WhatsApp's limit for voice). */
export const MAX_IN_CALL = 32;
/** A peer-to-peer call: each phone sends its voice to every other person, so it stays small. */
export const meshMax = () => Math.min(8, Math.max(2, Number(process.env.THIKRA_GCALL_MESH_MAX) || 5));
const ringMs = () => Math.max(100, Number(process.env.THIKRA_CALL_RING_MS) || 45_000);
const staleMs = () => Math.max(100, Number(process.env.THIKRA_GCALL_STALE_MS) || 35_000);
export const CALL_ID = /^[A-Za-z0-9_-]{8,64}$/;

interface Person { at: number; seen: number; muted: boolean }
interface GCall {
  id: string; circle: number; starter: number; startedAt: number;
  /** How the voice goes, fixed for the whole call (see the top of this file). */
  mode: 'mesh' | 'agora';
  /** The audio key (32 hex), handed to each person who joins; Agora encrypts the voice with it. */
  key: string;
  joined: Map<number, Person>;
  ringing: Map<number, ReturnType<typeof setTimeout>>;
  /** Everyone who was rung or joined, with when they joined and how long they stayed (for the call log). */
  everyone: Map<number, { secs: number; joined: boolean; declined: boolean }>;
  /** The ring each rung person was sent (handed again to a phone that wakes from the push). */
  rings: Map<number, Record<string, unknown>>;
  /** People rung on a closed iPhone by VoIP push. */
  pushed: Set<number>;
  /** The call has nobody but its starter and nobody left ringing: it ends (no answer). */
  lonely?: ReturnType<typeof setTimeout>;
}

const calls = new Map<string, GCall>();
const byCircle = new Map<number, GCall>();
const inGroup = new Map<number, GCall>();   // person -> the group call they are in (not merely rung for)

setGroupBusy(u => inGroup.has(u));
export const inGroupCall = (u: number) => inGroup.has(u);

const nameOf = (id: number) => (one('SELECT name FROM users WHERE id = ?', id)?.name as string | undefined) ?? '';
const titleOf = (circle: number) => (one('SELECT name FROM circles WHERE id = ?', circle)?.name as string | undefined) ?? '';
const lookOf = (circle: number) => { const r = one('SELECT kind, photo_media_id AS photo FROM circles WHERE id = ?', circle); return { kind: (r?.kind as string) ?? 'group', photo: (r?.photo as number | null) ?? null }; };
const kindOf = (circle: number) => one('SELECT kind FROM circles WHERE id = ? AND deleted_at IS NULL', circle)?.kind as string | undefined;
// Members only: an invitation nobody has answered yet (request = 1) is not someone to ring.
const membersOf = (circle: number) => all('SELECT user_id FROM circle_members WHERE circle_id = ? AND request = 0', circle).map(r => r.user_id as number);
const membership = (circle: number, u: number) => !!one(`SELECT 1 FROM circle_members m JOIN circles c ON c.id = m.circle_id
  WHERE m.circle_id = ? AND m.user_id = ? AND m.request = 0 AND c.deleted_at IS NULL`, circle, u);

/** What a person in the call (or rung for it) sees: who is in it, muted or not, and who is still being rung. */
export function stateOf(c: GCall, viewer: number) {
  const ids = [...c.joined.keys()];
  const people = ids.length ? all(`SELECT id, name, ${photoSql(viewer)} AS avatarAt FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  const byId = new Map(people.map(p => [p.id as number, p]));
  return {
    id: c.id, circle: c.circle, title: titleOf(c.circle), ...lookOf(c.circle), starter: c.starter, startedAt: new Date(c.startedAt).toISOString(),
    participants: ids.map(id => ({ id, name: (byId.get(id)?.name as string) ?? '', avatarAt: (byId.get(id)?.avatarAt as string | null) ?? null, muted: c.joined.get(id)!.muted, joinedAt: new Date(c.joined.get(id)!.at).toISOString() })),
    ringing: [...c.ringing.keys()],
    max: maxOf(c),
    mode: c.mode,
  };
}
const maxOf = (c: GCall) => (c.mode === 'mesh' ? meshMax() : MAX_IN_CALL);
const tellAll = (c: GCall) => { for (const u of c.joined.keys()) toUser(u, { t: 'gcall_state', call: stateOf(c, u) }); };

// Rings stopped for someone rung by push: told to their phone when it wakes and connects, so CallKit stops ringing
// (Apple does not let a VoIP push cancel a call). Kept two minutes.
const stoppedPushed = new Map<string, { user: number; call: string; reason: string; at: number }>();

function stopRinging(c: GCall, u: number, reason: string) {
  const t = c.ringing.get(u);
  if (t === undefined) return;
  clearTimeout(t); c.ringing.delete(u); c.rings.delete(u);
  if (c.pushed.delete(u)) stoppedPushed.set(`${c.id}:${u}`, { user: u, call: c.id, reason, at: Date.now() });
  toUser(u, { t: 'gcall_stop', call: c.id, reason });
}

// A phone that has just started listening: the ring it was woken for, or that the ringing already stopped.
setOnAttach((u, send) => {
  for (const c of calls.values()) { const r = c.rings.get(u); if (r) send({ ...r, ring_ms: Math.max(1000, ringMs() - (Date.now() - (r.at as number))) }); }
  const now = Date.now();
  for (const [k, e] of stoppedPushed) {
    if (now - e.at > 120_000) stoppedPushed.delete(k);
    else if (e.user === u) { send({ t: 'gcall_stop', call: e.call, reason: e.reason }); stoppedPushed.delete(k); }
  }
});

/** Ring these members (not the ones already in it, ringing, busy elsewhere or not reachable). Who was rung. */
function ring(c: GCall, from: number, users: number[]): number[] {
  const rung: number[] = [];
  const avatarAt = (viewer: number) => (one(`SELECT ${photoSql(viewer)} AS at FROM users WHERE id = ?`, from)?.at as string | null | undefined) ?? null;
  for (const u of users) {
    if (c.joined.has(u) || c.ringing.has(u) || inGroup.has(u) || inDirectCall(u) || suspension(u)) continue;
    if (!c.everyone.has(u)) c.everyone.set(u, { secs: 0, joined: false, declined: false });
    // No device open now: an iPhone with the app closed is rung by VoIP push (CallKit); anyone else sees the missed call
    // in the chat (and can still join from there).
    const byPush = !reachable(u) && canPushRing(u);
    if (!reachable(u) && !byPush) continue;
    const t = setTimeout(() => { stopRinging(c, u, 'timeout'); tellAll(c); checkLonely(c); }, ringMs()); t.unref?.();
    c.ringing.set(u, t);
    const title = titleOf(c.circle), who = nameOf(from);
    const r = { t: 'gcall_ring', call: c.id, circle: c.circle, title, ...lookOf(c.circle), from: { id: from, name: who, avatarAt: avatarAt(u) }, ring_ms: ringMs() };
    c.rings.set(u, { ...r, at: Date.now() });
    toUser(u, r);
    if (byPush) {
      c.pushed.add(u);
      // `group: true` tells the phone to answer through /groupcalls; `name` is what CallKit shows ("Weekend trip").
      void pushRing(u, { call: c.id, circle: c.circle, group: true, name: title || who, caller_name: who, from_id: from })
        .then(n => { if (!n && c.ringing.has(u) && !reachable(u)) { stopRinging(c, u, 'offline'); tellAll(c); checkLonely(c); } })
        .catch(() => {});
    }
    rung.push(u);
  }
  return rung;
}

/** Only the starter is in and nobody is being rung any more: nobody answered. */
function checkLonely(c: GCall) {
  if (calls.get(c.id) !== c) return;
  const others = [...c.everyone.entries()].some(([u, e]) => e.joined && u !== c.starter);
  if (!others && !c.ringing.size) end(c, 'no_answer');
}

function end(c: GCall, reason: string) {
  if (calls.get(c.id) !== c) return;
  calls.delete(c.id);
  if (byCircle.get(c.circle) === c) byCircle.delete(c.circle);
  clearTimeout(c.lonely);
  for (const u of [...c.ringing.keys()]) stopRinging(c, u, 'ended');
  const now = Date.now();
  for (const [u, p] of c.joined) {
    const e = c.everyone.get(u); if (e) e.secs += Math.round((now - p.at) / 1000);
    if (inGroup.get(u) === c) inGroup.delete(u);
    toUser(u, { t: 'gcall_end', call: c.id, reason });
  }
  c.joined.clear();
  record(c, now);
  count(`gcall_end_${reason}`);
}

/** The chat line and everyone's call log. */
function record(c: GCall, now: number) {
  const talked = [...c.everyone.entries()].filter(([u, e]) => e.joined && u !== c.starter).length;
  try {
    for (const [u, e] of c.everyone) {
      const outcome = e.joined ? 'answered' : e.declined ? 'declined' : 'missed';
      run('INSERT INTO call_log (circle_id, caller_id, callee_id, outcome, secs) VALUES (?, ?, ?, ?, ?)', c.circle, c.starter, u, u === c.starter ? (talked ? 'answered' : 'missed') : outcome, e.secs);
    }
  } catch (e) { console.error('[gcalls log]', e); }
  try {
    systemMessage(c.circle, talked ? 'groupCallEnded' : 'groupCallMissed', { caller: c.starter, secs: Math.max(0, Math.round((now - c.startedAt) / 1000)), n: talked + 1 });
  } catch (e) { console.error('[gcalls record]', e); }
}

function leave(c: GCall, u: number, reason = 'left') {
  const p = c.joined.get(u);
  if (!p) return;
  c.joined.delete(u);
  if (inGroup.get(u) === c) inGroup.delete(u);
  const e = c.everyone.get(u); if (e) e.secs += Math.round((Date.now() - p.at) / 1000);
  toUser(u, { t: 'gcall_end', call: c.id, reason });
  if (!c.joined.size) return end(c, 'ended');
  tellAll(c);
}

type Fail = { error: string; status: number };
const fail = (error: string, status = 409): Fail => ({ error, status });

function enter(c: GCall, u: number) {
  stopRinging(c, u, 'answered');
  c.joined.set(u, { at: Date.now(), seen: Date.now(), muted: false });
  inGroup.set(u, c);
  const e = c.everyone.get(u) ?? { secs: 0, joined: false, declined: false };
  e.joined = true; e.declined = false; c.everyone.set(u, e);
  rememberCall(c.id, [u]);
  return { call: stateOf(c, u), key: c.key, mode: c.mode, agora: c.mode === 'agora' ? agoraPass(c.id, u) : null };
}

/** Start a call in a group or family chat, or join the one already going on there. */
export function startGroupCall(u: number, circle: number, id: string) {
  if (!CALL_ID.test(id) || !Number.isInteger(circle)) return fail('invalid_request', 400);
  const kind = kindOf(circle);
  if (!kind || !membership(circle, u)) return fail('not_found', 404);
  if (kind === 'direct') return fail('not_a_group');
  if (maintenanceNow()) return fail('maintenance', 503);
  if (isFrozen(circle)) return fail('frozen');
  const going = byCircle.get(circle);
  if (going) return joinGroupCall(u, going.id);
  if (inGroup.has(u) || inDirectCall(u)) return fail('in_call');
  if (calls.has(id)) return fail('invalid_request', 400);
  const c: GCall = { id, circle, starter: u, mode: agoraForCalls() ? 'agora' : 'mesh', startedAt: Date.now(), key: randomBytes(16).toString('hex'), joined: new Map(), ringing: new Map(), everyone: new Map(), rings: new Map(), pushed: new Set() };
  calls.set(id, c); byCircle.set(circle, c);
  const out = enter(c, u);
  ring(c, u, membersOf(circle).filter(x => x !== u));
  count('gcall_start');
  out.call = stateOf(c, u);
  tellAll(c);
  if (!c.ringing.size) { c.lonely = setTimeout(() => checkLonely(c), ringMs()); c.lonely.unref?.(); }   // nobody could be rung: wait as long as a ring, for someone to join from the chat
  return out;
}

export function joinGroupCall(u: number, id: string) {
  const c = calls.get(id);
  if (!c || !membership(c.circle, u)) return fail('not_found', 404);
  if (c.joined.has(u)) { c.joined.get(u)!.seen = Date.now(); return { call: stateOf(c, u), key: c.key, mode: c.mode, agora: c.mode === 'agora' ? agoraPass(c.id, u) : null }; }
  if (inGroup.has(u) || inDirectCall(u)) return fail('in_call');
  if (c.joined.size >= maxOf(c)) return fail('call_full');
  if (isFrozen(c.circle)) return fail('frozen');
  const out = enter(c, u);
  tellAll(c);
  return out;
}

export function leaveGroupCall(u: number, id: string) {
  const c = calls.get(id);
  if (c) leave(c, u);
  return { ok: true };
}

export function declineGroupCall(u: number, id: string) {
  const c = calls.get(id);
  if (!c || !c.ringing.has(u)) return { ok: true };
  const e = c.everyone.get(u); if (e) e.declined = true;
  stopRinging(c, u, 'declined');
  tellAll(c);
  checkLonely(c);
  return { ok: true };
}

/** Someone in the call rings more members of the chat ("Add participant"). */
export function ringMore(u: number, id: string, users: unknown) {
  const c = calls.get(id);
  if (!c || !c.joined.has(u)) return fail('not_found', 404);
  if (!Array.isArray(users) || users.length > 64 || !users.every(x => Number.isInteger(x))) return fail('invalid_request', 400);
  const members = new Set(membersOf(c.circle));
  const room = maxOf(c) - c.joined.size - c.ringing.size;
  const rung = ring(c, u, (users as number[]).filter(x => members.has(x) && x !== u).slice(0, Math.max(0, room)));
  clearTimeout(c.lonely);
  tellAll(c);
  return { rung };
}

/** A joined device is still there (and whether its microphone is off). */
export function beat(u: number, id: string, muted: unknown) {
  const c = calls.get(id);
  const p = c?.joined.get(u);
  if (!c || !p) return fail('not_found', 404);
  p.seen = Date.now();
  if (typeof muted === 'boolean' && muted !== p.muted) { p.muted = muted; tellAll(c); }
  return { call: stateOf(c, u) };
}

/** The call going on in this chat, for its "Join" button (members only). */
export function activeIn(u: number, circle: number) {
  const c = byCircle.get(circle);
  if (!c || !membership(circle, u)) return null;
  return stateOf(c, u);
}

/** A fresh Agora token for someone in the call (they ask before theirs runs out). */
export function renewPass(u: number, id: string) {
  const c = calls.get(id);
  if (!c || !c.joined.has(u) || c.mode !== 'agora') return null;
  return agoraPass(c.id, u);
}

const SIG_KINDS = new Set(['offer', 'answer', 'ice', 'restart']);
/** Mesh calls: one person's set-up message (offer, answer, ICE candidate, restart) to another person in the same call. */
export function relaySignal(u: number, id: string, to: unknown, sig: unknown) {
  const c = calls.get(id);
  if (!c || !c.joined.has(u)) return fail('not_found', 404);
  if (c.mode !== 'mesh') return fail('not_mesh');
  if (typeof to !== 'number' || !c.joined.has(to) || to === u) return fail('not_in_call', 404);
  if (!sig || typeof sig !== 'object' || !SIG_KINDS.has(String((sig as { kind?: unknown }).kind))) return fail('invalid_request', 400);
  if (JSON.stringify(sig).length > 64_000) return fail('invalid_request', 400);
  c.joined.get(u)!.seen = Date.now();
  toUser(to, { t: 'gcall_sig', call: c.id, from: u, sig });
  return { ok: true };
}

/** Take out the people whose device stopped saying it is there (closed tab, lost network). Run every few seconds. */
export function sweepGroupCalls(now = Date.now()) {
  for (const c of [...calls.values()]) for (const [u, p] of [...c.joined]) if (now - p.seen > staleMs()) leave(c, u, 'lost');
}
const sweeper = setInterval(() => sweepGroupCalls(), 5000); sweeper.unref?.();

/** Someone left the chat or was removed: they leave its call too. */
export function droppedFromCircle(circle: number, u: number) {
  const c = byCircle.get(circle);
  if (!c) return;
  stopRinging(c, u, 'ended');
  leave(c, u, 'removed');
}

/** Tests: forget every call. */
export function resetGroupCalls() {
  for (const c of calls.values()) { clearTimeout(c.lonely); for (const t of c.ringing.values()) clearTimeout(t); }
  calls.clear(); byCircle.clear(); inGroup.clear(); stoppedPushed.clear();
}
