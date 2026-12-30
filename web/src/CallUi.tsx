// Voice calls, the browser side: signalling over plain HTTP (callSignal.ts; tamtim.com refuses WebSockets), one RTCPeerConnection, the call window.
// The voice goes through Agora when both sides support it (agoraCall.ts: agreed inside the offer and answer, encrypted with a
// key only the two devices hold); otherwise straight between the two devices (WebRTC, DTLS-SRTP). Our server only relays the set-up messages.
// Design and limits: docs/superpowers/specs/2026-11-19-calls-design.md. Rings only while this page is open.
//
// The window works as WhatsApp Web's: a small dark card that floats over the app and can be dragged anywhere, with the
// person's face, the state ("Calling…", "Ringing…", the timer) and one row of controls; the corner button opens it large,
// with reactions. Before the browser's own microphone question, a dimmed screen points at it ("Allow microphone").
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { api } from './api';
import { setLiveSignedIn } from './live';
import { calls } from './callSignal';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { PersonAvatar } from './Groups';
import { EmojiTab } from './EmojiTab';
import * as sound from './callSounds';
import { agoraIn, agoraOn, joinAgora, newAgoraKey, preloadAgora, withAgora, type AgoraJoin, type AgoraSession } from './agoraCall';
import { clock, endKey, micWithin, gradeQuality, readPath, readQuality, safetyCode, voiceSdp, type CallPath, type Quality, type StatsMark } from './calls';

type Phase = 'idle' | 'incoming' | 'calling' | 'connecting' | 'active' | 'ended';
type Peer = { id: number; avatarAt?: string | null } | null;
interface Ui {
  phase: Phase; call: string; circle: number; name: string; answered: boolean;
  /** The other person, for their face. */ peer?: Peer;
  /** The offer has gone out: the other side is ringing. */ rung?: boolean;
  /** Why the call ended (phase 'ended'); `ok` when it simply ended after talking. */ note?: string; ok?: boolean;
  /** The connection dropped (network changed) and is being restored with an ICE restart. */ reconnecting?: boolean;
}
const IDLE: Ui = { phase: 'idle', call: '', circle: 0, name: '', answered: false };
interface Ctx { start(circle: number, name: string, peer?: Peer): void; busy: boolean }
const CallCtx = createContext<Ctx>({ start: () => {}, busy: false });
export const useCalls = () => useContext(CallCtx);

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');
/** The quick reactions of the large window, as WhatsApp's. */
const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface Float { id: number; e: string; mine: boolean; x: number }

/** Whether the microphone is already allowed ('granted'), will be asked ('prompt'), refused, or unknown (some browsers do not say; never waits long). */
async function micPermission(): Promise<string> {
  try {
    const q = navigator.permissions.query({ name: 'microphone' as PermissionName }).then(r => r.state as string);
    return await Promise.race([q, new Promise<string>(r => setTimeout(() => r('unknown'), 400))]);
  } catch { return 'unknown'; }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [ui, setUi] = useState<Ui>(IDLE);
  const [muted, setMuted] = useState(false);
  const [secs, setSecs] = useState(0);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [askMic, setAskMic] = useState(false);       // the dimmed "Allow microphone" screen, while the browser asks
  const [floats, setFloats] = useState<Float[]>([]);   // reactions rising over the face
  const uiRef = useRef(ui);
  const put = useCallback((u: Ui) => { uiRef.current = u; setUi(u); }, []);   // the ref moves at once, so a frame in the same tick sees the new state
  const pc = useRef<RTCPeerConnection | null>(null);
  const dc = useRef<RTCDataChannel | null>(null);     // straight between the two browsers: reactions
  const stream = useRef<MediaStream | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const pending = useRef<Array<RTCIceCandidateInit | null>>([]);
  const remoteSet = useRef(false);
  const offerSdp = useRef(''), answerSdp = useRef('');
  const stopRing = useRef<(() => void) | null>(null);
  const turn = useRef(false);
  const mutedRef = useRef(false);
  // Agora (when both sides support it): the key this call's audio is encrypted with, the channel once joined, and whether
  // the audio really goes that way (decided by the answer).
  const agoraKey = useRef('');
  const agora = useRef<AgoraSession | null>(null);
  const agoraJoin = useRef<Promise<AgoraSession | null> | null>(null);
  const agoraStop = useRef<AbortController | null>(null);   // stops a join that is still on its way when the call ends
  const viaAgora = useRef(false);
  const timers = useRef<{ tick?: ReturnType<typeof setInterval>; stats?: ReturnType<typeof setInterval>; statsFirst?: ReturnType<typeof setTimeout>; guard?: ReturnType<typeof setTimeout>; ended?: ReturnType<typeof setTimeout> }>({});
  // This side made the offer (it also makes the ICE-restart offers when the connection drops).
  const isCaller = useRef(false);
  // Reconnecting: whether it is under way, how many restarts were tried, and its timers (gives up after 20 s).
  const reconn = useRef<{ active: boolean; attempts: number; retry?: ReturnType<typeof setTimeout>; giveUp?: ReturnType<typeof setTimeout>; wait?: ReturnType<typeof setTimeout> }>({ active: false, attempts: 0 });
  // For the call report at the end (POST /calls/report): when it was answered and connected, how the media went, reconnections.
  const rep = useRef<{ answeredAt: number; connectedAt: number; snap: CallPath | null; reconnects: number; reconnectsOk: number; reason: string }>({ answeredAt: 0, connectedAt: 0, snap: null, reconnects: 0, reconnectsOk: 0, reason: '' });

  const noteFor = useCallback((reason: string, name: string) => {
    const k = endKey(reason);
    if (k === 'failed' && !turn.current) return t.calls.noTurn;
    return ((t.calls as Record<string, string>)[k] ?? t.calls.ended).replace('{name}', name);
  }, [t]);

  /** Close the media of the current call (connection, microphone, timers, ring). Does not tell the server or change the window. */
  const release = useCallback(() => {
    sendReport();
    const r = reconn.current; clearTimeout(r.retry); clearTimeout(r.giveUp); clearTimeout(r.wait); reconn.current = { active: false, attempts: 0 };
    stopRing.current?.(); stopRing.current = null;
    clearInterval(timers.current.tick); clearInterval(timers.current.stats); clearTimeout(timers.current.statsFirst); clearTimeout(timers.current.guard);
    dc.current = null;
    pc.current?.close(); pc.current = null;
    agora.current?.leave(); agora.current = null;
    agoraStop.current?.abort(); agoraStop.current = null;
    agoraJoin.current?.then(x => x?.leave()).catch(() => {}); agoraJoin.current = null;
    agoraKey.current = ''; viaAgora.current = false;
    stream.current?.getTracks().forEach(x => x.stop()); stream.current = null;
    if (audio.current) audio.current.srcObject = null;
    pending.current = []; remoteSet.current = false; offerSdp.current = ''; answerSdp.current = '';
    setMuted(false); mutedRef.current = false; setSecs(0); setQuality(null); setCode(null); setFloats([]); setAskMic(false);
  }, []);
  /** One report per answered call, read from the last stats: direct or relayed, set-up time, quality, reconnections. */
  function sendReport() {
    const r = rep.current, u = uiRef.current;
    rep.current = { answeredAt: 0, connectedAt: 0, snap: null, reconnects: 0, reconnectsOk: 0, reason: '' };
    if (!r.answeredAt || !u.call) return;
    const now = Date.now();
    const body = {
      call: u.call, group: false, platform: 'web',
      path: viaAgora.current ? 'agora' : r.connectedAt ? (r.snap?.path ?? 'none') : 'none', proto: r.snap?.proto,
      outcome: !r.connectedAt ? 'failed' : r.reason === 'failed' ? 'dropped' : 'ok',
      setupMs: r.connectedAt ? r.connectedAt - r.answeredAt : now - r.answeredAt, secs: r.connectedAt ? Math.round((now - r.connectedAt) / 1000) : 0,
      rttMs: r.snap?.rttMs ?? undefined, jitterMs: r.snap?.jitterMs ?? undefined, lossPct: r.snap?.lossPct ?? undefined,
      relayBytes: r.snap?.relayBytes ?? 0, reconnects: r.reconnects, reconnectsOk: r.reconnectsOk,
    };
    try { void fetch('/api/calls/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', keepalive: true }).catch(() => {}); } catch { /* the page is closing */ }
  }
  const cleanup = useCallback(() => { release(); clearTimeout(timers.current.ended); put(IDLE); }, [release, put]);

  /** The call is over: the window stays a moment and says why (with "Call again" when it did not go through). */
  const endWith = useCallback((note: string, ok = false) => {
    const u = uiRef.current;
    if (u.phase === 'idle') return;
    release();
    put({ ...u, phase: 'ended', note, ok, rung: false, reconnecting: false });   // a call that ended while reconnecting says why it ended
    clearTimeout(timers.current.ended);
    timers.current.ended = setTimeout(() => { if (uiRef.current.phase === 'ended') put(IDLE); }, ok ? 2500 : 12_000);
  }, [release, put]);

  const send = (f: Record<string, unknown> & { t: string }, keepalive = false) => calls.send(f, { keepalive });

  const finish = useCallback((reason: string) => {
    const u = uiRef.current;
    rep.current.reason = reason;
    const k = endKey(reason);
    // A call that only rang here and stopped (they gave up, or it was taken on another device) just goes quiet, as WhatsApp's.
    if (u.phase !== 'incoming' && u.phase !== 'idle' && u.phase !== 'ended') (k === 'busy' || k === 'declined' ? sound.busy : sound.ended)();
    endWith(noteFor(reason, u.name), k === 'ended' && u.answered);
  }, [endWith, noteFor]);

  const hangUp = useCallback((reason?: string) => {
    const u = uiRef.current;
    if (u.phase === 'idle' || u.phase === 'ended') return;
    if (u.phase !== 'incoming') sound.ended();   // declining a ringing call is silent; leaving one is not
    rep.current.reason = reason ?? 'ended';
    send({ t: 'call_end', call: u.call, reason });
    if (reason === 'failed') return endWith(noteFor('failed', u.name));
    cleanup();
  }, [cleanup, endWith, noteFor]);

  async function mic(deviceId?: string, known?: string): Promise<MediaStream | null> {
    if (!navigator.mediaDevices?.getUserMedia) { endWith(t.calls.micUnavailable); return null; }
    const state = known ?? await micPermission();
    if (state === 'denied') { endWith(t.calls.micDenied); return null; }
    if (state === 'prompt') setAskMic(true);
    try { return await micWithin({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } }, state !== 'granted'); }
    catch (e: any) { endWith(e?.name === 'NotFoundError' || e?.name === 'TimeoutError' ? t.calls.micUnavailable : t.calls.micDenied); return null; }
    finally { setAskMic(false); }
  }

  const float = useCallback((e: string, mine: boolean) => {
    const id = Date.now() + Math.random();
    setFloats(f => [...f.slice(-11), { id, e, mine, x: Math.round(Math.random() * 60 - 30) }]);
    setTimeout(() => setFloats(f => f.filter(x => x.id !== id)), 2600);
  }, []);

  const iceConfig = () => api<{ iceServers: RTCIceServer[]; turn: boolean; iceTransportPolicy?: RTCIceTransportPolicy }>('/calls/ice-credentials', { method: 'POST', body: {} }).catch(() => null);
  async function connection(call: string, early?: ReturnType<typeof iceConfig>): Promise<RTCPeerConnection | null> {
    const cfg = await (early ?? iceConfig());
    if (!cfg) { endWith(t.errors.network); return null; }
    turn.current = cfg.turn;
    // Direct first; Cloudflare's TURN relay (UDP, TCP or TLS on 443) only when no direct path works, or always in relay-only mode.
    const p = new RTCPeerConnection({ iceServers: cfg.iceServers, ...(cfg.iceTransportPolicy ? { iceTransportPolicy: cfg.iceTransportPolicy } : {}) });
    // A small channel straight between the two browsers, agreed on both sides (id 0), for reactions. A phone that does not
    // open it simply never sees them; the voice does not depend on it.
    try {
      const ch = p.createDataChannel('tamtim', { negotiated: true, id: 0 });
      ch.onmessage = ev => {
        try { const m = JSON.parse(String(ev.data)); if (m?.t === 'react' && typeof m.e === 'string' && m.e.length <= 16) float(m.e, false); } catch { /* not ours */ }
      };
      dc.current = ch;
    } catch { /* no data channels here */ }
    p.onicecandidate = e => { send({ t: 'call_ice', call, candidate: e.candidate ? e.candidate.toJSON() : null }); };
    // Our own stream around the track: the sender's stream id (msid) can change on an ICE restart, and the browser then moves the
    // track out of e.streams[0], which left the audio element playing an empty stream (silence after the second restart).
    p.ontrack = e => { if (audio.current) { audio.current.srcObject = new MediaStream([e.track]); audio.current.play().catch(() => {}); } };
    p.onconnectionstatechange = () => {
      if (pc.current !== p || viaAgora.current) return;   // over Agora the voice does not depend on this connection (it only carries reactions)
      const st = p.connectionState, live = uiRef.current.phase === 'active';
      clearTimeout(reconn.current.wait);
      if (st === 'connected') { if (reconn.current.active) reconnected(); connected(); }
      // A call that was talking loses its path (Wi-Fi to 4G, a tunnel): restore it with an ICE restart instead of ending it.
      else if (st === 'failed') { if (live) reconnect(); else hangUp('failed'); }
      else if (st === 'disconnected' && live) reconn.current.wait = setTimeout(() => { if (pc.current === p && p.connectionState === 'disconnected') reconnect(); }, 2000);
    };
    pc.current = p;
    return p;
  }

  function connected() {
    clearTimeout(timers.current.guard);
    stopRing.current?.(); stopRing.current = null;
    if (uiRef.current.phase === 'active') return;
    if (!rep.current.connectedAt) rep.current.connectedAt = Date.now();
    sound.connected();
    put({ ...uiRef.current, phase: 'active' });
    const t0 = Date.now();
    timers.current.tick = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    let mark: StatsMark | null = null;
    const readStats = async () => {
      try {
        const st = await pc.current!.getStats();
        const r = readQuality(st.values(), mark); mark = r.next; setQuality(gradeQuality(r));
        const snap = readPath(st.values()); if (snap.path !== 'none' || !rep.current.snap) rep.current.snap = snap;   // a reading after the line dropped keeps the path the call had
      } catch { /* the call may be closing */ }
    };
    if (!viaAgora.current) {
      timers.current.statsFirst = setTimeout(readStats, 500);   // the path is known at once, so even a very short call reports it
      timers.current.stats = setInterval(readStats, 3000);
    }
  }
  /** A connection that has not come up 25 s after the answer is given up on, with the reason shown. */
  /** Join this call's Agora channel with the microphone (sending only after publish). Its events only touch this call. */
  const enterAgora = (call: string, key: string, track: MediaStreamTrack | null, opts?: AgoraJoin) => joinAgora(call, key, track, {
    onRemote: tr => {
      if (uiRef.current.call !== call || !audio.current) return;
      audio.current.srcObject = new MediaStream([tr]); audio.current.play().catch(() => {});
      connected();
    },
    onQuality: q => { if (uiRef.current.call === call && viaAgora.current) setQuality(q); },
    // Only the channel the voice really goes through ends the call: one joined while it rang here and lost before the answer
    // (another device of ours took its place) is simply joined again on answer.
    onFailed: () => { if (uiRef.current.call === call && viaAgora.current && agora.current) { console.warn('[call] Agora connection lost'); hangUp('failed'); } },
  }, opts);
  const stopper = () => { agoraStop.current?.abort(); return (agoraStop.current = new AbortController()).signal; };
  /** The caller joins while it rings (so the voice starts at once on answer); a late join of an ended call leaves again. */
  const preJoin = (call: string, s: MediaStream) => {
    const key = agoraKey.current;
    if (!key) return;
    const j: Promise<AgoraSession | null> = enterAgora(call, key, s.getAudioTracks()[0]!, { signal: stopper() }).then(sess => {
      if (uiRef.current.call !== call || uiRef.current.phase === 'ended' || uiRef.current.phase === 'idle') { sess.leave(); return null; }
      agora.current = sess; sess.setMuted(mutedRef.current);
      if (viaAgora.current) sess.publish().catch(e => { console.warn('[call] Agora could not send', e); hangUp('failed'); });
      return sess;
    }, e => {
      console.warn('[call] Agora could not start', e);
      if (agoraJoin.current === j) agoraJoin.current = null;   // so the answer can join again
      if (viaAgora.current && uiRef.current.call === call) hangUp('failed');
      return null;
    });
    agoraJoin.current = j;
  };
  /** The one called joins while it rings here too, silently: nothing is sent (there is no microphone yet) and nothing is
   *  heard before the answer (`hold`), so answering only has to start the sound. Declined, missed or taken elsewhere: release() leaves. */
  const ringJoin = (call: string, key: string) => {
    agoraJoin.current = enterAgora(call, key, null, { hold: true, signal: stopper() }).then(sess => {
      if (uiRef.current.call !== call || uiRef.current.phase === 'ended' || uiRef.current.phase === 'idle') { sess.leave(); return null; }
      return sess;
    }, () => null);   // it did not work: the answer joins as before
  };
  /** The connection dropped during the call: up to three ICE restarts within 20 s, then the call ends as failed. The caller
   *  makes each restart offer (call_reoffer); the one called asks for it (call_restart), so both never offer at once. */
  function reconnect() {
    const u = uiRef.current, r = reconn.current;
    if (u.phase !== 'active' || viaAgora.current) return;
    if (!r.active) {
      r.active = true; r.attempts = 0; rep.current.reconnects++;
      put({ ...u, reconnecting: true });
      r.giveUp = setTimeout(() => { if (reconn.current.active && uiRef.current.call === u.call) hangUp('failed'); }, 20_000);
    }
    if (r.attempts >= 3) return;
    r.attempts++;
    if (isCaller.current) void restartOffer(); else send({ t: 'call_restart', call: u.call });
    clearTimeout(r.retry);
    r.retry = setTimeout(() => { if (reconn.current.active) reconnect(); }, 6000);
  }
  function reconnected() {
    const r = reconn.current;
    clearTimeout(r.retry); clearTimeout(r.giveUp);
    reconn.current = { active: false, attempts: 0 };
    rep.current.reconnectsOk++;
    if (uiRef.current.reconnecting) put({ ...uiRef.current, reconnecting: false });
  }
  async function restartOffer() {
    const p = pc.current, u = uiRef.current;
    if (!p || viaAgora.current || u.phase !== 'active') return;
    try {
      p.restartIce?.();
      const o = await p.createOffer({ iceRestart: true });
      o.sdp = voiceSdp(o.sdp ?? '');
      await p.setLocalDescription(o);
      send({ t: 'call_reoffer', call: u.call, sdp: o.sdp });
    } catch (e) { console.warn('[call] restart offer failed', e); }
  }
  const guardConnect = () => { clearTimeout(timers.current.guard); timers.current.guard = setTimeout(() => { const ph = uiRef.current.phase; if (ph !== 'active' && ph !== 'idle' && ph !== 'ended') hangUp('failed'); }, 25_000); };

  const start = useCallback(async (circle: number, name: string, peer?: Peer) => {
    const ph = uiRef.current.phase;
    if (ph !== 'idle' && ph !== 'ended') return;
    clearTimeout(timers.current.ended);
    const call = newId();
    isCaller.current = true;
    put({ phase: 'calling', call, circle, name, answered: false, peer: peer ?? null });
    if (!calls.connected) return endWith(t.calls.notConnected);
    const alive = () => uiRef.current.call === call && uiRef.current.phase !== 'ended';   // the person may cancel while a permission prompt or a request is still open
    const ice = iceConfig();   // asked at the same time as the microphone
    void agoraOn().then(on => { if (on) preloadAgora(); });   // Agora's code comes down while the microphone opens
    if (await micPermission() === 'granted') {
      // The microphone is already allowed: ring the other side at once and open the microphone meanwhile (it takes a second or
      // two on a Mac). The offer carries an empty audio sender; the microphone's track takes its place when it is ready.
      const micP = mic();
      const p = await connection(call, ice);
      if (!p || !alive()) { p?.close(); if (pc.current === p) pc.current = null; micP.then(x => x?.getTracks().forEach(y => y.stop())); return; }
      const tx = p.addTransceiver('audio', { direction: 'sendrecv' });
      const offer = await p.createOffer();
      offer.sdp = voiceSdp(offer.sdp ?? '');
      await p.setLocalDescription(offer);
      if (!alive()) { micP.then(x => x?.getTracks().forEach(y => y.stop())); return; }
      agoraKey.current = (await agoraOn()) ? newAgoraKey() : '';
      offerSdp.current = agoraKey.current ? withAgora(offer.sdp ?? '', agoraKey.current) : offer.sdp ?? '';
      if (!send({ t: 'call_offer', call, circle, sdp: offerSdp.current })) { micP.then(x => x?.getTracks().forEach(y => y.stop())); return endWith(t.calls.notConnected); }
      // "Calling…" until the server says one of their devices has it ("Ringing…", with the ringback): as WhatsApp,
      // a person who is offline is not refused, the call waits for them.
      const s = await micP;
      if (!s) { send({ t: 'call_end', call }); return; }   // mic() has already said why
      if (uiRef.current.call !== call || uiRef.current.phase === 'ended' || uiRef.current.phase === 'idle') return s.getTracks().forEach(x => x.stop());
      stream.current = s;
      const tr = s.getAudioTracks()[0]!;
      tr.enabled = !mutedRef.current;
      preJoin(call, s);
      if (!viaAgora.current) {   // the answer may already have chosen Agora: then this connection carries no voice
        await tx.sender.replaceTrack(tr).catch(() => {});
        (tx.sender as RTCRtpSender & { setStreams?: (...x: MediaStream[]) => void }).setStreams?.(s);
      }
      return;
    }
    // The browser still has to ask: wait for the answer before ringing anyone (the "Allow microphone" screen is up meanwhile).
    const s = await mic();
    if (!s) return;
    if (!alive()) return s.getTracks().forEach(x => x.stop());
    stream.current = s;
    const p = await connection(call, ice);
    if (!p || !alive()) { p?.close(); if (pc.current === p) pc.current = null; if (stream.current === s) stream.current = null; s.getTracks().forEach(x => x.stop()); return; }
    s.getTracks().forEach(tr => p.addTrack(tr, s));
    const offer = await p.createOffer();
    offer.sdp = voiceSdp(offer.sdp ?? '');
    await p.setLocalDescription(offer);
    if (!alive()) return;
    agoraKey.current = (await agoraOn()) ? newAgoraKey() : '';
    offerSdp.current = agoraKey.current ? withAgora(offer.sdp ?? '', agoraKey.current) : offer.sdp ?? '';
    if (!send({ t: 'call_offer', call, circle, sdp: offerSdp.current })) return endWith(t.calls.notConnected);
    preJoin(call, s);
  }, [t, endWith, put]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function accept() {
    const u = uiRef.current;
    if (u.phase !== 'incoming') return;
    stopRing.current?.(); stopRing.current = null;
    put({ ...u, phase: 'connecting', answered: true });
    isCaller.current = false; rep.current.answeredAt = Date.now();
    const alive = () => uiRef.current.call === u.call && uiRef.current.phase === 'connecting';   // the caller may give up while we wait for the microphone
    const here = () => uiRef.current.call === u.call && uiRef.current.phase !== 'ended' && uiRef.current.phase !== 'idle';   // once answered: the voice may already be up
    const stop = (x: MediaStream | null) => x?.getTracks().forEach(y => y.stop());
    const ice = iceConfig();
    // The caller supports Agora and so does this server: the voice goes through Agora (the answer says so).
    const key = agoraIn(offerSdp.current);
    const [on, allowed] = await Promise.all([key && key !== '1' ? agoraOn() : false, micPermission()]);
    const useAgora = !!key && key !== '1' && on;
    // Over Agora the answer does not need the microphone (the direct connection carries no voice), so when the microphone is
    // already allowed the answer goes out at once and the microphone opens meanwhile (it takes a second or two on a Mac).
    const early = useAgora && allowed === 'granted';
    const micP = mic(undefined, allowed);
    let s: MediaStream | null = null;
    if (!early) {
      s = await micP;
      if (!s) { send({ t: 'call_end', call: u.call, reason: 'decline' }); return; }
      if (!alive()) return stop(s);
      stream.current = s;
    }
    const p = await connection(u.call, ice);
    if (!p) { send({ t: 'call_end', call: u.call, reason: 'decline' }); if (early) void micP.then(stop); return; }
    if (!alive()) { p.close(); if (pc.current === p) pc.current = null; if (early) void micP.then(stop); return; }
    if (useAgora) { viaAgora.current = true; turn.current = true; agoraKey.current = key!; }
    else s!.getTracks().forEach(tr => p.addTrack(tr, s!));
    await p.setRemoteDescription({ type: 'offer', sdp: offerSdp.current });
    remoteSet.current = true;
    const ans = await p.createAnswer();
    ans.sdp = voiceSdp(ans.sdp ?? '');
    await p.setLocalDescription(ans);
    if (!alive()) { if (early) void micP.then(stop); return; }
    answerSdp.current = useAgora ? withAgora(ans.sdp ?? '', '1') : ans.sdp ?? '';
    send({ t: 'call_answer', call: u.call, sdp: answerSdp.current });
    guardConnect();
    if (!useAgora) { safetyCode(offerSdp.current, answerSdp.current).then(setCode); await flush(p); return; }
    void flush(p);
    try {
      // The channel joined while it rang (joined now if that did not work, or was lost) starts to hear the caller at once…
      const joined = (async () => {
        let sess = await agoraJoin.current;
        if (sess?.lost) { sess.leave(); sess = null; }
        if (!sess && here()) { agoraJoin.current = null; sess = await enterAgora(u.call, key!, null, { signal: stopper() }); }
        if (!sess || !here()) { sess?.leave(); return null; }
        agora.current = sess; sess.setMuted(mutedRef.current); sess.listen();
        return sess;
      })();
      joined.catch(() => {});   // looked at below, after the microphone
      // …and sends our voice as soon as the microphone is open.
      if (early) {
        s = await micP;
        if (!s) { send({ t: 'call_end', call: u.call }); return; }   // mic() has already said why
        if (!here()) return stop(s);
        stream.current = s;
        s.getAudioTracks().forEach(x => { x.enabled = !mutedRef.current; });
      }
      const sess = await joined;
      if (!sess || !here() || agora.current !== sess) return;
      if (sess.lost) throw new Error('agora lost');
      await sess.replaceTrack(s!.getAudioTracks()[0]!);
      await sess.publish();
    } catch (e) { console.warn('[call] Agora could not start', e); if (uiRef.current.call === u.call) hangUp('failed'); }
  }
  async function flush(p: RTCPeerConnection) {
    for (const c of pending.current.splice(0)) if (c) await p.addIceCandidate(c).catch(() => {});
  }

  // Frames from the server. Every handler reads the current call through uiRef.
  // The page listens for calls while it is open (signed in): one long-poll request at a time.
  // The call channel also carries "online" and "typing" for a page without a socket (web/src/live.ts).
  useEffect(() => { calls.start(); setLiveSignedIn(true); void agoraOn(); return () => { setLiveSignedIn(false); calls.stop(); }; }, []);
  useEffect(() => calls.on(f => {
    if (f.t === 'call_incoming') {
      const ph = uiRef.current.phase;
      if (ph !== 'idle' && ph !== 'ended') return;   // the server only rings a free person; this is another tab of ours that is already in a call
      clearTimeout(timers.current.ended);
      offerSdp.current = f.sdp;
      stopRing.current = sound.ringtone();
      put({ phase: 'incoming', call: f.call, circle: f.circle, name: f.from?.name ?? '', answered: false, peer: Number.isInteger(f.from?.id) ? { id: f.from.id, avatarAt: f.from.avatarAt ?? null } : null });
      // The caller offers Agora: its code comes down and the channel is joined while it rings, so answering starts the sound at once.
      const key = agoraIn(f.sdp);
      if (key && key !== '1') void agoraOn().then(on => { if (on && uiRef.current.call === f.call && uiRef.current.phase === 'incoming' && !agoraJoin.current) ringJoin(f.call, key); });
      return;
    }
    const u = uiRef.current;
    if (f.call !== u.call || u.phase === 'ended') return;
    if (f.t === 'call_taken') {
      // Answered in another tab or device: that one reports the call, not this one (both share the call and the user).
      if (u.phase === 'incoming' || (u.phase === 'connecting' && !answerSdp.current.length)) { rep.current.answeredAt = 0; cleanup(); }
      return;
    }
    if (f.t === 'call_end') { if (u.phase !== 'idle') finish(f.reason); return; }
    // The server says whether a device of theirs is ringing ("Ringing…", ringback) or the call waits for one ("Calling…").
    if (f.t === 'call_ringing' && u.phase === 'calling') { put({ ...u, rung: true }); if (!stopRing.current) stopRing.current = sound.ringback(); return; }
    if (f.t === 'call_waiting' && u.phase === 'calling') { put({ ...u, rung: false }); stopRing.current?.(); stopRing.current = null; return; }
    if (f.t === 'call_answer' && u.phase === 'calling') {
      stopRing.current?.(); stopRing.current = null;
      answerSdp.current = f.sdp;
      rep.current.answeredAt = Date.now();
      put({ ...u, phase: 'connecting', answered: true });
      const p = pc.current;
      if (agoraKey.current && agoraIn(f.sdp) === '1') {
        // Agora it is: this connection stops carrying the voice, and the channel joined while ringing starts sending.
        viaAgora.current = true; turn.current = true;
        p?.getSenders().forEach(x => { if (x.track?.kind === 'audio' || !x.track) x.replaceTrack(null).catch(() => {}); });
        if (agora.current) agora.current.publish().catch(e => { console.warn('[call] Agora could not send', e); hangUp('failed'); });
        // The join while it rang did not work (or never started): join now, the call is surely on the server (preJoin publishes).
        else if (!agoraJoin.current && stream.current) preJoin(u.call, stream.current);
      } else {
        agoraStop.current?.abort(); agoraStop.current = null;
        agoraJoin.current?.then(x => x?.leave()).catch(() => {}); agoraJoin.current = null; agora.current = null;
        safetyCode(offerSdp.current, f.sdp).then(setCode);
      }
      p?.setRemoteDescription({ type: 'answer', sdp: f.sdp }).then(() => { remoteSet.current = true; return flush(p); }).catch(() => { if (!viaAgora.current) hangUp('failed'); });
      guardConnect();
      return;
    }
    // Reconnecting: the caller's ICE-restart offer (answered here), its answer, or the other side asking for one.
    if (f.t === 'call_reoffer' && !isCaller.current && pc.current && typeof f.sdp === 'string') {
      const p = pc.current;
      void (async () => {
        try {
          await p.setRemoteDescription({ type: 'offer', sdp: f.sdp });
          const a = await p.createAnswer(); a.sdp = voiceSdp(a.sdp ?? '');
          await p.setLocalDescription(a);
          send({ t: 'call_reanswer', call: u.call, sdp: a.sdp });
          if (reconn.current.active && p.connectionState === 'connected') setTimeout(() => { if (reconn.current.active && p.connectionState === 'connected') reconnected(); }, 2500);
        } catch (e) { console.warn('[call] restart answer failed', e); }
      })();
      return;
    }
    if (f.t === 'call_reanswer' && isCaller.current && pc.current && typeof f.sdp === 'string') {
      // A restart the other side asked for while this side's path never dropped: no state change follows, so the path being up ends the wait here.
      const p = pc.current;
      p.setRemoteDescription({ type: 'answer', sdp: f.sdp }).then(() => { if (reconn.current.active && p.connectionState === 'connected') reconnected(); }).catch(e => console.warn('[call] restart answer not taken', e));
      return;
    }
    if (f.t === 'call_restart' && isCaller.current) { if (u.phase === 'active') { if (!reconn.current.active) reconnect(); else void restartOffer(); } return; }
    if (f.t === 'call_ice') {
      const p = pc.current;
      if (p && remoteSet.current) { if (f.candidate) p.addIceCandidate(f.candidate).catch(() => {}); } else pending.current.push(f.candidate);
    }
  }), [finish, hangUp]);   // eslint-disable-line react-hooks/exhaustive-deps

  // The network came back or changed: restart ICE at once rather than wait for the old path to time out.
  useEffect(() => {
    const back = () => { const u = uiRef.current; if (u.phase === 'active' && !viaAgora.current) { if (isCaller.current) void restartOffer(); else send({ t: 'call_restart', call: u.call }); } };
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  // Closing the page: the server tells the other side when this page stops asking; this just makes it faster.
  useEffect(() => {
    const bye = () => { const u = uiRef.current; if (u.phase !== 'idle' && u.phase !== 'ended') { send({ t: 'call_end', call: u.call }, true); sendReport(); } };
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  }, []);
  useEffect(() => () => { cleanup(); }, [cleanup]);

  const toggleMute = () => { const on = !muted; stream.current?.getAudioTracks().forEach(x => { x.enabled = !on; }); agora.current?.setMuted(on); setMuted(on); mutedRef.current = on; };
  /** Another microphone in the middle of a call: the new track takes the old one's place without a new offer. */
  const pickMic = async (id: string) => {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(() => null);
    if (!s) return;
    const tr = s.getAudioTracks()[0]!;
    tr.enabled = !mutedRef.current;
    if (viaAgora.current) await agora.current?.replaceTrack(tr);
    else { const sender = pc.current?.getSenders().find(x => x.track?.kind === 'audio'); if (sender) await sender.replaceTrack(tr).catch(() => {}); }
    stream.current?.getTracks().forEach(x => x.stop());
    stream.current = s;
  };
  const pickSpeaker = (id: string) => { (audio.current as any)?.setSinkId?.(id).catch?.(() => {}); };
  const react = (e: string) => {
    float(e, true);
    const ch = dc.current;
    if (ch?.readyState === 'open') { try { ch.send(JSON.stringify({ t: 'react', e })); } catch { /* closing */ } }
  };

  const ctx = useMemo(() => ({ start, busy: ui.phase !== 'idle' && ui.phase !== 'ended' }), [start, ui.phase]);

  return (
    <CallCtx.Provider value={ctx}>
      {children}
      <audio ref={audio} autoPlay playsInline />
      {askMic && <AllowMic onOk={() => setAskMic(false)} />}
      {ui.phase !== 'idle' && (
        <CallWindow key={ui.call} ui={ui} secs={secs} muted={muted} quality={quality} code={code} floats={floats}
          onAccept={accept} onDecline={() => hangUp('decline')} onHangUp={() => hangUp()} onMute={toggleMute}
          onClose={cleanup} onAgain={() => start(ui.circle, ui.name, ui.peer)} onReact={react} onMic={pickMic} onSpeaker={pickSpeaker} />
      )}
    </CallCtx.Provider>
  );
}

/** The dimmed screen shown while the browser asks for the microphone: an arrow points up at the browser's question. */
function AllowMic({ onOk }: { onOk: () => void }) {
  const { t } = useI18n();
  const c = t.calls;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="allow-mic-title" className="fixed inset-0 z-[80] bg-[#0b141a]/85 flex items-center justify-center p-6 animate-fade-in">
      <div className="flex items-start gap-7 max-w-[680px] text-[#e9edef]">
        <span aria-hidden className="shrink-0 w-[72px] h-[72px] rounded-full bg-[#2a3236] flex items-center justify-center"><Icon name="arrow-up-left" className="w-7 h-7 rtl:-scale-x-100" /></span>
        <div>
          <h2 id="allow-mic-title" className="text-[28px] leading-tight font-normal">{c.allowMic}</h2>
          <p className="mt-4 text-[17px] leading-relaxed text-[#e9edef]/90">{c.allowMicBody}</p>
          <button type="button" autoFocus onClick={onOk} className="mt-7 h-[46px] px-7 rounded-full bg-[#21c063] text-[#0b141a] text-[17px] font-medium hover:bg-[#1daa56] transition-colors">{c.ok}</button>
        </div>
      </div>
    </div>
  );
}

type IconName = Parameters<typeof Icon>[0]['name'];

interface WinProps {
  ui: Ui; secs: number; muted: boolean; quality: Quality | null; code: string | null; floats: Float[];
  onAccept(): void; onDecline(): void; onHangUp(): void; onMute(): void; onClose(): void; onAgain(): void;
  onReact(e: string): void; onMic(id: string): void; onSpeaker(id: string): void;
}

const PANEL_W = 480;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The call window: small and draggable, or large (the corner button). */
function CallWindow(p: WinProps) {
  const { t } = useI18n();
  const c = t.calls;
  const { ui } = p;
  const [big, setBig] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);   // null: the default corner
  const [pop, setPop] = useState<null | 'devices' | 'info' | 'react' | 'emoji'>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ mics: MediaDeviceInfo[]; outs: MediaDeviceInfo[] }>({ mics: [], outs: [] });
  const [micId, setMicId] = useState('default');
  const [outId, setOutId] = useState('default');
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  // The chat list pane: the small window lies over its bottom, exactly as wide (less a margin), as on WhatsApp Web.
  const [pane, setPane] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const measure = () => { const r = document.querySelector('aside')?.getBoundingClientRect(); setPane(r && r.width >= 280 ? { left: r.left, width: r.width } : null); };
    measure(); window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // Keep a dragged window on screen when the browser window gets smaller.
  useEffect(() => {
    const fit = () => setPos(q => { const el = box.current; if (!q || !el) return q; return { x: clamp(q.x, 0, window.innerWidth - el.offsetWidth), y: clamp(q.y, 0, window.innerHeight - el.offsetHeight) }; });
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  // A click outside a small menu closes it.
  useEffect(() => {
    if (!pop) return;
    const off = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.('[data-call-pop]')) setPop(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(null); };
    window.addEventListener('pointerdown', off, true); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc); };
  }, [pop]);

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (narrow && big) return;
    if ((e.target as Element).closest('button,[data-call-pop],input')) return;
    const r = box.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    box.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = box.current;
    if (!d || d.id !== e.pointerId || !el) return;
    setPos({ x: clamp(e.clientX - d.dx, 0, window.innerWidth - el.offsetWidth), y: clamp(e.clientY - d.dy, 0, window.innerHeight - el.offsetHeight) });
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => { if (drag.current?.id === e.pointerId) { drag.current = null; box.current?.releasePointerCapture(e.pointerId); } };

  const openDevices = async () => {
    if (pop === 'devices') return setPop(null);
    setPop('devices');
    const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    setDevices({ mics: all.filter(d => d.kind === 'audioinput'), outs: all.filter(d => d.kind === 'audiooutput') });
  };
  const toggleBig = () => { setBig(b => !b); setPos(null); setPop(null); };

  const status = ui.phase === 'incoming' ? c.incomingVoice
    : ui.phase === 'calling' ? (ui.rung ? c.ringing : c.calling)
    : ui.phase === 'connecting' ? c.connecting
    : ui.reconnecting ? c.reconnecting
    : ui.phase === 'ended' ? (ui.note ?? c.ended)
    : clock(p.secs);
  const inCall = ui.phase === 'calling' || ui.phase === 'connecting' || ui.phase === 'active';
  const q = p.quality ? { good: c.qGood, weak: c.qWeak, bad: c.qBad }[p.quality] : null;

  // Placement: dragged → there; large → the middle; small → the bottom corner beside the rail (on a phone, above the tabs).
  const style: CSSProperties = big
    ? (narrow ? { inset: 0 } : pos ? { left: pos.x, top: pos.y } : { left: 'max(0px, calc(50% - min(325px, 48vw)))', top: 'max(0px, calc(50% - min(295px, 46vh)))' })
    : pos ? { left: pos.x, top: pos.y }
    : narrow ? { left: 8, right: 8, bottom: 72 }
    : pane ? { left: pane.left + 8, width: pane.width - 16, bottom: 8 } : { insetInlineStart: 76, bottom: 12, width: PANEL_W };

  const pill = 'h-8 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)]';
  const dark = 'bg-[#2e3030] text-[#e9edef] hover:bg-[#3b3d3d]';
  const iconBtn = (label: string, icon: IconName, onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" aria-label={label} title={label} onClick={onClick} {...extra}
      className="w-10 h-10 rounded-full flex items-center justify-center text-[#e9edef] hover:bg-white/10 transition-colors duration-[var(--dur-instant)]"><Icon name={icon} className="w-[22px] h-[22px]" /></button>
  );
  const endBtn = (label: string, onClick: () => void, testid: string) => (
    <button type="button" aria-label={label} title={label} onClick={onClick} data-testid={testid}
      className={`${pill} ${big ? 'h-10 w-[70px]' : 'w-16'} bg-[#e0303c] text-white hover:bg-[#c8232f]`}><Icon name="call-end" className="w-6 h-6" /></button>
  );
  // The camera stays off: Tamtim calls are voice only. The pill is there so the row reads as WhatsApp's, and says why when touched.
  const videoPill = (
    <button type="button" aria-disabled="true" aria-label={c.noVideo} title={c.noVideo} onClick={() => setPop(pop === 'info' ? null : 'info')}
      className={`${pill} ${big ? 'h-10 w-[72px]' : 'w-[58px]'} gap-0.5 bg-white text-[#1d1f1f] cursor-not-allowed opacity-95`}>
      <Icon name="video-off" className="w-5 h-5" /><Icon name="caret" className="w-4 h-4 opacity-40" />
    </button>
  );
  const micPill = (
    <span className={`${pill} ${big ? 'h-10' : ''} ${p.muted ? 'bg-white text-[#1d1f1f]' : 'bg-[#2e3030] text-[#e9edef]'} overflow-hidden`}>
      <button type="button" onClick={p.onMute} aria-pressed={p.muted} aria-label={p.muted ? c.unmute : c.mute} title={p.muted ? c.unmute : c.mute} data-testid="call-mute"
        className={`h-full ps-3 pe-1 flex items-center ${p.muted ? 'hover:bg-black/5' : 'hover:bg-white/10'}`}><Icon name={p.muted ? 'mic-off' : 'mic'} className="w-5 h-5" /></button>
      <button type="button" onClick={openDevices} aria-label={c.devices} title={c.devices} aria-expanded={pop === 'devices'}
        className={`h-full pe-2.5 ps-0.5 flex items-center ${p.muted ? 'hover:bg-black/5' : 'hover:bg-white/10'}`}><Icon name="caret" className="w-4 h-4" /></button>
    </span>
  );

  const popBox = 'absolute z-10 rounded-2xl bg-[#232626] border border-white/10 shadow-[0_8px_28px_rgb(0_0_0/0.5)] text-[#e9edef] animate-scale-in';
  const deviceList = (title: string, list: MediaDeviceInfo[], sel: string, pick: (id: string) => void) => list.length > 0 && (
    <div className="py-1">
      <p className="px-4 pt-2 pb-1 text-[13px] text-[#8d9598]">{title}</p>
      {list.map((d, i) => (
        <button key={d.deviceId || i} type="button" role="menuitemradio" aria-checked={sel === d.deviceId} onClick={() => { pick(d.deviceId); setPop(null); }}
          className="w-full text-start px-4 py-2 text-[14px] flex items-center gap-3 hover:bg-white/5">
          <span className="w-4 shrink-0">{sel === d.deviceId && <Icon name="check" className="w-4 h-4 text-[#21c063]" />}</span>
          <span className="truncate">{d.label || (d.deviceId === 'default' ? c.sysDefault : `${title} ${i + 1}`)}</span>
        </button>
      ))}
    </div>
  );
  const pops = (
    <>
      {pop === 'devices' && (
        <div data-call-pop role="menu" className={`${popBox} ${big ? 'bottom-[72px] start-4' : 'bottom-[calc(100%+8px)] start-3'} w-[300px] max-h-[min(320px,60vh)] overflow-auto py-1`}>
          {deviceList(c.microphone, devices.mics, micId, id => { setMicId(id); p.onMic(id); })}
          {deviceList(c.speaker, devices.outs, outId, id => { setOutId(id); p.onSpeaker(id); })}
          {!devices.mics.length && !devices.outs.length && <p className="px-4 py-3 text-[14px] text-[#8d9598]">{c.sysDefault}</p>}
        </div>
      )}
      {pop === 'info' && (
        <div data-call-pop role="dialog" aria-label={c.encrypted} className={`${popBox} ${big ? 'top-14 end-4' : 'bottom-[calc(100%+8px)] end-3'} w-[300px] p-4 text-[14px]`}>
          <p className="flex items-center gap-2 font-medium"><Icon name="lock" className="w-4 h-4" />{c.encrypted}</p>
          <p className="mt-2 text-[#8d9598]">{c.noVideo}</p>
          {p.code && <>
            <p className="mt-3 text-[13px] text-[#8d9598]">{c.safety}</p>
            <p className="font-mono tracking-widest text-[17px] mt-0.5" dir="ltr" data-testid="call-code">{p.code}</p>
            <p className="text-[12px] text-[#8d9598] mt-1 leading-snug">{c.safetyNote}</p>
          </>}
          {q && <p className="mt-3 inline-flex items-center gap-1.5 text-[13px]" data-testid="call-quality"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${p.quality === 'good' ? 'bg-green-400' : p.quality === 'weak' ? 'bg-amber-400' : 'bg-red-400'}`} />{q}</p>}
        </div>
      )}
      {pop === 'react' && (
        <div data-call-pop role="menu" aria-label={c.react} className={`${popBox} bottom-[76px] left-1/2 -translate-x-1/2 rounded-full px-2 py-1.5 flex items-center gap-1 !animate-none`}>
          {QUICK.map(e => (
            <button key={e} type="button" role="menuitem" aria-label={e} onClick={() => { setPicked(e); p.onReact(e); }}
              className={`w-12 h-12 rounded-full text-[28px] leading-none flex items-center justify-center hover:bg-white/10 transition-transform active:scale-90 ${picked === e ? 'bg-white/15' : ''}`}>{e}</button>
          ))}
          <button type="button" aria-label={c.moreEmoji} title={c.moreEmoji} onClick={() => setPop('emoji')} className="w-12 h-12 rounded-full flex items-center justify-center hover:bg-white/10"><Icon name="plus" className="w-6 h-6" /></button>
        </div>
      )}
      {pop === 'emoji' && (
        <div data-call-pop className={`${popBox} bottom-[76px] left-1/2 -translate-x-1/2 w-[340px] h-[340px] overflow-hidden !animate-none bg-[var(--color-panel)] text-ink`}>
          <EmojiTab onPick={e => { setPicked(e); p.onReact(e); setPop(null); }} />
        </div>
      )}
    </>
  );

  const face = (size: string) => <PersonAvatar id={ui.peer?.id ?? 0} name={ui.name || '?'} avatarAt={ui.peer?.avatarAt} className={size} />;
  const floating = (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {p.floats.map(f => (
        <span key={f.id} className={`absolute left-1/2 ${big ? 'bottom-1/3 text-[44px]' : 'bottom-2 text-[30px]'} leading-none`}
          style={{ marginLeft: f.x + (f.mine ? 40 : -40), animation: 'float-up 2.5s ease-out forwards' }}>{f.e}</span>
      ))}
    </span>
  );

  const ended = ui.phase === 'ended';
  const controls = ui.phase === 'incoming' ? (
    <div className="flex items-center justify-end gap-3">
      <button type="button" onClick={p.onDecline} aria-label={c.decline} title={c.decline} className={`${pill} w-16 bg-[#e0303c] text-white hover:bg-[#c8232f]`}><Icon name="call-end" className="w-6 h-6" /></button>
      <button type="button" onClick={p.onAccept} aria-label={c.accept} title={c.accept} data-testid="call-accept" className={`${pill} w-16 bg-[#21c063] text-[#0b141a] hover:bg-[#1daa56]`}><Icon name="call" className="w-5 h-5" /></button>
    </div>
  ) : ended ? (
    <div className="flex items-center justify-end gap-2">
      <button type="button" onClick={p.onClose} className={`${pill} ${dark} px-4 text-[14px]`}>{c.close}</button>
      {!ui.ok && <button type="button" onClick={p.onAgain} className={`${pill} px-4 gap-2 text-[14px] font-medium bg-[#21c063] text-[#0b141a] hover:bg-[#1daa56]`}><Icon name="call" className="w-4 h-4" />{c.callAgain}</button>}
    </div>
  ) : big ? (
    <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-3">
      <div className="flex items-center gap-2">{videoPill}{micPill}</div>
      <button type="button" aria-label={c.react} title={c.react} aria-expanded={pop === 'react' || pop === 'emoji'} onClick={() => setPop(pop ? null : 'react')}
        className={`w-12 h-12 rounded-[14px] flex items-center justify-center text-[#e9edef] hover:bg-white/10 ${pop === 'react' || pop === 'emoji' ? 'bg-[#2e3030]' : ''}`}>
        {picked ? <span className="text-[26px] leading-none">{picked}</span> : <Icon name="smile" className="w-[26px] h-[26px]" />}
      </button>
      <div className="flex items-center justify-end gap-2">
        {iconBtn(c.shrink, 'shrink', toggleBig)}
        {endBtn(ui.phase === 'calling' ? c.cancel : c.hangUp, p.onHangUp, 'call-hangup')}
      </div>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      {videoPill}{micPill}
      <span className="flex-1" />
      {!narrow && iconBtn(c.expand, 'expand', toggleBig)}
      {iconBtn(c.more, 'more', () => setPop(pop === 'info' ? null : 'info'), { 'aria-expanded': pop === 'info' })}
      {endBtn(ui.phase === 'calling' ? c.cancel : c.hangUp, p.onHangUp, 'call-hangup')}
    </div>
  );

  return (
    <div ref={box} role="dialog" aria-label={`${c.title}: ${ui.name}`} data-testid="call-window"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={`fixed z-[70] select-none touch-none text-[#e9edef] bg-[#1d1f1f] border border-white/10 shadow-[0_12px_40px_rgb(0_0_0/0.45)] animate-scale-in
        ${big ? (narrow ? 'flex flex-col' : 'w-[min(650px,96vw)] h-[min(590px,92vh)] rounded-[22px] flex flex-col') : `${narrow ? '' : `w-[${PANEL_W}px]`} rounded-[22px] p-4`}
        ${drag.current ? 'cursor-grabbing' : 'cursor-grab'}`}
      style={{ ...(big || narrow ? {} : { width: pane ? pane.width - 16 : PANEL_W, maxWidth: 'calc(100vw - 16px)' }), ...style }}>
      {pops}
      {big ? (<>
        <div className="flex justify-end p-4">
          <button type="button" aria-label={c.encrypted} title={c.encrypted} onClick={() => setPop(pop === 'info' ? null : 'info')} className="w-10 h-10 rounded-full flex items-center justify-center text-[#8d9598] hover:bg-white/10"><Icon name="lock" className="w-[22px] h-[22px]" /></button>
        </div>
        <div className="relative flex-1 flex flex-col items-center justify-center px-6 text-center">
          {face('w-[110px] h-[110px] text-5xl')}
          {floating}
          <p className="mt-4 text-[17px] font-medium truncate max-w-full">{ui.name}</p>
          <p role="status" className="mt-1 text-[15px] text-[#8d9598] tabular-nums" data-testid="call-status">{status}</p>
          {ui.phase === 'incoming' && <p className="mt-2 text-[13px] text-[#8d9598] max-w-xs">{c.ringNote}</p>}
        </div>
        <div className="p-3">{controls}</div>
      </>) : (<>
        <div className="relative flex items-start gap-4 mb-3">
          <span className="relative shrink-0">{face('w-12 h-12 text-xl')}</span>
          <div className="flex-1 min-w-0 pt-0.5">
            <p className="text-[16px] truncate">{ui.name}</p>
            <p role="status" className={`text-[14px] tabular-nums ${ended && !ui.ok ? 'text-[#e9edef]/80 leading-snug' : 'text-[#8d9598] truncate'}`} data-testid="call-status">{status}</p>
            {ui.phase === 'incoming' && <p className="mt-1 text-[12px] text-[#8d9598] leading-snug">{c.ringNote}</p>}
          </div>
          {inCall && ui.phase !== 'calling' && (
            <button type="button" aria-label={c.encrypted} title={c.encrypted} onClick={() => setPop(pop === 'info' ? null : 'info')} className="w-9 h-9 -mt-1 rounded-full flex items-center justify-center text-[#8d9598] hover:bg-white/10"><Icon name="lock" className="w-5 h-5" /></button>
          )}
          {floating}
        </div>
        {controls}
      </>)}
    </div>
  );
}

/** The call button of a private chat's header. */
export function CallButton({ circle, name, peer }: { circle: number; name: string; peer?: Peer }) {
  const { t } = useI18n();
  const { start, busy } = useCalls();
  return <button className="w-9 h-9 rounded-full flex items-center justify-center text-muted hover:bg-green-soft/60 hover:text-green disabled:opacity-50 transition-colors duration-[var(--dur-instant)]" disabled={busy} onClick={() => start(circle, name, peer)} aria-label={t.calls.call} title={t.calls.call} data-testid="call-button"><Icon name="call" className="w-5 h-5" /></button>;
}
