// Voice calls (trial): the signalling relay. See docs/superpowers/specs/2026-11-19-calls-design.md.
// The server never touches the voice: it passes the two browsers' set-up messages (offer, answer, ICE candidates), enforces who may call whom,
// times the ringing out, and writes one line in the chat. Call state lives in memory on THIS node: a call that is not finished when the process
// restarts is simply lost (both pages see their socket drop and hang up).
import { photoSql } from './audience.ts';
import { all, one, run } from '../db.ts';
import { isFrozen, limited, membership, systemMessage } from './helpers.ts';
import { suspension } from './admin.ts';
import { maintenanceNow } from './announce.ts';
import { count } from '../metrics.ts';
import { rememberCall } from './callQuality.ts';
import { pushToUser } from '../push.ts';
import { isVisible } from '../live.ts';
import { moreWords } from './texts.ts';
import { actToken, avatarPath } from './pushActions.ts';

export type Sink = (event: unknown) => void;
interface Call {
  id: string; circle: number; caller: number; callee: number; callerSink: Sink; calleeSink?: Sink;
  state: 'ringing' | 'active'; answeredAt?: number; timer?: ReturnType<typeof setTimeout>;
  held: unknown[];              // the caller's candidates that came before the answer
  sent: { caller: number; callee: number };
  /** When the recent ICE restart frames were relayed (call_reoffer / call_reanswer / call_restart): at most 20 a minute. */
  restarts: number[];
  /** Rung by VoIP push (their app was closed): the incoming call waits here for their phone to connect. */
  pushed?: boolean; incoming?: unknown; ringEnds?: number;
  /** No device of the callee is there yet (WhatsApp's "Calling…"): the call waits, and rings the moment one connects. */
  waiting?: boolean;
}

// Is this socket or device really there right now? A phone that went to the background still looks connected for a
// while (call-poll.ts says when it is not); a call to someone whose phones are all away rings them by VoIP push instead.
let isLive: (s: Sink) => boolean = () => true;
export const setLiveCheck = (f: ((s: Sink) => boolean) | null) => { isLive = f ?? (() => true); };
// Ringing a closed iPhone (lib/voip.ts), swappable for tests.
type PushRinger = { can: (userId: number) => boolean; ring: (userId: number, payload: Record<string, unknown>) => Promise<number>;
  /** The ring is over (answered, declined, cancelled, timed out): a closed Android phone stops ringing. */ stop?: (userId: number, payload: Record<string, unknown>) => void };
let pushRinger: PushRinger | null = null;
export const setPushRinger = (r: PushRinger | null) => { pushRinger = r; };
/** Can this person be rung on a closed iPhone (group calls use it too)? */
export const canPushRing = (userId: number) => !!pushRinger?.can(userId);
/** Ring a closed iPhone by VoIP push; how many pushes Apple took. */
export const pushRing = (userId: number, payload: Record<string, unknown>) => pushRinger ? pushRinger.ring(userId, payload) : Promise.resolve(0);
// A device that has just started listening (group calls give a phone woken by a push the call it was woken for).
let onAttach: ((userId: number, send: (e: unknown) => void) => void) | null = null;
export const setOnAttach = (f: typeof onAttach) => { onAttach = f; };
// Calls that ended while their callee's phone was still waking from a push: told to it when it connects, so its
// CallKit screen stops ringing (a VoIP push may not be used to cancel).
const endedPushed = new Map<string, { callee: number; reason: string; at: number }>();
const MAX_SDP = 16 * 1024, MAX_CANDIDATE = 2 * 1024, MAX_CANDIDATES = 80;
const OFFERS = { max: 10, windowMs: 10 * 60_000 };
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const ringMs = () => Math.max(100, Number(process.env.THIKRA_CALL_RING_MS) || 45_000);

const conns = new Map<number, Set<Sink>>();   // person -> their open sockets on this node
const calls = new Map<string, Call>();
const inCall = new Map<number, Call>();       // person -> the call they are in or being rung for

// Group calls (lib/groupCalls.ts) ring through the same devices; a person in one counts as busy here, and the other way round.
let groupBusy: (userId: number) => boolean = () => false;
export const setGroupBusy = (f: ((userId: number) => boolean) | null) => { groupBusy = f ?? (() => false); };
/** Is this person in a one-to-one call, or being rung for one? */
export const inDirectCall = (userId: number) => inCall.has(userId);
/** Send an event to every device of this person that is waiting for calls; how many got it. */
export function toUser(userId: number, e: unknown): number {
  const set = conns.get(userId);
  for (const s of set ?? []) deliver(s, e);
  return set?.size ?? 0;
}
/** A device of this person that had gone quiet (a closed app, a phone woken by a call's push) asks again: a call
 *  waiting for them is with them now, so the caller sees "Ringing…". */
export function deviceBack(userId: number) {
  for (const c of calls.values()) {
    if (c.callee === userId && c.state === 'ringing' && c.waiting) { c.waiting = false; deliver(c.callerSink, { t: 'call_ringing', call: c.id }); }
  }
}
/** Is any device of this person really there now (not a phone gone to the background)? */
export const reachable = (userId: number) => [...(conns.get(userId) ?? [])].some(s => isLive(s));

const deliver = (sink: Sink | undefined, e: unknown) => { try { sink?.(e); } catch { /* a dead socket must not stop the other side */ } };
const nameOf = (id: number) => (one('SELECT name FROM users WHERE id = ?', id)?.name as string | undefined) ?? '';

/** Register a person's socket. The returned function runs when it closes: a call that depended on this socket ends (the page was closed mid-call). */
export function attachCalls(userId: number, sink: Sink): () => void {
  let set = conns.get(userId);
  if (!set) conns.set(userId, (set = new Set()));
  set.add(sink);
  // A phone that has just woken from a call's push: give it the call (or tell it the call is already over).
  for (const c of calls.values()) {
    if (c.callee !== userId || c.state !== 'ringing' || !c.incoming) continue;
    deliver(sink, { ...(c.incoming as object), ring_ms: Math.max(1000, (c.ringEnds ?? Date.now()) - Date.now()) });
    // A call that was waiting for them: it rings now, and the caller sees "Ringing…" instead of "Calling…".
    if (c.waiting) { c.waiting = false; deliver(c.callerSink, { t: 'call_ringing', call: c.id }); }
  }
  const now = Date.now();
  for (const [id, e] of endedPushed) {
    if (now - e.at > 120_000) endedPushed.delete(id);
    else if (e.callee === userId) deliver(sink, { t: 'call_end', call: id, reason: e.reason });
  }
  try { onAttach?.(userId, e => deliver(sink, e)); } catch (e) { console.error('[calls attach]', e); }
  return () => {
    set!.delete(sink); if (!set!.size) conns.delete(userId);
    for (const c of [...calls.values()]) {
      if (c.callerSink === sink) end(c, c.state === 'ringing' ? 'cancelled' : 'lost');
      else if (c.calleeSink === sink) end(c, 'lost');
      // Their last device went away while it rang: the call goes back to waiting ("Calling…") until one returns or it times out.
      else if (c.state === 'ringing' && c.callee === userId && !conns.has(userId) && !c.pushed && !c.waiting) { c.waiting = true; deliver(c.callerSink, { t: 'call_waiting', call: c.id }); }
    }
  };
}

/** Call ids that are over, or that their caller ended before the offer reached us (a slow request, a phone that gave up):
 *  a late offer for one of them must not ring anybody. Kept two minutes, per caller. */
const gone = new Map<string, { user: number; until: number }>();
const GONE_MS = 120_000;
function markGone(id: string, user: number) {
  const now = Date.now();
  if (gone.size > 5000) for (const [k, v] of gone) if (v.until < now) gone.delete(k);
  gone.set(id, { user, until: now + GONE_MS });
}
const isGone = (id: string, user: number) => { const g = gone.get(id); return !!g && g.user === user && g.until > Date.now(); };

function end(c: Call, reason: string) {
  if (calls.get(c.id) !== c) return;
  calls.delete(c.id);
  markGone(c.id, c.caller);
  clearTimeout(c.timer);
  if (inCall.get(c.caller) === c) inCall.delete(c.caller);
  if (inCall.get(c.callee) === c) inCall.delete(c.callee);
  const e = { t: 'call_end', call: c.id, reason };
  if (c.pushed) { endedPushed.set(c.id, { callee: c.callee, reason, at: Date.now() }); try { pushRinger?.stop?.(c.callee, { call: c.id, circle: c.circle, reason }); } catch { /* best effort */ } }
  deliver(c.callerSink, e);
  if (c.calleeSink) deliver(c.calleeSink, e); else for (const s of conns.get(c.callee) ?? []) deliver(s, e);
  record(c, reason);
  count(`call_end_${reason}`);
}
/** The one line in the chat. A refused call (blocked, frozen…) leaves none. */
function record(c: Pick<Call, 'circle' | 'caller' | 'callee' | 'answeredAt'>, reason: string) {
  try {
    // The call log, for the Calls tab (who called whom, how it ended, how long): kept for every call that rang.
    const outcome = c.answeredAt ? 'answered' : reason === 'declined' ? 'declined' : ['cancelled', 'timeout', 'busy', 'offline'].includes(reason) ? 'missed' : null;
    if (outcome) run('INSERT INTO call_log (circle_id, caller_id, callee_id, outcome, secs) VALUES (?, ?, ?, ?, ?)', c.circle, c.caller, c.callee, outcome,
      c.answeredAt ? Math.max(0, Math.round((Date.now() - c.answeredAt) / 1000)) : 0);
  } catch (e) { console.error('[calls log]', e); }
  try {
    // `caller`: who rang, so each side reads its own words, as in WhatsApp ("Voice call · No answer" for the caller,
    // "Missed voice call" for the one called); `name` stays for apps from before.
    if (c.answeredAt) return void systemMessage(c.circle, 'callEnded', { secs: Math.max(0, Math.round((Date.now() - c.answeredAt) / 1000)), caller: c.caller });
    if (reason === 'declined') return void systemMessage(c.circle, 'callDeclined', { name: nameOf(c.callee), caller: c.caller });
    if (['cancelled', 'timeout', 'busy', 'offline'].includes(reason)) {
      systemMessage(c.circle, 'callMissed', { name: nameOf(c.caller), caller: c.caller });
      missedCallPush(c.circle, c.caller, c.callee);
    }
  } catch (e) { console.error('[calls record]', e); }
}

export async function callFrame(userId: number, sink: Sink, f: any): Promise<void> {
  const id = typeof f?.call === 'string' && ID.test(f.call) ? f.call : null;
  switch (f?.t) {
    case 'call_offer': return offer(userId, sink, id, f).catch(e => {
      console.error('[calls offer]', e);
      deliver(sink, { t: 'call_end', call: id, reason: 'bad_request' });
    });
    case 'call_answer': {
      const c = id ? calls.get(id) : undefined;
      if (c && c.callee === userId && c.state === 'active' && sink !== c.calleeSink) return deliver(sink, { t: 'call_taken', call: c.id });   // a slower tab that answered at the same moment
      if (!c || c.callee !== userId || c.state !== 'ringing' || typeof f.sdp !== 'string' || !f.sdp || f.sdp.length > MAX_SDP) return;
      clearTimeout(c.timer);
      c.state = 'active'; c.answeredAt = Date.now(); c.calleeSink = sink;
      deliver(c.callerSink, { t: 'call_answer', call: c.id, sdp: f.sdp });
      for (const s of conns.get(c.callee) ?? []) if (s !== sink) deliver(s, { t: 'call_taken', call: c.id });
      for (const cand of c.held.splice(0)) deliver(sink, { t: 'call_ice', call: c.id, candidate: cand });
      return;
    }
    case 'call_ice': {
      const c = id ? calls.get(id) : undefined;
      if (!c || (userId !== c.caller && userId !== c.callee)) return;
      const cand = f.candidate;
      if (cand !== null && (typeof cand !== 'object' || JSON.stringify(cand).length > MAX_CANDIDATE)) return;
      const side = userId === c.caller ? 'caller' : 'callee';
      if (side === 'callee' && sink !== c.calleeSink) return;      // only the tab that answered
      if (side === 'caller' && sink !== c.callerSink) return;
      if (++c.sent[side] > MAX_CANDIDATES) return;
      if (side === 'caller') {
        if (c.state === 'ringing') { c.held.push(cand); return; }
        return deliver(c.calleeSink, { t: 'call_ice', call: c.id, candidate: cand });
      }
      return deliver(c.callerSink, { t: 'call_ice', call: c.id, candidate: cand });
    }
    // Reconnecting an answered call (network changed, ICE failed): the caller sends a new offer made with an ICE restart
    // (call_reoffer), the callee answers it (call_reanswer); the callee asks for one with call_restart. Only the two
    // devices that hold the call, only while it is going on. Candidates may start again from zero.
    case 'call_reoffer': case 'call_reanswer': case 'call_restart': {
      const c = id ? calls.get(id) : undefined;
      if (!c || c.state !== 'active' || (userId !== c.caller && userId !== c.callee)) return;
      const side = userId === c.caller ? 'caller' : 'callee';
      if (sink !== (side === 'caller' ? c.callerSink : c.calleeSink)) return;
      if (f.t !== 'call_restart' && (typeof f.sdp !== 'string' || !f.sdp || f.sdp.length > MAX_SDP)) return;
      const now = Date.now();
      c.restarts = c.restarts.filter(t => now - t < 60_000);
      if (c.restarts.length >= 20) return;   // a loop, not a network (a long call may reconnect many times, just not in one minute)
      c.restarts.push(now);
      if (f.t !== 'call_restart') c.sent = { caller: 0, callee: 0 };
      count(f.t);
      const to = side === 'caller' ? c.calleeSink : c.callerSink;
      return deliver(to!, f.t === 'call_restart' ? { t: 'call_restart', call: c.id } : { t: f.t, call: c.id, sdp: f.sdp });
    }
    case 'call_end': {
      const c = id ? calls.get(id) : undefined;
      if (!c && id) { markGone(id, userId); return; }   // ended before its offer arrived: the late offer is dropped (see offer)
      if (!c || (userId !== c.caller && userId !== c.callee)) return;
      if (c.state === 'ringing') return end(c, userId === c.caller ? 'cancelled' : 'declined');
      if (sink !== c.callerSink && sink !== c.calleeSink) return;   // a tab that did not take the call cannot end it
      return end(c, f.reason === 'failed' ? 'failed' : 'ended');
    }
  }
}

async function offer(userId: number, sink: Sink, id: string | null, f: any) {
  const refuse = (reason: string) => deliver(sink, { t: 'call_end', call: typeof f?.call === 'string' ? f.call.slice(0, 64) : null, reason });
  const circle = Number(f.circle);
  // The same offer sent again by its caller (a retry after a slow answer): not an error, they are told where the call stands.
  const again = () => { const c = id ? calls.get(id) : undefined; if (!c || c.caller !== userId) return false; if (c.state === 'ringing') deliver(sink, { t: c.waiting ? 'call_waiting' : 'call_ringing', call: c.id }); return true; };
  if (again()) return;
  if (id && isGone(id, userId)) return refuse('cancelled');   // the caller already hung up on this call
  if (!id || !Number.isInteger(circle) || typeof f.sdp !== 'string' || !f.sdp || f.sdp.length > MAX_SDP || calls.has(id)) return refuse('bad_request');
  const chat = one("SELECT kind FROM circles WHERE id = ? AND deleted_at IS NULL", circle);
  const other = chat?.kind === 'direct' && membership(circle, userId)
    ? one('SELECT user_id FROM circle_members WHERE circle_id = ? AND user_id != ?', circle, userId)?.user_id as number | undefined : undefined;
  if (!other) return refuse('not_allowed');
  if (maintenanceNow()) return refuse('maintenance');
  if (isFrozen(circle)) return refuse('frozen');
  if (one('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', userId, other, other, userId)) return refuse('blocked');
  if (await limited(`call:${userId}`, OFFERS.max, OFFERS.windowMs)) return refuse('rate_limited');
  if (inCall.has(userId) || groupBusy(userId)) return refuse('in_call');
  if (again()) return;   // the same offer arrived twice and the other copy got through while we waited for the limiter
  if (isGone(id, userId)) return refuse('cancelled');   // hung up while we waited
  if (calls.has(id)) return refuse('bad_request');   // the id was taken while we waited for the limiter
  const missed = (reason: string) => { refuse(reason); record({ circle, caller: userId, callee: other }, reason); count(`call_end_${reason}`); };
  const ringing = [...(conns.get(other) ?? [])];
  if (suspension(other)) return missed('offline');
  // Nobody there right now: an iPhone with the app closed is woken by a VoIP push and rings through CallKit.
  const byPush = !ringing.some(s => isLive(s)) && !!pushRinger?.can(other);
  // As WhatsApp: "Ringing…" only once a device of theirs really has the call. One that is on now rings at once; a closed
  // iPhone woken by the push says so when it asks the server (deviceBack below), which it can only do with internet. Until
  // then the call waits ("Calling…") for the ring time, and otherwise ends as a missed call. (Apple accepts a push even
  // for a phone that is off or offline, so that alone never meant it rang.)
  const waiting = !ringing.some(s => isLive(s));
  if (inCall.has(other) || groupBusy(other)) return missed('busy');
  const c: Call = { id, circle, caller: userId, callee: other, callerSink: sink, state: 'ringing', held: [], sent: { caller: 0, callee: 0 }, restarts: [] };
  rememberCall(id, [userId, other]);
  calls.set(id, c); inCall.set(userId, c); inCall.set(other, c);
  const ms = ringMs();
  c.timer = setTimeout(() => end(c, 'timeout'), ms); c.timer.unref?.();
  count('call_offer');
  const inc = { t: 'call_incoming', call: id, circle, from: { id: userId, name: nameOf(userId), avatarAt: (one(`SELECT ${photoSql(other)} AS at FROM users WHERE id = ?`, userId)?.at as string | null | undefined) ?? null }, sdp: f.sdp, ring_ms: ms };
  // Kept for a device that connects while it rings (a woken iPhone, a page opened, a phone back online).
  c.incoming = inc; c.ringEnds = Date.now() + ms;
  for (const s of ringing) deliver(s, inc);
  // The caller is told which it is: "Ringing…" (a device of theirs has it) or "Calling…" (waiting for one).
  c.waiting = waiting;
  deliver(sink, { t: waiting ? 'call_waiting' : 'call_ringing', call: id });
  if (byPush) {
    c.pushed = true;
    const from = (inc as { from: Record<string, unknown> }).from;
    void pushRinger!.ring(other, { call: id, circle, from_id: from.id, name: from.name, avatar_at: from.avatarAt })
      .then(n => {
        // Apple took nothing: no phone rings, so the call waits ("Calling…") like any other until a device connects.
        if (!n && calls.get(id) === c && !c.calleeSink && !(conns.get(other)?.size) && !c.waiting) { c.pushed = false; c.waiting = true; deliver(c.callerSink, { t: 'call_waiting', call: id }); }
      })
      .catch(() => {});
  }
}

/** STUN, and TURN with short-lived credentials when configured: lib/callProvider.ts (Cloudflare TURN, or a self-hosted relay). */
export { staticIce as iceServers } from './callProvider.ts';

/** SQLite's "2026-12-21 10:00:00" (UTC) as ISO with its Z, so no app reads it as local time. */
const utcIso = (v: unknown) => `${String(v).replace(' ', 'T')}Z`;

/** My calls, newest first, for the Calls tab: with whom, which way, how it ended, when and for how long. */
export function callHistory(me: number, limit = 100) {
  // A group call (lib/groupCalls.ts) leaves one row per person rung or in it, all with the starter as caller: each person
  // reads only their own row (callee = me), shown with the group's name.
  return all(`SELECT l.id, l.circle_id AS circleId, l.caller_id AS caller, l.callee_id AS callee, l.outcome, l.secs, l.at,
      u.id AS peerId, u.name AS peerName, ${photoSql(me, 'u')} AS peerAvatarAt, k.kind AS kind, k.name AS groupName, k.photo_media_id AS groupPhoto
    FROM call_log l JOIN users u ON u.id = CASE WHEN l.caller_id = ? THEN l.callee_id ELSE l.caller_id END
    LEFT JOIN circles k ON k.id = l.circle_id
    WHERE CASE WHEN k.kind IS NOT NULL AND k.kind != 'direct' THEN l.callee_id = ? ELSE (l.caller_id = ? OR l.callee_id = ?) END
    ORDER BY l.at DESC, l.id DESC LIMIT ?`, me, me, me, me, Math.min(500, limit))
    .map(r => ({ id: r.id as number, circleId: (r.circleId as number | null) ?? null, peer: { id: r.peerId as number, name: r.peerName as string, avatarAt: (r.peerAvatarAt as string | null) ?? null },
      direction: r.caller === me ? 'out' : 'in', outcome: r.outcome as string, secs: r.secs as number, at: utcIso(r.at),
      ...(r.kind && r.kind !== 'direct' ? { group: { name: r.groupName as string, kind: r.kind as string, photo: (r.groupPhoto as number | null) ?? null } } : {}) }));
}

/** Who is in a call that is ringing or going on (for the Agora audio token, lib/agora.ts); null when there is no such call. */
export function callParticipants(id: string): { caller: number; callee: number; circle: number; state: 'ringing' | 'active' } | null {
  const c = calls.get(id);
  return c ? { caller: c.caller, callee: c.callee, circle: c.circle, state: c.state } : null;
}

/**
 * "📞 Missed voice call" from the caller, as WhatsApp shows it on the lock screen (the chat line itself is a system message,
 * which wakes nobody). Not when the app is on screen, where the chat already shows it, and not with "show previews" off,
 * which gets only the caller-less words.
 */
function missedCallPush(circle: number, caller: number, callee: number) {
  if (isVisible(callee)) return;
  const u = one('SELECT lang, push_preview FROM users WHERE id = ?', callee);
  const who = one('SELECT name, avatar_hash FROM users WHERE id = ?', caller);
  if (!u || !who) return;
  const line = moreWords(u.lang).missedCall;
  const open = u.push_preview === 1 && !one('SELECT 1 FROM chat_prefs WHERE user_id = ? AND circle_id = ? AND locked = 1', callee, circle);
  const seq = Number(one('SELECT COALESCE(MAX(seq), 0) AS s FROM messages WHERE circle_id = ?', circle)!.s);
  void pushToUser(callee, {
    title: open ? String(who.name) : 'Tamtim', body: line, circle, tag: `circle-${circle}`, category: 'call', kind: 'missed_call',
    act: actToken(callee, circle, seq), chatName: open ? String(who.name) : undefined, isGroup: false,
    ...(open ? { senderId: caller, senderName: String(who.name), preview: line, ...(who.avatar_hash ? { avatar: avatarPath(callee, caller) } : {}) } : {}),
  }).catch(e => console.error('[push]', e));
}

/** Android's call notification is on the phone (the app closed, so no JavaScript asks the server): a call that was waiting
 *  for this person rings now, and the caller sees "Ringing…" instead of "Calling…", as WhatsApp does. */
export function ringingFromNotification(userId: number, circle: number, callId?: string): boolean {
  for (const c of calls.values()) {
    if (c.callee === userId && c.circle === circle && c.state === 'ringing' && (!callId || c.id === callId)) {
      if (c.waiting) { c.waiting = false; deliver(c.callerSink, { t: 'call_ringing', call: c.id }); }
      return true;
    }
  }
  return false;
}
/**
 * "Decline" pressed on a call notification of a closed phone (POST /api/push/act/decline, the notification's signed token):
 * the call to this person in this chat that is still ringing ends as declined, as if the app had said so.
 */
export function declineFromNotification(userId: number, circle: number, callId?: string): boolean {
  for (const c of calls.values()) {
    if (c.callee === userId && c.circle === circle && c.state === 'ringing' && (!callId || c.id === callId)) { end(c, 'declined'); return true; }
  }
  return false;
}
