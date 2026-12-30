// Group voice calls without a media server (Voice Calling Migration V2.1): every two people in the call have their own
// WebRTC connection (a "mesh"), audio only, encrypted (DTLS-SRTP), direct when possible and through Cloudflare's TURN relay
// otherwise. The server (server/lib/groupCalls.ts, mode 'mesh') only says who is in the call (gcall_state) and passes the
// set-up messages (POST /groupcalls/:id/signal → gcall_sig). Whoever joined later makes the offer to each person already
// in the call (by joinedAt; the same instant: the higher user id), so two people never offer to each other at once.
// A connection that drops is restored with an ICE restart (up to three tries), without ending the call for the others;
// after that, the person is left out until they leave and rejoin. Messages to one person go out in order (one at a time),
// and messages that come before their offer wait for it, so no ICE candidate is lost.
// The session has the same shape as the Agora one (agoraCall.ts GroupAgoraSession), so GroupCall.tsx treats both alike.
import { api } from './api';
import { gradeQuality, readPath, readQuality, voiceSdp, type CallPath, type Quality, type StatsMark } from './calls';
import type { GroupAgoraSession } from './agoraCall';

export interface MeshPerson { id: number; joinedAt: string }
export interface MeshHandlers {
  onSpeaking(ids: number[]): void;
  onQuality(q: Quality | null): void;
  /** Someone's connection came up or went away: ask the server who is in the call. */
  onPeople(): void;
}
export interface MeshSession extends GroupAgoraSession {
  /** Who is in the call now: connect to newcomers, close the ones who left. */
  sync(people: MeshPerson[]): void;
  /** A set-up message from another person in the call (gcall_sig). */
  signal(from: number, sig: any): void;
}
type Sig = { kind: 'offer' | 'answer'; sdp: string } | { kind: 'ice'; candidate: RTCIceCandidateInit | null } | { kind: 'restart' };

interface Peer {
  pc: RTCPeerConnection; offerer: boolean; audio: HTMLAudioElement;
  pending: Array<RTCIceCandidateInit | null>; remoteSet: boolean;
  restarts: number; retry?: ReturnType<typeof setTimeout>; drop?: ReturnType<typeof setTimeout>; mark: StatsMark | null; path: CallPath | null; connectedAt: number;
}

export async function joinGroupMesh(call: string, me: number, track: MediaStreamTrack, h: MeshHandlers): Promise<MeshSession> {
  const cfg = await api<{ iceServers: RTCIceServer[]; iceTransportPolicy?: RTCIceTransportPolicy }>('/calls/ice-credentials', { method: 'POST', body: {} });
  const rtc: RTCConfiguration = { iceServers: cfg.iceServers, ...(cfg.iceTransportPolicy ? { iceTransportPolicy: cfg.iceTransportPolicy } : {}) };
  const peers = new Map<number, Peer>();
  const joinedAt = Date.now();
  let mine = track, muted = false, speaker = '', closed = false, firstUp = 0, reconnects = 0, reconnectsOk = 0;
  const lastPaths = new Map<number, CallPath>();   // kept after a person leaves, for the report

  const gaveUp = new Set<number>();   // three restarts failed: left out until they leave the call and come back
  const early = new Map<number, Sig[]>();   // candidates from someone whose offer has not come yet
  // One message at a time per person, so the offer is there before its candidates (the server keeps the order it gets).
  const chains = new Map<number, Promise<unknown>>();
  const send = (to: number, sig: Sig) => {
    const next = (chains.get(to) ?? Promise.resolve()).then(() => api(`/groupcalls/${encodeURIComponent(call)}/signal`, { method: 'POST', body: { to, sig } })).catch(() => {});
    chains.set(to, next);
    return next;
  };

  function open(id: number, offerer: boolean): Peer {
    const pc = new RTCPeerConnection(rtc);
    const audio = document.createElement('audio');
    audio.autoplay = true; audio.style.display = 'none'; audio.dataset.meshPeer = String(id);
    document.body.appendChild(audio);
    if (speaker) (audio as HTMLAudioElement & { setSinkId?: (s: string) => Promise<void> }).setSinkId?.(speaker).catch(() => {});
    const p: Peer = { pc, offerer, audio, pending: [], remoteSet: false, restarts: 0, mark: null, path: null, connectedAt: 0 };
    const stream = new MediaStream([mine]);
    pc.addTrack(mine, stream);
    pc.onicecandidate = e => { void send(id, { kind: 'ice', candidate: e.candidate ? e.candidate.toJSON() : null }); };
    pc.ontrack = e => { audio.srcObject = new MediaStream([e.track]); audio.play().catch(() => {}); };   // our own stream: a changed msid on a restart cannot empty it
    pc.onconnectionstatechange = () => {
      if (closed || peers.get(id) !== p) return;
      clearTimeout(p.drop);
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(p.retry);
        if (!p.connectedAt) p.connectedAt = Date.now();
        if (!firstUp) firstUp = Date.now();
        if (p.restarts) { reconnectsOk++; p.restarts = 0; }
        h.onPeople();
      } else if (st === 'failed') restart(id);
      else if (st === 'disconnected') p.drop = setTimeout(() => { if (peers.get(id) === p && pc.connectionState === 'disconnected') restart(id); }, 2000);
    };
    peers.set(id, p);
    return p;
  }

  async function offer(id: number, iceRestart = false) {
    const p = peers.get(id);
    if (!p || closed) return;
    try {
      if (iceRestart) p.pc.restartIce?.();
      const o = await p.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      o.sdp = voiceSdp(o.sdp ?? '');
      await p.pc.setLocalDescription(o);
      void send(id, { kind: 'offer', sdp: o.sdp });
    } catch (e) { console.warn('[group mesh] offer failed', e); }
  }

  /** A connection dropped (or never came up): the one who offers restarts ICE, the other asks for it. Three tries, then that person is left out until they rejoin. */
  function restart(id: number, first = false) {
    const p = peers.get(id);
    if (!p || closed) return;
    if (p.restarts === 0 && !first && p.connectedAt) reconnects++;
    if (p.restarts >= 3) { gaveUp.add(id); close(id); h.onPeople(); return; }
    p.restarts++;
    if (p.offerer) void offer(id, true); else void send(id, { kind: 'restart' });
    clearTimeout(p.retry);
    p.retry = setTimeout(() => { if (peers.get(id) === p && p.pc.connectionState !== 'connected') restart(id); }, 6000);
  }

  function close(id: number) {
    const p = peers.get(id);
    if (!p) return;
    if (p.path) lastPaths.set(id, p.path);
    clearTimeout(p.retry); clearTimeout(p.drop);
    p.pc.close();
    p.audio.srcObject = null; p.audio.remove();
    peers.delete(id);
  }

  async function flush(p: Peer) { for (const c of p.pending.splice(0)) if (c) await p.pc.addIceCandidate(c).catch(() => {}); }

  // Who is speaking (each voice's level as it arrives) and the call's quality (the worst connection decides).
  const levels = setInterval(() => {
    const ids: number[] = [];
    for (const [id, p] of peers) {
      for (const r of p.pc.getReceivers()) {
        const src = (r as RTCRtpReceiver & { getSynchronizationSources?: () => Array<{ audioLevel?: number }> }).getSynchronizationSources?.() ?? [];
        if (src.some(s => (s.audioLevel ?? 0) > 0.04)) { ids.push(id); break; }
      }
    }
    h.onSpeaking(ids);
  }, 400);
  const stats = setInterval(async () => {
    let worst: Quality | null = null;
    const rank = { good: 0, weak: 1, bad: 2 } as const;
    for (const p of peers.values()) {
      try {
        const st = await p.pc.getStats();
        const r = readQuality(st.values(), p.mark); p.mark = r.next;
        p.path = readPath(st.values());
        const g = gradeQuality(r);
        if (g && (!worst || rank[g] > rank[worst])) worst = g;
      } catch { /* closing */ }
    }
    h.onQuality(worst);
  }, 3000);

  function report() {
    const paths = [...lastPaths.values(), ...[...peers.values()].map(p => p.path).filter((x): x is CallPath => !!x)];
    const relayed = paths.filter(x => x.path === 'relay');
    const avg = (k: 'rttMs' | 'jitterMs' | 'lossPct') => { const v = paths.map(x => x[k]).filter((n): n is number => typeof n === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined; };
    const body = {
      call, group: true, platform: 'web',
      path: !firstUp ? 'none' : relayed.length ? 'relay' : 'direct', proto: relayed[0]?.proto,
      outcome: firstUp ? 'ok' : 'failed', setupMs: (firstUp || Date.now()) - joinedAt, secs: firstUp ? Math.round((Date.now() - firstUp) / 1000) : 0,
      rttMs: avg('rttMs'), jitterMs: avg('jitterMs'), lossPct: avg('lossPct'),
      relayBytes: relayed.reduce((a, x) => a + x.relayBytes, 0), reconnects, reconnectsOk,
    };
    try { void fetch('/api/calls/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', keepalive: true }).catch(() => {}); } catch { /* closing */ }
  }

  return {
    sync(people) {
      if (closed) return;
      const mineAt = Date.parse(people.find(x => x.id === me)?.joinedAt ?? '') || joinedAt;
      const here = new Set(people.map(x => x.id));
      for (const id of [...peers.keys()]) if (!here.has(id)) close(id);
      for (const id of [...gaveUp]) if (!here.has(id)) gaveUp.delete(id);   // they left: a new try when they come back
      for (const id of [...early.keys()]) if (!here.has(id)) early.delete(id);
      for (const x of people) {
        if (x.id === me || peers.has(x.id) || gaveUp.has(x.id)) continue;
        const theirs = Date.parse(x.joinedAt) || 0;
        const offerer = mineAt > theirs || (mineAt === theirs && me > x.id);
        if (offerer) {
          const p = open(x.id, true); void offer(x.id);
          // No answer in 7 s (they were still starting, or the offer was lost): offer again, as a restart.
          p.retry = setTimeout(() => { if (peers.get(x.id) === p && p.pc.connectionState !== 'connected') restart(x.id, true); }, 7000);
        }
        // Otherwise wait for their offer (it opens the connection in signal()).
      }
    },
    signal(from, sig) {
      if (closed || !sig || typeof sig !== 'object') return;
      let p = peers.get(from);
      if (sig.kind === 'offer' && typeof sig.sdp === 'string') {
        gaveUp.delete(from);   // they are trying again
        if (!p) {
          p = open(from, false);
          for (const e of early.get(from) ?? []) if (e.kind === 'ice') p.pending.push(e.candidate ?? null);
          early.delete(from);
        }
        const peer = p;
        void (async () => {
          try {
            await peer.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
            peer.remoteSet = true; await flush(peer);
            const a = await peer.pc.createAnswer(); a.sdp = voiceSdp(a.sdp ?? '');
            await peer.pc.setLocalDescription(a);
            void send(from, { kind: 'answer', sdp: a.sdp });
          } catch (e) { console.warn('[group mesh] answer failed', e); }
        })();
      } else if (sig.kind === 'answer' && p && typeof sig.sdp === 'string') {
        const peer = p;
        peer.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp }).then(() => { peer.remoteSet = true; return flush(peer); }).catch(e => console.warn('[group mesh] answer not taken', e));
      } else if (sig.kind === 'ice') {
        if (!p) { const q = early.get(from) ?? []; if (q.length < 50) q.push(sig); early.set(from, q); return; }
        if (p.remoteSet) { if (sig.candidate) p.pc.addIceCandidate(sig.candidate).catch(() => {}); } else p.pending.push(sig.candidate ?? null);
      } else if (sig.kind === 'restart' && p?.offerer) void offer(from, true);
    },
    async replaceTrack(track) {
      mine = track; track.enabled = !muted;
      for (const p of peers.values()) for (const s of p.pc.getSenders()) if (!s.track || s.track.kind === 'audio') await s.replaceTrack(track).catch(() => {});
    },
    setMuted(m) { muted = m; mine.enabled = !m; },
    setSpeaker(id) {
      speaker = id;
      for (const p of peers.values()) (p.audio as HTMLAudioElement & { setSinkId?: (s: string) => Promise<void> }).setSinkId?.(id).catch(() => {});
    },
    leave() {
      if (closed) return;
      report();
      closed = true;
      clearInterval(levels); clearInterval(stats);
      for (const id of [...peers.keys()]) close(id);
    },
  };
}
