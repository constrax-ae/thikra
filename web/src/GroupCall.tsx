// Group voice calls (TAM-09), the browser side. Server: server/lib/groupCalls.ts. The voice goes peer to peer between
// everyone in the call (groupMesh.ts, mode 'mesh': WebRTC with Cloudflare TURN as the fallback), or over Agora while that
// is still the provider (agoraCall.ts joinGroupAgora, mode 'agora'); ringing and "who is in the call" come on the same call channel as one-to-one calls
// (callSignal.ts: gcall_ring, gcall_stop, gcall_state, gcall_end).
//
// The window is the one-to-one call's dark card: the group's face and name, the time, the people in the call (a green ring
// while someone speaks, a crossed mic when muted, the ones still being rung dimmed), and one row of controls: microphone,
// add participant, expand, leave. Expanded, everyone is a tile in a grid, as WhatsApp's group call.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { api, type CircleDetail } from './api';
import { calls } from './callSignal';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { Avatar, PersonAvatar } from './Groups';
import * as sound from './callSounds';
import { joinGroupAgora, type GroupAgoraSession, type GroupPass } from './agoraCall';
import { joinGroupMesh, type MeshSession } from './groupMesh';
import { clock, micWithin } from './calls';
import { live } from './live';

export interface GroupCallState {
  id: string; circle: number; title: string; kind: string; photo: number | null; starter: number; startedAt: string;
  participants: Array<{ id: number; name: string; avatarAt: string | null; muted: boolean; joinedAt: string }>;
  ringing: number[]; max: number; mode?: 'mesh' | 'agora';
}
type Phase = 'idle' | 'incoming' | 'joining' | 'in' | 'ended';
interface Ui {
  phase: Phase; id: string; circle: number; title: string; kind: string; photo: number | null;
  from?: { id: number; name: string; avatarAt: string | null };
  state?: GroupCallState; note?: string;
}
const IDLE: Ui = { phase: 'idle', id: '', circle: 0, title: '', kind: 'group', photo: null };
interface Ctx {
  /** Start a call in this group chat, or join the one going on there. */
  start(circle: number, look: { title: string; kind: string; photo?: number | null }): void;
  busy: boolean;
  /** Calls going on in chats I am in (as far as this page knows), by chat id. */
  active: Map<number, GroupCallState>;
  /** Ask the server whether a call is going on in this chat (when the chat opens). */
  check(circle: number): void;
}
const GroupCtx = createContext<Ctx>({ start: () => {}, busy: false, active: new Map(), check: () => {} });
export const useGroupCalls = () => useContext(GroupCtx);

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');
type Joined = { call: GroupCallState; key: string; agora: GroupPass | null; mode?: 'mesh' | 'agora' };

export function GroupCallProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  // Who I am (to tell myself apart in the call). Asked once signed in; the call channel only answers a signed-in page.
  const [me, setMe] = useState<number | null>(null);
  const meRef = useRef<number | null>(null);
  const askMe = useCallback(async () => {
    if (meRef.current !== null) return;
    try { const r = await api<{ id: number }>('/me'); meRef.current = r.id; setMe(r.id); } catch { /* signed out */ }
  }, []);
  useEffect(() => { void askMe(); }, [askMe]);
  const c = t.calls;
  const [ui, setUi] = useState<Ui>(IDLE);
  const uiRef = useRef(ui);
  const put = useCallback((u: Ui) => { uiRef.current = u; setUi(u); }, []);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [speaking, setSpeaking] = useState<number[]>([]);
  const [quality, setQuality] = useState<'good' | 'weak' | 'bad' | null>(null);
  const [members, setMembers] = useState<CircleDetail['members']>([]);
  const [active, setActive] = useState<Map<number, GroupCallState>>(new Map());
  const [now, setNow] = useState(Date.now());
  const session = useRef<(GroupAgoraSession & Partial<Pick<MeshSession, 'sync' | 'signal'>>) | null>(null);
  /** Peer-to-peer set-up messages that came while the audio was still starting: given to the session once it is there. */
  const earlySig = useRef<Array<{ call: string; from: number; sig: any }>>([]);
  const stream = useRef<MediaStream | null>(null);
  const stopRing = useRef<(() => void) | null>(null);
  const timers = useRef<{ beat?: ReturnType<typeof setInterval>; tick?: ReturnType<typeof setInterval>; ended?: ReturnType<typeof setTimeout> }>({});
  const heardOthers = useRef(false);

  const markActive = useCallback((s: GroupCallState | null, circle: number) => setActive(m => {
    const n = new Map(m);
    if (s && s.participants.length) n.set(circle, s); else n.delete(circle);
    return n;
  }), []);

  const release = useCallback(() => {
    stopRing.current?.(); stopRing.current = null;
    clearInterval(timers.current.beat); clearInterval(timers.current.tick);
    session.current?.leave(); session.current = null; earlySig.current = [];
    stream.current?.getTracks().forEach(x => x.stop()); stream.current = null;
    setMuted(false); mutedRef.current = false; setSpeaking([]); setQuality(null); heardOthers.current = false;
  }, []);
  const endWith = useCallback((note?: string) => {
    const u = uiRef.current;
    release();
    if (!note) return put(IDLE);
    put({ ...u, phase: 'ended', note });
    clearTimeout(timers.current.ended);
    timers.current.ended = setTimeout(() => { if (uiRef.current.phase === 'ended') put(IDLE); }, 4000);
  }, [release, put]);

  /** A new state of my call: who is in it. The first other voice stops the ringback, with the connected chime. */
  const onState = useCallback((s: GroupCallState) => {
    markActive(s, s.circle);
    const u = uiRef.current;
    if (u.id !== s.id || (u.phase !== 'in' && u.phase !== 'joining')) return;
    // Someone came in or went out (not me): WhatsApp's short blip up or down.
    const before = new Set((u.state?.participants ?? []).map(p => p.id)), now = new Set(s.participants.map(p => p.id));
    const came = [...now].some(id => !before.has(id) && id !== meRef.current), went = [...before].some(id => !now.has(id) && id !== meRef.current);
    put({ ...u, state: s });
    session.current?.sync?.(s.participants);   // peer to peer: connect to newcomers, close the ones who left
    if (u.phase === 'in' && heardOthers.current) { if (came) sound.joined(); else if (went) sound.left(); }
    const others = s.participants.some(p => p.id !== meRef.current);
    if (others && !heardOthers.current) { heardOthers.current = true; stopRing.current?.(); stopRing.current = null; if (u.phase === 'in') sound.connected(); }
    if (!others && !s.ringing.length) { stopRing.current?.(); stopRing.current = null; }
  }, [put, markActive]);

  async function mic(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices?.getUserMedia) { endWith(c.micUnavailable); return null; }
    const asking = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(p => p.state !== 'granted', () => true) ?? true;
    try { return await micWithin({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }, asking); }
    catch (e: any) { endWith(e?.name === 'NotFoundError' || e?.name === 'TimeoutError' ? c.micUnavailable : c.micDenied); return null; }
  }

  const errorNote = (e: any) => {
    const k = e?.code ?? '';
    return k === 'call_full' ? c.groupFull : k === 'agora_off' ? c.groupOff : k === 'in_call' ? c.inCall : k === 'frozen' ? c.frozen
      : k === 'maintenance' ? c.maintenance : e?.status === 429 ? c.rateLimited : k === 'not_found' ? c.ended : t.errors.network;
  };

  /** "Still here" to the server, whose answer is who is in the call now (every 10 s, and at once when Agora sees someone come or go). */
  async function refresh(id: string) {
    try { const r = await api<{ call: GroupCallState }>(`/groupcalls/${id}/beat`, { method: 'POST', body: { muted: mutedRef.current } }); onState(r.call); }
    catch (e: any) { if (e?.status === 404 && uiRef.current.id === id && uiRef.current.phase === 'in') { sound.ended(); endWith(); } }
  }

  /** In the call: join the audio, say "still here" every 10 s, keep the time. */
  async function enter(j: Joined, s: MediaStream) {
    const u = uiRef.current;
    const mesh = j.mode === 'mesh' || j.call.mode === 'mesh';
    if (!mesh && !j.agora) { endWith(c.groupOff); return; }
    try {
      session.current = mesh ? await joinGroupMesh(j.call.id, meRef.current ?? 0, s.getAudioTracks()[0]!, {
        onSpeaking: ids => setSpeaking(ids),
        onQuality: q => setQuality(q),
        onPeople: () => { if (uiRef.current.id === j.call.id) void refresh(j.call.id); },
      }) : await joinGroupAgora(j.agora!, j.key, s.getAudioTracks()[0]!, {
        onSpeaking: ids => setSpeaking(ids),
        onQuality: q => setQuality(q),
        onFailed: () => { if (uiRef.current.id === j.call.id) { console.warn('[group call] Agora connection lost'); leave(c.lost); } },
        onPeople: () => { if (uiRef.current.id === j.call.id) void refresh(j.call.id); },
      });
    } catch (e) { console.warn('[group call] could not join the audio', e); void api(`/groupcalls/${j.call.id}/leave`, { method: 'POST', body: {} }).catch(() => {}); endWith(c.failed); return; }
    if (uiRef.current.id !== j.call.id || uiRef.current.phase === 'idle' || uiRef.current.phase === 'ended') { session.current?.leave(); session.current = null; return; }
    session.current.setMuted(mutedRef.current);
    for (const x of earlySig.current.splice(0)) if (x.call === j.call.id) session.current.signal?.(x.from, x.sig);
    // A "who is in the call" that came while the audio was starting is newer than the join's answer: keep it.
    const latest = uiRef.current.state?.id === j.call.id ? uiRef.current.state : j.call;
    session.current.sync?.(latest.participants);
    put({ ...u, ...uiRef.current, phase: 'in', state: latest });
    const others = latest.participants.some(p => p.id !== meRef.current);
    heardOthers.current = others;
    if (others) sound.connected();
    else if (j.call.ringing.length) stopRing.current = sound.ringback();
    markActive(j.call, j.call.circle);
    timers.current.tick = setInterval(() => setNow(Date.now()), 1000);
    timers.current.beat = setInterval(() => void refresh(j.call.id), 10_000);
    void refresh(j.call.id);
    api<CircleDetail>(`/circles/${j.call.circle}`).then(d => setMembers(d.members ?? [])).catch(() => {});
  }

  const start: Ctx['start'] = useCallback(async (circle, look) => {
    if (uiRef.current.phase !== 'idle' && uiRef.current.phase !== 'ended') return;
    await askMe();
    clearTimeout(timers.current.ended);
    const id = newId();
    put({ ...IDLE, phase: 'joining', id, circle, title: look.title, kind: look.kind, photo: look.photo ?? null });
    const s = await mic();
    if (!s) return;
    stream.current = s;
    try {
      const j = await api<Joined>('/groupcalls', { method: 'POST', body: { circle, id } });
      put({ ...uiRef.current, id: j.call.id });   // a call was already going on: this joined it
      await enter(j, s);
    } catch (e: any) {
      // Starting: a server that does not know group calls (older, or no Agora keys) answers 404 / 503. Say so plainly,
      // not "The call ended" for a call that never began.
      endWith(e?.status === 404 && (e?.code === 'not_found' || e?.code === 'generic') ? c.groupOff : errorNote(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = async () => {
    const u = uiRef.current;
    if (u.phase !== 'incoming') return;
    stopRing.current?.(); stopRing.current = null;
    put({ ...u, phase: 'joining' });
    const s = await mic();
    if (!s) { void api(`/groupcalls/${u.id}/decline`, { method: 'POST', body: {} }).catch(() => {}); return; }
    stream.current = s;
    try { await enter(await api<Joined>(`/groupcalls/${u.id}/join`, { method: 'POST', body: {} }), s); }
    catch (e) { endWith(errorNote(e)); }
  };
  const decline = () => {
    const u = uiRef.current;
    void api(`/groupcalls/${u.id}/decline`, { method: 'POST', body: {} }).catch(() => {});
    endWith();
  };
  function leave(note?: string) {
    const u = uiRef.current;
    if (u.phase === 'idle' || u.phase === 'ended') return;
    void fetch(`/api/groupcalls/${encodeURIComponent(u.id)}/leave`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    if (u.phase !== 'incoming') sound.ended();
    if (u.state) markActive({ ...u.state, participants: u.state.participants.filter(p => p.id !== meRef.current) }, u.circle);
    endWith(note);
  }
  const toggleMute = () => {
    const on = !mutedRef.current; mutedRef.current = on; setMuted(on); session.current?.setMuted(on);
    const u = uiRef.current;   // the others see the crossed mic at once, not at the next "still here"
    if (u.phase === 'in') void api<{ call: GroupCallState }>(`/groupcalls/${u.id}/beat`, { method: 'POST', body: { muted: on } }).then(r => onState(r.call)).catch(() => {});
  };
  const ring = (users: number[]) => {
    const u = uiRef.current;
    void api<{ rung: number[] }>(`/groupcalls/${u.id}/ring`, { method: 'POST', body: { users } }).catch(() => {});
  };

  // The call channel: ringing, who is in the call, the end.
  useEffect(() => calls.on(f => {
    const u = uiRef.current;
    if (f.t.startsWith('gcall_')) void askMe();
    if (f.t === 'gcall_ring') {
      if (u.phase !== 'idle' && u.phase !== 'ended') return;   // the server does not ring someone in a call; a second tab may
      clearTimeout(timers.current.ended);
      put({ ...IDLE, phase: 'incoming', id: f.call, circle: f.circle, title: f.title ?? '', kind: f.kind ?? 'group', photo: f.photo ?? null, from: f.from });
      stopRing.current?.(); stopRing.current = sound.ringtone();
    } else if (f.t === 'gcall_stop') {
      if (u.phase === 'incoming' && u.id === f.call) endWith();
    } else if (f.t === 'gcall_sig') {
      if (u.id === f.call && (u.phase === 'in' || u.phase === 'joining')) {
        if (session.current) session.current.signal?.(Number(f.from), f.sig);
        else if (earlySig.current.length < 200) earlySig.current.push({ call: f.call, from: Number(f.from), sig: f.sig });
      }
    } else if (f.t === 'gcall_state' && f.call?.id) {
      onState(f.call as GroupCallState);
    } else if (f.t === 'gcall_end') {
      if (u.id === f.call && (u.phase === 'in' || u.phase === 'joining')) {
        sound.ended();
        endWith(f.reason === 'no_answer' ? c.noAnswer : f.reason === 'removed' || f.reason === 'lost' ? c.lost : undefined);
      }
      if (u.state) markActive(null, u.state.circle);
    }
  }), [put, endWith, onState, markActive, c, askMe]);

  // Closing the page leaves the call (the server would notice after 35 s anyway).
  useEffect(() => {
    const bye = () => { const u = uiRef.current; if (u.phase === 'in' || u.phase === 'joining') { session.current?.leave(); session.current = null; } if (u.phase === 'in' || u.phase === 'joining') void fetch(`/api/groupcalls/${encodeURIComponent(u.id)}/leave`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: '{}' }); };
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  }, []);

  const check = useCallback((circle: number) => {
    api<{ call: GroupCallState | null }>(`/groupcalls/active?circle=${circle}`).then(r => markActive(r.call, circle)).catch(() => {});
  }, [markActive]);

  const busy = ui.phase !== 'idle' && ui.phase !== 'ended';
  return (
    <GroupCtx.Provider value={{ start, busy, active, check }}>
      {children}
      {ui.phase !== 'idle' && <GroupWindow ui={ui} me={me} now={now} muted={muted} speaking={speaking} quality={quality} members={members}
        onAccept={accept} onDecline={decline} onLeave={() => leave()} onMute={toggleMute} onRing={ring} onClose={() => endWith()}
        onSpeaker={id => session.current?.setSpeaker(id)}
        onMic={async id => {
          try {
            const next = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
            await session.current?.replaceTrack(next.getAudioTracks()[0]!);
            stream.current?.getTracks().forEach(x => x.stop()); stream.current = next;
          } catch { /* the old microphone stays */ }
        }} />}
    </GroupCtx.Provider>
  );
}

interface WinProps {
  ui: Ui; me: number | null; now: number; muted: boolean; speaking: number[]; quality: 'good' | 'weak' | 'bad' | null; members: CircleDetail['members'];
  onAccept(): void; onDecline(): void; onLeave(): void; onMute(): void; onRing(users: number[]): void; onClose(): void; onSpeaker(id: string): void; onMic(id: string): void;
}

const PANEL_W = 480;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The group call window, built as the one-to-one window (CallUi.tsx): small and draggable over the chat list, or large. */
function GroupWindow(p: WinProps) {
  const { t } = useI18n();
  const c = t.calls;
  const { ui } = p;
  const [big, setBig] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [pop, setPop] = useState<null | 'devices' | 'info' | 'add'>(null);
  const [devices, setDevices] = useState<{ mics: MediaDeviceInfo[]; outs: MediaDeviceInfo[] }>({ mics: [], outs: [] });
  const [micId, setMicId] = useState('default');
  const [outId, setOutId] = useState('default');
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  const [pane, setPane] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const measure = () => { const r = document.querySelector('aside')?.getBoundingClientRect(); setPane(r && r.width >= 280 ? { left: r.left, width: r.width } : null); };
    measure(); window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  useEffect(() => {
    const fit = () => setPos(q => { const el = box.current; if (!q || !el) return q; return { x: clamp(q.x, 0, window.innerWidth - el.offsetWidth), y: clamp(q.y, 0, window.innerHeight - el.offsetHeight) }; });
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    if (!pop) return;
    const off = (e: PointerEvent) => { if (!(e.target as Element)?.closest?.('[data-call-pop]')) setPop(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(null); };
    window.addEventListener('pointerdown', off, true); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc); };
  }, [pop]);
  useEffect(() => { if (ui.phase !== 'in') setPop(null); }, [ui.phase]);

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

  const s = ui.state;
  const people = s?.participants ?? [];
  const ringingPeople = (s?.ringing ?? []).map(id => p.members.find(m => m.id === id) ?? { id, name: '…', avatarAt: null });
  const others = people.filter(x => x.id !== p.me);
  const secs = s ? Math.max(0, Math.floor((p.now - Date.parse(s.startedAt)) / 1000)) : 0;
  const status = ui.phase === 'incoming' ? (ui.from ? c.groupFrom.replace('{name}', ui.from.name) : c.groupIncoming)
    : ui.phase === 'joining' ? c.connecting
    : ui.phase === 'ended' ? (ui.note ?? c.ended)
    : !others.length ? (s?.ringing.length ? c.ringing : c.waiting)
    : `${clock(secs)} · ${c.inCallN.replace('{n}', String(people.length))}`;
  const addable = p.members.filter(m => !people.some(x => x.id === m.id) && !(s?.ringing ?? []).includes(m.id) && m.id !== p.me);
  const q = p.quality ? { good: c.qGood, weak: c.qWeak, bad: c.qBad }[p.quality] : null;
  const nameOf = (x: { id: number; name: string }) => (x.id === p.me ? c.you : x.name);

  const style: CSSProperties = big
    ? (narrow ? { inset: 0 } : pos ? { left: pos.x, top: pos.y } : { left: 'max(0px, calc(50% - min(325px, 48vw)))', top: 'max(0px, calc(50% - min(295px, 46vh)))' })
    : pos ? { left: pos.x, top: pos.y }
    : narrow ? { left: 8, right: 8, bottom: 72 }
    : pane ? { left: pane.left + 8, width: pane.width - 16, bottom: 8 } : { insetInlineStart: 76, bottom: 12, width: PANEL_W };

  const pill = 'h-8 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)]';
  const dark = 'bg-[#2e3030] text-[#e9edef] hover:bg-[#3b3d3d]';
  const iconBtn = (label: string, icon: Parameters<typeof Icon>[0]['name'], onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" aria-label={label} title={label} onClick={onClick} {...extra}
      className="w-10 h-10 rounded-full flex items-center justify-center text-[#e9edef] hover:bg-white/10 disabled:opacity-40 transition-colors duration-[var(--dur-instant)]"><Icon name={icon} className="w-[22px] h-[22px]" /></button>
  );
  const endBtn = (
    <button type="button" aria-label={c.hangUp} title={c.hangUp} onClick={p.onLeave} data-testid="gcall-leave"
      className={`${pill} ${big ? 'h-10 w-[70px]' : 'w-16'} bg-[#e0303c] text-white hover:bg-[#c8232f]`}><Icon name="call-end" className="w-6 h-6" /></button>
  );
  const videoPill = (
    <button type="button" aria-disabled="true" aria-label={c.noVideo} title={c.noVideo} onClick={() => setPop(pop === 'info' ? null : 'info')}
      className={`${pill} ${big ? 'h-10 w-[72px]' : 'w-[58px]'} gap-0.5 bg-white text-[#1d1f1f] cursor-not-allowed opacity-95`}>
      <Icon name="video-off" className="w-5 h-5" /><Icon name="caret" className="w-4 h-4 opacity-40" />
    </button>
  );
  const micPill = (
    <span className={`${pill} ${big ? 'h-10' : ''} ${p.muted ? 'bg-white text-[#1d1f1f]' : 'bg-[#2e3030] text-[#e9edef]'} overflow-hidden`}>
      <button type="button" onClick={p.onMute} aria-pressed={p.muted} aria-label={p.muted ? c.unmute : c.mute} title={p.muted ? c.unmute : c.mute} data-testid="gcall-mute"
        className={`h-full ps-3 pe-1 flex items-center ${p.muted ? 'hover:bg-black/5' : 'hover:bg-white/10'}`}><Icon name={p.muted ? 'mic-off' : 'mic'} className="w-5 h-5" /></button>
      <button type="button" onClick={openDevices} aria-label={c.devices} title={c.devices} aria-expanded={pop === 'devices'}
        className={`h-full pe-2.5 ps-0.5 flex items-center ${p.muted ? 'hover:bg-black/5' : 'hover:bg-white/10'}`}><Icon name="caret" className="w-4 h-4" /></button>
    </span>
  );
  const addBtn = iconBtn(c.addPeople, 'user-plus', () => setPop(pop === 'add' ? null : 'add'), { 'aria-expanded': pop === 'add', disabled: ui.phase !== 'in', 'data-testid': 'gcall-add' });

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
          {q && <p className="mt-3 inline-flex items-center gap-1.5 text-[13px]"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${p.quality === 'good' ? 'bg-green-400' : p.quality === 'weak' ? 'bg-amber-400' : 'bg-red-400'}`} />{q}</p>}
        </div>
      )}
      {pop === 'add' && (
        <div data-call-pop role="menu" aria-label={c.addPeople} className={`${popBox} ${big ? 'bottom-[72px] left-1/2 -translate-x-1/2' : 'bottom-[calc(100%+8px)] start-3'} w-[300px] max-h-[min(320px,60vh)] overflow-auto py-1`}>
          <p className="px-4 pt-2 pb-1 text-[13px] text-[#8d9598]">{c.addPeople}</p>
          {addable.length ? addable.map(m => (
            <button key={m.id} type="button" role="menuitem" onClick={() => { p.onRing([m.id]); setPop(null); }}
              className="w-full text-start px-4 py-2 text-[14px] flex items-center gap-3 hover:bg-white/5">
              <PersonAvatar id={m.id} name={m.name} avatarAt={m.avatarAt} className="w-8 h-8 text-body" />
              <span className="truncate flex-1"><bdi>{m.name}</bdi></span>
              <Icon name="call" className="w-4 h-4 text-[#21c063]" />
            </button>
          )) : <p className="px-4 py-3 text-[14px] text-[#8d9598]">{c.everyoneIn}</p>}
        </div>
      )}
    </>
  );

  const groupFace = (cls: string) => <Avatar name={ui.title || '?'} kind={ui.kind} photo={ui.photo} className={cls} />;
  const face = (x: { id: number; name: string; avatarAt?: string | null }, cls: string, opts: { talking?: boolean; dim?: boolean } = {}) => (
    <span className={`relative inline-flex shrink-0 rounded-full ring-[3px] ${opts.talking ? 'ring-[#21c063]' : 'ring-transparent'} ${opts.dim ? 'opacity-50' : ''} transition-shadow`}>
      <PersonAvatar id={x.id} name={x.name || '?'} avatarAt={x.avatarAt} className={cls} />
    </span>
  );
  const mutedBadge = (cls: string) => <span className={`absolute rounded-full bg-[#1d1f1f]/90 flex items-center justify-center ${cls}`}><Icon name="mic-off" className="w-3.5 h-3.5 text-[#e9edef]" /></span>;

  const ended = ui.phase === 'ended';
  const controls = ui.phase === 'incoming' ? (
    <div className="flex items-center justify-end gap-3">
      <button type="button" onClick={p.onDecline} aria-label={c.decline} title={c.decline} className={`${pill} w-16 bg-[#e0303c] text-white hover:bg-[#c8232f]`}><Icon name="call-end" className="w-6 h-6" /></button>
      <button type="button" onClick={p.onAccept} aria-label={c.accept} title={c.accept} data-testid="gcall-accept" className={`${pill} w-16 bg-[#21c063] text-[#0b141a] hover:bg-[#1daa56]`}><Icon name="call" className="w-5 h-5" /></button>
    </div>
  ) : ended ? (
    <div className="flex items-center justify-end"><button type="button" onClick={p.onClose} className={`${pill} ${dark} px-4 text-[14px]`}>{c.close}</button></div>
  ) : big ? (
    <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-3">
      <div className="flex items-center gap-2">{videoPill}{micPill}</div>
      {addBtn}
      <div className="flex items-center justify-end gap-2">{iconBtn(c.shrink, 'shrink', toggleBig)}{endBtn}</div>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      {videoPill}{micPill}
      <span className="flex-1" />
      {addBtn}
      {!narrow && iconBtn(c.expand, 'expand', toggleBig)}
      {iconBtn(c.more, 'more', () => setPop(pop === 'info' ? null : 'info'), { 'aria-expanded': pop === 'info' })}
      {endBtn}
    </div>
  );

  // Large: one tile per person, as WhatsApp's group call (the face in the middle, the name at the bottom, a crossed mic when muted,
  // a green ring while they speak); the ones still being rung are dimmed and say so.
  const n = people.length + ringingPeople.length;
  // One width for every tile, chosen by how many there are (1 · 2 · 3–4 · 5–6 · 7–9 · more), each 4:3, the whole set centred
  // in the window, as WhatsApp lays out a group call.
  const tileW = n <= 1 ? 'w-[min(78%,440px)]' : n <= 4 ? 'w-[calc(50%-4px)]' : n <= 9 ? 'w-[calc(33.333%-6px)]' : 'w-[calc(25%-6px)]';
  const faceSize = n <= 2 ? 'w-[88px] h-[88px] text-4xl' : n <= 6 ? 'w-[64px] h-[64px] text-2xl' : 'w-[48px] h-[48px] text-xl';
  const tile = (x: { id: number; name: string; avatarAt?: string | null }, o: { muted?: boolean; talking?: boolean; ringing?: boolean }) => (
    <li key={`${o.ringing ? 'r' : ''}${x.id}`} data-testid={o.ringing ? undefined : 'gcall-tile'}
      className={`relative ${tileW} aspect-[4/3] max-h-full rounded-2xl bg-[#2a2d2d] flex items-center justify-center ${o.talking ? 'outline outline-[3px] -outline-offset-[3px] outline-[#21c063]' : ''}`}>
      {face(x, faceSize, { dim: o.ringing })}
      <span className="absolute bottom-2 start-3 end-10 text-[13px] truncate">
        <bdi>{nameOf(x)}</bdi>{o.ringing && <span className="text-[#8d9598]"> · {c.ringing}</span>}
      </span>
      {o.muted && mutedBadge('top-2 end-2 w-7 h-7')}
    </li>
  );

  return (
    <div ref={box} role="dialog" aria-label={`${c.groupTitle}: ${ui.title}`} data-testid="gcall-window"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={`fixed z-[70] select-none touch-none text-[#e9edef] bg-[#1d1f1f] border border-white/10 shadow-[0_12px_40px_rgb(0_0_0/0.45)] animate-scale-in
        ${big ? (narrow ? 'flex flex-col' : 'w-[min(650px,96vw)] h-[min(590px,92vh)] rounded-[22px] flex flex-col') : 'rounded-[22px] p-4'}
        ${drag.current ? 'cursor-grabbing' : 'cursor-grab'}`}
      style={{ ...(big || narrow ? {} : { width: pane ? pane.width - 16 : PANEL_W, maxWidth: 'calc(100vw - 16px)' }), ...style }}>
      {pops}
      {big ? (<>
        <div className="flex items-center gap-3 p-4">
          {groupFace('w-10 h-10 text-header')}
          <div className="min-w-0 flex-1">
            <p className="text-[16px] truncate"><bdi>{ui.title}</bdi></p>
            <p role="status" className="text-[13px] text-[#8d9598] tabular-nums truncate">{status}</p>
          </div>
          <button type="button" aria-label={c.encrypted} title={c.encrypted} onClick={() => setPop(pop === 'info' ? null : 'info')} className="w-10 h-10 rounded-full flex items-center justify-center text-[#8d9598] hover:bg-white/10"><Icon name="lock" className="w-[22px] h-[22px]" /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto px-3">
          {ui.phase === 'incoming' || ended || ui.phase === 'joining'
            ? <div className="h-full flex flex-col items-center justify-center text-center">{groupFace('w-[110px] h-[110px] text-5xl')}<p className="mt-4 text-[17px] font-medium"><bdi>{ui.title}</bdi></p><p className="mt-1 text-[15px] text-[#8d9598]">{status}</p></div>
            : <ul className="min-h-full flex flex-wrap content-center items-center justify-center gap-2 py-1">
                {people.map(x => tile(x, { muted: x.muted, talking: p.speaking.includes(x.id) }))}
                {ringingPeople.map(x => tile(x, { ringing: true }))}
              </ul>}
        </div>
        <div className="p-3">{controls}</div>
      </>) : (<>
        <div className="relative flex items-start gap-4 mb-3">
          <span className="relative shrink-0">{ui.phase === 'incoming' && ui.from ? face(ui.from, 'w-12 h-12 text-xl') : groupFace('w-12 h-12 text-xl')}</span>
          <div className="flex-1 min-w-0 pt-0.5">
            <p className="text-[16px] truncate"><bdi>{ui.title}</bdi></p>
            <p role="status" data-testid="gcall-status" className={`text-[14px] tabular-nums ${ended ? 'text-[#e9edef]/80 leading-snug' : 'text-[#8d9598] truncate'}`}>{status}</p>
            {ui.phase === 'incoming' && <p className="mt-1 text-[12px] text-[#8d9598] leading-snug">{c.groupIncoming}</p>}
          </div>
          {ui.phase === 'in' && (people.length + ringingPeople.length > 0) && (
            // Who is in the call, overlapped as WhatsApp's small call window shows them (a green ring on whoever speaks,
            // the ones still being rung faded), then "+N".
            <ul className="flex items-center ps-2 pt-1 shrink-0" aria-label={c.inCallN.replace('{n}', String(people.length))}>
              {[...people.map(x => ({ x, ringing: false })), ...ringingPeople.map(x => ({ x, ringing: true }))].slice(0, 4).map(({ x, ringing }) => (
                <li key={`${ringing ? 'r' : ''}${x.id}`} title={ringing ? `${x.name} · ${c.ringing}` : nameOf(x)}
                  className={`relative -ms-2 rounded-full ring-2 ${!ringing && p.speaking.includes(x.id) ? 'ring-[#21c063]' : 'ring-[#1d1f1f]'} ${ringing ? 'opacity-50' : ''}`}>
                  <PersonAvatar id={x.id} name={x.name || '?'} avatarAt={x.avatarAt} className="w-8 h-8 text-body" />
                  {'muted' in x && x.muted && <span className="absolute -bottom-1 -end-1 w-4 h-4 rounded-full bg-[#1d1f1f] flex items-center justify-center"><Icon name="mic-off" className="w-3 h-3 text-[#e9edef]" /></span>}
                </li>
              ))}
              {people.length + ringingPeople.length > 4 && <li className="-ms-2 w-8 h-8 rounded-full ring-2 ring-[#1d1f1f] bg-[#3b3d3d] text-[12px] flex items-center justify-center">+{people.length + ringingPeople.length - 4}</li>}
            </ul>
          )}
          {ui.phase === 'in' && (
            <button type="button" aria-label={c.encrypted} title={c.encrypted} onClick={() => setPop(pop === 'info' ? null : 'info')} className="w-9 h-9 -mt-1 rounded-full flex items-center justify-center text-[#8d9598] hover:bg-white/10"><Icon name="lock" className="w-5 h-5" /></button>
          )}
        </div>
        {controls}
      </>)}
    </div>
  );
}

/** The call button of a group chat's header: a green "Join" while a call is going on there, else the handset. */
export function GroupCallButton({ circle, title, kind, photo, watch = true }: { circle: number; title: string; kind: string; photo?: number | null; /** Ask the server every 20 s whether a call is going on (the chat header; not the rows of the Calls page). */ watch?: boolean }) {
  const { t } = useI18n();
  const { start, busy, active, check } = useGroupCalls();
  useEffect(() => {
    if (!watch) return;
    check(circle);
    const i = setInterval(() => check(circle), 20_000);
    // A call's end leaves its line in the chat: that message is the cue to look again (the "Join" goes at once).
    const off = live.on(f => { if (f.t === 'msg' && f.circle === circle && String((f.m as { body?: string })?.body ?? '').includes('"k":"groupCall')) check(circle); });
    return () => { clearInterval(i); off(); };
  }, [circle, check, watch]);
  const going = active.get(circle);
  if (going && !busy) return (
    <button type="button" onClick={() => start(circle, { title, kind, photo })} data-testid="gcall-join"
      className="h-8 px-3 rounded-full flex items-center gap-1.5 bg-[#21c063] text-[#0b141a] text-[14px] font-medium hover:bg-[#1daa56] transition-colors">
      <Icon name="call" className="w-4 h-4" />{t.calls.join}<span className="text-[12px] opacity-80 tabular-nums">· {going.participants.length}</span>
    </button>
  );
  return <button className="w-9 h-9 rounded-full flex items-center justify-center text-muted hover:bg-green-soft/60 hover:text-green disabled:opacity-50 transition-colors duration-[var(--dur-instant)]"
    disabled={busy} onClick={() => start(circle, { title, kind, photo })} aria-label={t.calls.groupTitle} title={t.calls.groupTitle} data-testid="gcall-button"><Icon name="call" className="w-5 h-5" /></button>;
}
