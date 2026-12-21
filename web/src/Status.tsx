// Status, as WhatsApp Web's: My status at the top of the list pane, then the people who shared one (Recent, Viewed,
// Muted updates), each picture ringed with one arc per status (green unseen, grey seen). A filter shows everyone,
// family or friends. Posting is words on a colour, a photo, a short video or a voice note, for 24 hours, to family,
// friends or both, and to the people the poster's Status privacy allows. The viewer covers the window, as on WhatsApp
// Web: bars along the top, click the sides or press the arrow keys to move, space to pause, Escape to close. My own
// statuses show who saw them and can be forwarded or deleted. Server: server/routes/status.ts (the phone's twin is
// mobile/src/Status.tsx). TAM-10.

import { PaneHead, HeadButton, Chips, SectionTitle, WaRow, PaneWelcome } from './WaParts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, toDate, type CircleSummary } from './api';
import { useI18n, intlLocale } from './i18n';
import { Icon, type IconName } from './icons';
import { PersonAvatar } from './Groups';
import { Dialog, SheetHead } from './Dialog';
import { askConfirm, tellUser } from './confirm';
import { live } from './live';
import { VideoTrim, canEditVideo } from './VideoEdit';
import { prepare } from './media';
import { Spinner } from './States';
import type { Card } from '../../core/chat-types';

export type Audience = 'family' | 'friends' | 'all';
export interface StatusItem {
  id: number; kind: 'text' | 'image' | 'video' | 'voice'; body: string | null; bg: string | null; width: number | null; height: number | null;
  durationMs: number | null; hasThumb?: boolean; createdAt: string; expiresAt: string; audience: Audience; viewed?: boolean; views?: number;
  /** Mine: how many liked it. Someone else's: whether I did. */ likes?: number; liked?: boolean;
  /** The people it @mentions (TAM-10): each gets a push. */ mentions?: number[];
}
export interface StatusPerson { user: { id: number; name: string; avatarAt: string | null }; family: boolean; friend: boolean; muted?: boolean; items: StatusItem[]; unseen: number; lastAt: string }
interface Feed { mine: StatusItem[]; feed: StatusPerson[] }
type Filter = 'all' | 'family' | 'friends';
interface Person { id: number; name: string; avatarAt: string | null }

/** A text or voice status's colours, by name (the server keeps the name). The same as the phone's. */
export const BACKGROUNDS: Record<string, string> = {
  green: '#1b7a4b', teal: '#0f7380', blue: '#2b57a6', purple: '#6a4c9c', rose: '#a8355a', amber: '#a86d12', slate: '#3b4652',
};
const BG_KEYS = Object.keys(BACKGROUNDS);
const bgOf = (k: string | null | undefined) => BACKGROUNDS[k ?? 'green'] ?? BACKGROUNDS.green;
const IMAGE_MS = 6000, TEXT_MS = 6000;
const MAX_VIDEO_MS = 90_000, MAX_VOICE_MS = 60_000;
const QUICK = ['😍', '😂', '🙏'];
const FEED_KEY = 'tamtim.status';
const AUD_KEY = 'tamtim.status.audience';

/** "5 minutes ago", in the reader's language (a status is never older than a day). */
function ago(s: string, lang: string): string {
  const mins = Math.round((Date.now() - toDate(s).getTime()) / 60000);
  try {
    const rtf = new Intl.RelativeTimeFormat(intlLocale(lang), { numeric: 'auto' });
    return mins < 60 ? rtf.format(-Math.max(0, mins), 'minute') : rtf.format(-Math.round(mins / 60), 'hour');
  } catch { return toDate(s).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' }); }
}
const savedFeed = (me: number): Feed | null => { try { const s = JSON.parse(localStorage.getItem(FEED_KEY) ?? 'null'); return s?.user === me ? s.feed : null; } catch { return null; } };
const fill = (s: string, n: number | string, key = '{n}') => s.replace(key, String(n));

/** The ring around a picture: one arc per status, green while unseen, grey once seen. */
export function StatusRing({ seen, size = 48, children }: { seen: boolean[]; size?: number; children: React.ReactNode }) {
  const stroke = 2.5, pad = 3, box = size + (stroke + pad) * 2, r = (box - stroke) / 2, C = 2 * Math.PI * r;
  const n = Math.max(1, seen.length), gap = n > 1 ? Math.min(6, C / n / 3) : 0, seg = C / n - gap;
  return (
    <span className="relative shrink-0 inline-flex items-center justify-center" style={{ width: box, height: box }}>
      <svg width={box} height={box} className="absolute inset-0 -rotate-90" aria-hidden>
        {Array.from({ length: n }, (_, i) => (
          <circle key={i} cx={box / 2} cy={box / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
            className={seen[i] ? 'stroke-[var(--color-line)]' : 'stroke-[var(--color-green)]'}
            strokeDasharray={`${Math.max(0.1, seg)} ${C}`} strokeDashoffset={-(i * C) / n - gap / 2} />
        ))}
      </svg>
      {children}
    </span>
  );
}

/** A small picture of one status, for the list rows: the photo's thumbnail, or its colour. */
function StatusFace({ item, size = 48 }: { item: StatusItem; size?: number }) {
  const style = { width: size, height: size };
  if (item.kind === 'image') return <img src={`/api/status/${item.id}/media`} alt="" style={style} className="rounded-full object-cover" />;
  if (item.kind === 'video' && item.hasThumb) return <img src={`/api/status/${item.id}/thumb`} alt="" style={style} className="rounded-full object-cover" />;
  return (
    <span style={{ ...style, background: item.kind === 'video' ? '#222' : bgOf(item.bg) }} className="rounded-full flex items-center justify-center text-white overflow-hidden">
      {item.kind === 'text' ? <span className="text-[7px] leading-[9px] font-bold text-center px-1 line-clamp-3">{item.body}</span>
        : <Icon name={item.kind === 'voice' ? 'mic' : 'video'} className="w-5 h-5" />}
    </span>
  );
}

/**
 * The Updates list: what the list pane shows on the Status page (or the whole page on a phone-sized window). Everything
 * it opens (the viewer, the composer, privacy) covers the window, as WhatsApp Web's does.
 */
export function Updates({ meId, meName, meAvatar, onBack }: { meId: number; meName: string; meAvatar?: string | null; onBack?: () => void }) {
  const { t, lang } = useI18n();
  const [feed, setFeed] = useState<Feed | null>(() => savedFeed(meId));
  const [filter, setFilter] = useState<Filter>('all');
  const [failed, setFailed] = useState(false);
  const [compose, setCompose] = useState<null | 'text' | 'voice' | { files: File[] }>(null);
  const [watching, setWatching] = useState<null | { people: StatusPerson[]; at: number; mine?: boolean }>(null);
  const [menu, setMenu] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [mutedOpen, setMutedOpen] = useState(false);
  const [mute, setMute] = useState<StatusPerson | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const f = await api<Feed>('/status');
      setFeed(f); setFailed(false);
      try { localStorage.setItem(FEED_KEY, JSON.stringify({ user: meId, feed: f })); } catch { /* full: shown without a saved copy next time */ }
    } catch { setFailed(true); setFeed(f => f ?? { mine: [], feed: [] }); }
  }, [meId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => live.on(f => { const k = (f as { t?: string }).t; if (k === 'status' || k === 'status_view') void load(); }), [load]);
  // A notification ("X liked your status") brings the page back to the front: refresh.
  useEffect(() => { const h = () => { if (document.visibilityState === 'visible') void load(); }; document.addEventListener('visibilitychange', h); return () => document.removeEventListener('visibilitychange', h); }, [load]);

  const shown = useMemo(() => (feed?.feed ?? []).filter(x => filter === 'all' || (filter === 'family' ? x.family : x.friend)), [feed, filter]);
  const recent = shown.filter(x => x.unseen > 0 && !x.muted);
  const viewed = shown.filter(x => x.unseen === 0 && !x.muted);
  const muted = shown.filter(x => x.muted);
  const mine = feed?.mine ?? [];
  const minePerson: StatusPerson = { user: { id: meId, name: meName, avatarAt: meAvatar ?? null }, family: false, friend: false, items: mine, unseen: 0, lastAt: mine.at(-1)?.createdAt ?? '' };

  const open = (list: StatusPerson[], at: number) => setWatching({ people: list, at });
  const row = (p: StatusPerson, list: StatusPerson[], i: number) => (
    <WaRow key={p.user.id} onClick={() => open(list, i)} onMenu={() => setMute(p)} menuLabel={t.st.mute ?? t.chatOptions}
      avatar={<StatusRing seen={p.items.map(x => !!x.viewed)}><PersonAvatar id={p.user.id} name={p.user.name} avatarAt={p.user.avatarAt} className="w-[38px] h-[38px] text-body" /></StatusRing>}
      title={<span className={p.muted ? 'opacity-60' : ''}><bdi>{p.user.name}</bdi></span>}
      sub={<span className="truncate">{ago(p.lastAt, lang)}</span>} />
  );
  const section = (label: string, list: StatusPerson[]) => list.length ? (
    <section>
      <SectionTitle>{label}</SectionTitle>
      <ul className="wa-list">{list.map((p, i) => row(p, list, i))}</ul>
    </section>
  ) : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <PaneHead title={t.st.title} onBack={onBack}>
        <span className="relative">
          <HeadButton icon="plus-circle" label={t.st.add} onClick={() => setMenu(m => !m)} expanded={menu} />
          {menu && (
            <>
              <button aria-hidden tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(false)} />
              <ul role="menu" className="absolute end-0 top-11 z-40 min-w-[220px] rounded-xl bg-[var(--color-menu,var(--color-paper))] shadow-e3 py-2 animate-fade-in">
                {([['image', t.st.photo, () => pick.current?.click()], ['pen', t.st.text, () => setCompose('text')], ['mic', t.st.voice, () => setCompose('voice')]] as Array<[IconName, string, () => void]>).map(([icon, label, go]) => (
                  <li key={label}><button role="menuitem" className="w-full flex items-center gap-3 px-4 py-2.5 text-body text-ink hover:bg-[var(--color-selected)]" onClick={() => { setMenu(false); go(); }}>
                    <Icon name={icon} className="w-5 h-5 text-muted" />{label}</button></li>
                ))}
              </ul>
            </>
          )}
        </span>
        <HeadButton icon="more" label={t.st.privacy} onClick={() => setPrivacy(true)} />
        <input ref={pick} type="file" accept="image/*,video/*" multiple hidden onChange={e => { const files = [...(e.target.files ?? [])].slice(0, 10); e.target.value = ''; if (files.length) setCompose({ files }); }} />
      </PaneHead>

      <div className="flex-1 min-h-0 overflow-y-auto pb-6">
        {/* My status: add one, or watch mine. */}
        <ul className="wa-list">
          <WaRow onClick={() => mine.length ? setWatching({ people: [minePerson], at: 0, mine: true }) : pick.current?.click()}
            avatar={<span className="relative">
              {mine.length
                ? <StatusRing seen={mine.map(() => true)}><PersonAvatar id={meId} name={meName} avatarAt={meAvatar} className="w-[38px] h-[38px] text-body" /></StatusRing>
                : <PersonAvatar id={meId} name={meName} avatarAt={meAvatar} className="w-[49px] h-[49px] text-title" />}
              {!mine.length && <span className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-green text-white border-2 border-paper flex items-center justify-center"><Icon name="plus" className="w-3 h-3" /></span>}
            </span>}
            title={t.st.mine}
            sub={<span className="truncate">{mine.length ? ago(mine.at(-1)!.createdAt, lang) : t.st.addHint}</span>} />
        </ul>

        {/* Family / friends filter (Tamtim's audiences). */}
        <Chips<Filter> value={filter} onChange={setFilter} items={[['all', t.filterAll], ['family', t.st.family], ['friends', t.st.friends]]} />

        {feed && !recent.length && !viewed.length && !muted.length ? (
          <div className="px-6 py-10 text-center">
            <p className="text-body text-ink font-medium">{t.st.noneTitle}</p>
            <p className="mt-1 text-preview text-muted">{failed ? t.errors.network : t.st.noneBody}</p>
          </div>
        ) : null}
        {section(t.st.recent, recent)}
        {section(t.st.viewed, viewed)}
        {muted.length > 0 && (
          <section>
            <SectionTitle onClick={() => setMutedOpen(o => !o)} open={mutedOpen}>{t.st.muted}</SectionTitle>
            {mutedOpen && <ul className="wa-list">{muted.map((p, i) => row(p, muted, i))}</ul>}
          </section>
        )}
      </div>

      {watching && <Viewer people={watching.people} start={watching.at} mine={!!watching.mine} meId={meId} onClose={() => { setWatching(null); void load(); }} onChanged={load} onMute={p => setMute(p)} />}
      {compose && <Composer start={compose} onClose={() => setCompose(null)} onPosted={() => { setCompose(null); void load(); }} />}
      {privacy && <PrivacyDialog onClose={() => setPrivacy(false)} />}
      {mute && <MuteDialog person={mute} onClose={() => setMute(null)} onChanged={load} />}
    </div>
  );
}

/** What the big pane shows while the Status list is open and nothing is being watched (WhatsApp Web's). */
export function StatusWelcome() {
  const { t } = useI18n();
  return <PaneWelcome icon="status" title={t.st.welcome} body={t.st.welcomeBody} foot={t.st.lasts} footIcon="clock" />;
}

// ---- the viewer ---------------------------------------------------------------------------------------------------

function Viewer({ people, start, mine, meId, onClose, onChanged, onMute }: { people: StatusPerson[]; start: number; mine: boolean; meId: number; onClose: () => void; onChanged: () => void; onMute: (p: StatusPerson) => void }) {
  const { t, lang } = useI18n();
  const [names, setNames] = useState<Map<number, string>>(() => new Map());   // for the @names a status mentions
  useEffect(() => { api<Array<{ id: number; name: string }>>('/people').then(r => setNames(new Map(r.map(x => [x.id, x.name])))).catch(() => {}); }, []);
  const firstUnseen = (i: number) => Math.max(0, people[i]?.items.findIndex(x => !x.viewed) ?? 0);
  const [who, setWho] = useState(start);
  const [at, setAt] = useState(() => (mine ? 0 : firstUnseen(start)));
  const [paused, setPaused] = useState(false);
  const [hold, setHold] = useState(false);   // a panel, a dialog or the reply box is open: time stands still
  const [progress, setProgress] = useState(0);
  const [viewers, setViewers] = useState<null | Array<{ id: number; name: string; avatarAt: string | null; viewedAt: string; liked?: boolean }>>(null);
  const [forward, setForward] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const person = people[who];
  const item = person?.items[at];
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const stopped = paused || hold;

  const next = useCallback(() => {
    if (!person) return onClose();
    if (at + 1 < person.items.length) { setAt(at + 1); return; }
    if (who + 1 < people.length) { setWho(who + 1); setAt(mine ? 0 : firstUnseen(who + 1)); return; }
    onClose();
  }, [at, who, person, people.length, mine, onClose]);   // eslint-disable-line react-hooks/exhaustive-deps
  const prev = () => {
    if (at > 0) { setAt(at - 1); return; }
    if (who > 0) { setWho(who - 1); setAt(0); return; }
    setProgress(0);
  };

  // Each status starts from nothing and counts as seen (not mine: the server does not count the poster).
  useEffect(() => {
    if (!item) return;
    setProgress(0);
    if (!mine && !item.viewed && person.user.id !== meId) { item.viewed = true; void api(`/status/${item.id}/view`, { body: {} }).catch(() => {}); }
  }, [who, at]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Time: a photo or words run a clock; a video or a voice note follow their own playing.
  const timed = item && (item.kind === 'text' || item.kind === 'image');
  useEffect(() => {
    if (!item || !timed || stopped) return;
    const length = item.kind === 'image' ? IMAGE_MS : TEXT_MS;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      const step = (now - last) / length; last = now;
      setProgress(p => { const v = Math.min(1, p + step); if (v >= 1) queueMicrotask(next); return v; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [item?.id, timed, stopped, next]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = media.current; if (!el || timed) return;
    if (stopped) el.pause(); else void el.play().catch(() => {});
  }, [stopped, item?.id, timed]);

  // Keys, as WhatsApp Web: arrows move, space pauses, Escape closes (a panel first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea')) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
      if (e.key === 'Escape') { if (viewers) { setViewers(null); setHold(false); } else if (!forward) onClose(); }
      else if (e.key === 'ArrowRight') (document.dir === 'rtl' ? prev : next)();
      else if (e.key === 'ArrowLeft') (document.dir === 'rtl' ? next : prev)();
      else if (e.key === ' ') { e.preventDefault(); setPaused(p => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function showViewers() {
    if (!item) return;
    setHold(true);
    setViewers(await api<NonNullable<typeof viewers>>(`/status/${item.id}/viewers`).catch(() => []));
  }
  async function remove() {
    if (!item) return;
    setHold(true);
    if (!(await askConfirm(`${t.st.del}? ${t.st.delBody}`, { danger: true, confirmLabel: t.deleteWord }))) { setHold(false); return; }
    try { await api(`/status/${item.id}`, { method: 'DELETE' }); onChanged(); onClose(); }
    catch { setHold(false); void tellUser(t.errors.generic); }
  }
  function flash(s: string) { setNote(s); setTimeout(() => setNote(n => (n === s ? null : n)), 1800); }

  if (!person || !item) return null;
  const src = `/api/status/${item.id}/media`;
  return (
    <div role="dialog" aria-modal aria-label={t.st.title} className="fixed inset-0 z-50 bg-[#111b21] text-white flex flex-col animate-fade-in">
      {/* Bars, then who and when, and the buttons. */}
      <div className="relative z-10 w-full max-w-[560px] mx-auto px-3 pt-3">
        <div className="flex gap-1" dir="ltr">
          {person.items.map((_, i) => (
            <span key={i} className="flex-1 h-[3px] rounded bg-white/35 overflow-hidden">
              <span className="block h-full bg-white" style={{ width: `${(i < at ? 1 : i > at ? 0 : progress) * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <PersonAvatar id={person.user.id} name={person.user.name} avatarAt={person.user.avatarAt} className="w-10 h-10 text-body" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium"><bdi>{mine ? t.st.mine : person.user.name}</bdi></div>
            <div className="text-preview text-white/75">{ago(item.createdAt, lang)}</div>
          </div>
          <button aria-label={stopped ? t.st.play : t.st.pause} title={stopped ? t.st.play : t.st.pause} onClick={() => setPaused(p => !p)} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center">
            <Icon name={stopped ? 'play' : 'pause'} className="w-5 h-5" />
          </button>
          {!mine && person.user.id !== meId && (
            <button aria-label={person.muted ? t.st.unmute : t.st.mute} title={person.muted ? t.st.unmute : t.st.mute} onClick={() => { setHold(true); onMute(person); onClose(); }} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center">
              <Icon name="mute" className="w-5 h-5" />
            </button>
          )}
          {mine && (
            <>
              <button aria-label={t.st.forward} title={t.st.forward} onClick={() => { setHold(true); setForward(true); }} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center"><Icon name="forward" className="w-5 h-5" /></button>
              <button aria-label={t.st.del} title={t.st.del} onClick={() => { void remove(); }} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center"><Icon name="trash" className="w-5 h-5" /></button>
            </>
          )}
          <button aria-label={t.close} title={t.close} onClick={onClose} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center"><Icon name="x" className="w-6 h-6" /></button>
        </div>
      </div>

      {/* The status itself, with a click zone either side and arrows at the window's edges. */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center">
        <button aria-label={t.st.prev} onClick={prev} disabled={who === 0 && at === 0}
          className="absolute start-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-0 flex items-center justify-center"><Icon name="arrow-start" className="w-6 h-6" /></button>
        <button aria-label={t.st.next} onClick={next}
          className="absolute end-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"><Icon name="arrow-end" className="w-6 h-6" /></button>
        <div key={item.id} className="relative h-full w-full max-w-[560px] flex items-center justify-center animate-fade-in"
          onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
          {item.kind === 'text' ? (
            <div className="w-full h-full max-h-[min(100%,900px)] flex items-center justify-center px-10 rounded-lg" style={{ background: bgOf(item.bg) }}>
              <p dir="auto" className={`text-center font-bold whitespace-pre-wrap break-words ${(item.body?.length ?? 0) < 40 ? 'text-[34px] leading-[42px]' : (item.body?.length ?? 0) < 120 ? 'text-[27px] leading-[34px]' : 'text-[21px] leading-[30px]'}`}>{item.body}</p>
            </div>
          ) : item.kind === 'image' ? (
            <img src={src} alt={item.body ?? ''} className="max-w-full max-h-full object-contain select-none" draggable={false} />
          ) : item.kind === 'video' ? (
            <video ref={media} src={src} playsInline autoPlay className="max-w-full max-h-full"
              onTimeUpdate={e => { const v = e.currentTarget; if (v.duration) setProgress(v.currentTime / Math.min(v.duration, MAX_VIDEO_MS / 1000)); }}
              onEnded={next} onError={next} />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-6 rounded-lg" style={{ background: bgOf(item.bg) }}>
              <span className={`w-28 h-28 rounded-full bg-white/15 flex items-center justify-center ${stopped ? '' : 'animate-pulse'}`}><Icon name="mic" className="w-12 h-12" /></span>
              <audio ref={media} src={src} autoPlay onTimeUpdate={e => { const a = e.currentTarget; if (a.duration && Number.isFinite(a.duration)) setProgress(a.currentTime / a.duration); }} onEnded={next} onError={next} />
            </div>
          )}
        </div>
        {note && <span role="status" className="absolute top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 px-4 py-2 rounded-full bg-black/70 text-body inline-flex items-center gap-2"><Icon name="check" className="w-4 h-4" />{note}</span>}
      </div>

      {/* A caption, then the reply box (someone else's) or who saw it (mine). */}
      <div className="relative z-10 w-full max-w-[560px] mx-auto px-4 pb-5 pt-3 flex flex-col items-center gap-3">
        {item.kind !== 'text' && !!item.body && <p dir="auto" className="max-w-full px-4 py-2 rounded-xl bg-black/50 text-center text-body whitespace-pre-wrap">{item.body}</p>}
        {!!item.mentions?.length && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {item.mentions.map(id => <span key={id} className={`px-2.5 py-1 rounded-full text-preview ${id === meId ? 'bg-green text-white' : 'bg-white/10'}`}>@<bdi>{id === meId ? t.youLabel : names.get(id) ?? '…'}</bdi></span>)}
          </div>
        )}
        {mine ? (
          <button onClick={() => { void showViewers(); }} className="inline-flex items-center gap-2 px-4 h-10 rounded-full bg-white/10 hover:bg-white/20">
            <Icon name="eye" className="w-5 h-5" /><span className="font-medium tabular-nums">{item.views ?? 0}</span>
            {!!item.likes && <><Icon name="heart-fill" className="w-4 h-4 text-[var(--color-green)]" /><span className="tabular-nums">{item.likes}</span></>}
          </button>
        ) : person.user.id !== meId ? (
          <ReplyBar key={item.id} status={item} owner={person.user} onFocus={() => setHold(true)} onBlur={() => setHold(false)}
            onSent={() => flash(t.st.replySent)} onLiked={on => { item.liked = on; }} />
        ) : null}
      </div>

      {viewers !== null && (
        <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/40" onClick={() => { setViewers(null); setHold(false); }}>
          <div className="w-full max-w-[560px] max-h-[60vh] rounded-t-2xl bg-paper text-ink flex flex-col animate-slide-up" onClick={e => e.stopPropagation()}>
            <SheetHead title={viewers.length ? fill(t.st.viewsN, viewers.length) : t.st.views} onClose={() => { setViewers(null); setHold(false); }} />
            {viewers.length === 0 ? <p className="px-5 py-8 text-center text-muted">{t.st.noViews}</p> : (
              <ul className="overflow-y-auto px-2 pb-3">
                {viewers.map(v => (
                  <li key={v.id} className="flex items-center gap-3 px-3 py-2">
                    <PersonAvatar id={v.id} name={v.name} avatarAt={v.avatarAt} className="w-10 h-10 text-body" />
                    <span className="min-w-0 flex-1"><span className="block truncate"><bdi>{v.name}</bdi></span>
                      <span className="block text-preview text-muted">{toDate(v.viewedAt).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' })}</span></span>
                    {v.liked && <Icon name="heart-fill" className="w-5 h-5 text-green" aria-label={t.st.liked} />}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {forward && <ForwardDialog statusId={item.id} onClose={done => { setForward(false); setHold(false); if (done) flash(t.forwardSent); }} />}
    </div>
  );
}

/**
 * Under someone else's status, as WhatsApp's: the Reply box with the quick reactions inside it, and the heart beside
 * it. A reply or reaction reaches the poster in your private chat, with the status quoted; the heart is a like, seen
 * by the poster alone.
 */
function ReplyBar({ status, owner, onFocus, onBlur, onSent, onLiked }: { status: StatusItem; owner: Person; onFocus: () => void; onBlur: () => void; onSent: () => void; onLiked: (on: boolean) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [liked, setLiked] = useState(!!status.liked);
  const [burst, setBurst] = useState<string | null>(null);
  // A photo's small picture for the quote in the chat, made while it is looked at, so sending does not wait on it.
  const thumb = useRef<Promise<string | null> | null>(null);
  useEffect(() => { if (status.kind === 'image') thumb.current = smallJpeg(`/api/status/${status.id}/media`); }, [status.id, status.kind]);
  async function send(body: string) {
    const words = body.trim();
    if (!words || busy) return;
    setBusy(true);
    try {
      const pic = thumb.current ? await Promise.race([thumb.current, new Promise<null>(r => setTimeout(() => r(null), 1500))]) : null;
      await api(`/status/${status.id}/reply`, { body: { body: words, thumb: pic } });
      setText(''); onSent();
      (document.activeElement as HTMLElement | null)?.blur();
    } catch (e: any) {
      if (e?.code === 'encrypted_chat' && e.data?.circleId) { void tellUser(t.st.openChat).then(() => { location.hash = `/circle/${e.data.circleId}`; }); }
      else void tellUser(t.errors[e?.code] ?? t.errors.generic);
    } finally { setBusy(false); }
  }
  function react(e: string) { setBurst(e); setTimeout(() => setBurst(null), 900); void send(e); }
  function like() {
    const on = !liked;
    setLiked(on); onLiked(on);
    void api(`/status/${status.id}/like`, { body: { on } }).catch(() => { setLiked(!on); onLiked(!on); });
  }
  const typing = text.trim().length > 0;
  return (
    <div className="relative w-full flex items-center gap-2">
      {burst && <span aria-hidden className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-20 text-[72px] animate-scale-in">{burst}</span>}
      <div className="flex-1 flex items-center h-12 rounded-full ps-5 pe-1.5 bg-white/10 border border-white/25 focus-within:border-white/60">
        <input value={text} onChange={e => setText(e.target.value)} maxLength={2000} placeholder={`${t.st.reply.replace('…', '')} ${owner.name ? '· ' + owner.name : ''}`} aria-label={t.st.reply}
          onFocus={() => { setFocused(true); onFocus(); }} onBlur={() => { setFocused(false); onBlur(); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void send(text); } }}
          className="bare-input flex-1 min-w-0 bg-transparent outline-none text-white placeholder:text-white/65 text-body" />
        {!focused && !typing && QUICK.map(e => (
          <button key={e} onClick={() => react(e)} disabled={busy} aria-label={e} className="w-9 h-9 rounded-full text-[22px] hover:bg-white/10 active:scale-90 transition-transform">{e}</button>
        ))}
      </div>
      {typing ? (
        <button onClick={() => { void send(text); }} disabled={busy} aria-label={t.send} className="w-12 h-12 rounded-full bg-green text-white flex items-center justify-center">
          {busy ? <Spinner className="w-5 h-5" /> : <Icon name="send" className="w-5 h-5" />}
        </button>
      ) : (
        <button onClick={like} aria-label={liked ? t.st.unlike : t.st.like} aria-pressed={liked} title={t.st.like} className="w-12 h-12 rounded-full hover:bg-white/10 flex items-center justify-center">
          <Icon name={liked ? 'heart-fill' : 'heart'} className={`w-7 h-7 ${liked ? 'text-[var(--color-green)] animate-scale-in' : ''}`} />
        </button>
      )}
    </div>
  );
}

/** A picture as a small JPEG data URL (a few kilobytes), for the quote a status reply carries. */
async function smallJpeg(url: string): Promise<string | null> {
  try {
    const blob = await fetch(url, { credentials: 'same-origin' }).then(r => (r.ok ? r.blob() : Promise.reject(new Error('fetch'))));
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 140 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/jpeg', 0.5);
    return out.length <= 38_000 ? out : null;
  } catch { return null; }
}

// ---- posting ------------------------------------------------------------------------------------------------------

const readAudience = (): Audience => { try { const v = localStorage.getItem(AUD_KEY); return v === 'family' || v === 'friends' ? v : 'all'; } catch { return 'all'; } };

function AudiencePicker({ value, onChange }: { value: Audience; onChange: (a: Audience) => void }) {
  const { t } = useI18n();
  const opts: Array<[Audience, string, string]> = [['all', t.st.audAll, t.st.audAllNote], ['family', t.st.audFamily, t.st.audFamilyNote], ['friends', t.st.audFriends, t.st.audFriendsNote]];
  return (
    <label className="inline-flex items-center gap-2 h-10 ps-3 pe-2 rounded-full bg-black/40 text-white text-preview">
      <Icon name="group" className="w-4 h-4" /><span className="sr-only">{t.st.shareWith}</span>
      <select value={value} onChange={e => { const a = e.target.value as Audience; onChange(a); try { localStorage.setItem(AUD_KEY, a); } catch { /* kept for this post only */ } }}
        className="bg-transparent outline-none text-white [&>option]:text-ink" title={opts.find(o => o[0] === value)?.[2]}>
        {opts.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </label>
  );
}

function Composer({ start, onClose, onPosted }: { start: 'text' | 'voice' | { files: File[] }; onClose: () => void; onPosted: () => void }) {
  const { t } = useI18n();
  const [bg, setBg] = useState(() => BG_KEYS[Math.floor(Math.random() * BG_KEYS.length)]);
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<Audience>(readAudience);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<File[]>(() => (typeof start === 'object' ? start.files : []));
  const [captions, setCaptions] = useState<string[]>(() => files.map(() => ''));
  const [at, setAt] = useState(0);
  const [trimming, setTrimming] = useState(false);   // TAM-12: a video can be trimmed before it is posted, as in a chat
  const [mentions, setMentions] = useState<Person[]>([]);   // TAM-10: people the status @mentions
  const [picking, setPicking] = useState(false);
  const mentionIds = mentions.map(m => m.id);
  const urls = useMemo(() => files.map(f => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach(u => URL.revokeObjectURL(u)), [urls]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [busy, onClose]);
  const kind = typeof start === 'object' ? 'media' : start;

  async function postMedia() {
    setBusy(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const ms = f.type.startsWith('video/') ? await videoLength(f) : 0;
        if (ms > MAX_VIDEO_MS + 1000) throw Object.assign(new Error('long'), { code: 'video_too_long' });
        const p = await prepare(f);
        const form = new FormData();
        form.append('file', p.file); form.append('audience', audience);
        if (mentionIds.length) form.append('mentions', JSON.stringify(mentionIds));
        if (captions[i]?.trim()) form.append('caption', captions[i].trim());
        if (p.w) form.append('width', String(p.w)); if (p.h) form.append('height', String(p.h));
        if (ms) form.append('duration_ms', String(Math.round(ms)));
        if (p.thumb && f.type.startsWith('video/')) form.append('thumb', p.thumb, 'thumb.jpg');
        await api('/status/media', { form });
      }
      onPosted();
    } catch (e: any) { setBusy(false); void tellUser(e?.code === 'attachment_too_large' ? t.st.tooBig : t.errors[e?.code] ?? t.errors.generic); }
  }
  async function postText() {
    if (!text.trim()) return;
    setBusy(true);
    try { await api('/status', { body: { kind: 'text', body: text.trim(), bg, audience, mentions: mentionIds } }); onPosted(); }
    catch (e: any) { setBusy(false); void tellUser(t.errors[e?.code] ?? t.errors.generic); }
  }

  return (
    <div role="dialog" aria-modal aria-label={t.st.add} className="fixed inset-0 z-50 flex flex-col text-white animate-fade-in" style={{ background: kind === 'media' ? '#111b21' : bgOf(bg) }}>
      <div className="flex items-center gap-2 px-4 pt-4">
        <button aria-label={t.close} onClick={onClose} disabled={busy} className="w-11 h-11 rounded-full hover:bg-white/10 flex items-center justify-center"><Icon name="x" className="w-6 h-6" /></button>
        <span className="flex-1" />
        {!busy && (
          <button aria-label={t.st.mention} title={t.st.mention} aria-pressed={mentions.length > 0} onClick={() => setPicking(true)}
            className={`w-11 h-11 rounded-full flex items-center justify-center text-[22px] font-bold ${mentions.length ? 'bg-white/20' : 'hover:bg-white/10'}`}>@</button>
        )}
        {kind === 'media' && files[at]?.type.startsWith('video/') && canEditVideo() && !busy && (
          <button aria-label={t.videoEdit.trim} title={t.videoEdit.trim} aria-pressed={trimming} onClick={() => setTrimming(v => !v)}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${trimming ? 'bg-white/20' : 'hover:bg-white/10'}`}><Icon name="scissors" className="w-6 h-6" /></button>
        )}
        {kind !== 'media' && (
          <div role="radiogroup" aria-label={t.st.bg} className="flex items-center gap-1.5">
            {BG_KEYS.map(k => (
              <button key={k} role="radio" aria-checked={bg === k} aria-label={`${t.st.bg} ${k}`} onClick={() => setBg(k)}
                className={`w-7 h-7 rounded-full border-2 ${bg === k ? 'border-white scale-110' : 'border-white/30'} transition-transform`} style={{ background: BACKGROUNDS[k] }} />
            ))}
          </div>
        )}
      </div>

      {kind === 'text' && (
        <div className="flex-1 min-h-0 flex items-center justify-center px-8">
          <textarea autoFocus value={text} onChange={e => setText(e.target.value.slice(0, 700))} placeholder={t.st.type} aria-label={t.st.type} dir="auto"
            className="bare-input w-full max-w-[640px] bg-transparent outline-none resize-none text-center font-bold placeholder:text-white/60 text-[34px] leading-[44px]" rows={4}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void postText(); } }} />
        </div>
      )}
      {mentions.length > 0 && (
        <div className="px-6 pt-2 flex flex-wrap justify-center gap-1.5">
          {mentions.map(m => <span key={m.id} className="px-2.5 py-1 rounded-full bg-black/30 text-preview">@<bdi>{m.name}</bdi></span>)}
        </div>
      )}
      {picking && <PeopleDialog title={t.st.mention} chosen={mentions} onCancel={() => setPicking(false)} onDone={p => { setMentions(p.slice(0, 20)); setPicking(false); }} />}
      {kind === 'voice' && <VoiceTake bg={bg} audience={audience} mentions={mentionIds} onPosted={onPosted} />}
      {kind === 'media' && files.length > 0 && (
        <div className="flex-1 min-h-0 flex flex-col items-center gap-3 px-6 pb-2">
          <div className="flex-1 min-h-0 w-full flex items-center justify-center">
            {trimming && files[at].type.startsWith('video/')
              ? <VideoTrim key={urls[at]} src={files[at]} onCancel={() => setTrimming(false)} onDone={next => { setFiles(fs => fs.map((f, i) => (i === at ? next : f))); setTrimming(false); }} />
              : files[at].type.startsWith('video/')
              ? <video key={urls[at]} src={urls[at]} controls className="max-w-full max-h-full rounded" />
              : <img key={urls[at]} src={urls[at]} alt="" className="max-w-full max-h-full object-contain rounded" />}
          </div>
          <input value={captions[at] ?? ''} onChange={e => setCaptions(c => c.map((x, i) => (i === at ? e.target.value.slice(0, 700) : x)))} placeholder={t.st.caption} aria-label={t.st.caption} dir="auto"
            className="bare-input w-full max-w-[560px] h-11 px-5 !rounded-full bg-white/10 !border !border-white/20 outline-none text-center placeholder:text-white/60" />
          {files.length > 1 && (
            <div className="flex gap-2 overflow-x-auto max-w-full py-1">
              {files.map((f, i) => (
                <span key={i} className="relative shrink-0">
                  <button onClick={() => { setAt(i); setTrimming(false); }} aria-label={`${i + 1}`} className={`block w-14 h-14 rounded-md overflow-hidden border-2 ${i === at ? 'border-green' : 'border-transparent'}`}>
                    {f.type.startsWith('video/') ? <span className="w-full h-full bg-black/50 flex items-center justify-center"><Icon name="video" className="w-5 h-5" /></span> : <img src={urls[i]} alt="" className="w-full h-full object-cover" />}
                  </button>
                  <button aria-label={t.deleteWord} onClick={() => { const keep = (_: unknown, j: number) => j !== i; setFiles(fs => fs.filter(keep)); setCaptions(cs => cs.filter(keep)); setAt(a => Math.max(0, Math.min(a, files.length - 2))); }}
                    className="absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full bg-black/80 flex items-center justify-center"><Icon name="x" className="w-3 h-3" /></button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {kind !== 'voice' && (
        <div className="flex items-center gap-3 px-5 py-4 bg-black/25">
          <AudiencePicker value={audience} onChange={setAudience} />
          <span className="flex-1 text-preview text-white/75 hidden sm:block">{t.st.lasts}</span>
          <button onClick={() => { void (kind === 'media' ? postMedia() : postText()); }} disabled={busy || (kind === 'text' && !text.trim()) || (kind === 'media' && !files.length)}
            aria-label={t.st.post} className="w-14 h-14 rounded-full bg-green text-white flex items-center justify-center disabled:opacity-50 shadow-e3">
            {busy ? <Spinner className="w-5 h-5" /> : <Icon name="send" className="w-6 h-6" />}
          </button>
        </div>
      )}
      {kind === 'voice' && <div className="flex items-center gap-3 px-5 py-4 bg-black/25"><AudiencePicker value={audience} onChange={setAudience} /><span className="flex-1 text-preview text-white/75">{t.st.voiceMax}</span></div>}
    </div>
  );
}

const videoLength = (f: File) => new Promise<number>(res => {
  const u = URL.createObjectURL(f), v = document.createElement('video');
  v.preload = 'metadata'; v.src = u;
  v.onloadedmetadata = () => { URL.revokeObjectURL(u); res(Number.isFinite(v.duration) ? v.duration * 1000 : 0); };
  v.onerror = () => { URL.revokeObjectURL(u); res(0); };
  setTimeout(() => res(0), 4000);
});

/** A voice status: record up to a minute, listen back, send. On the colour chosen above. */
function VoiceTake({ bg, audience, mentions, onPosted }: { bg: string; audience: Audience; mentions: number[]; onPosted: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'rec' | 'done' | 'sending'>('idle');
  const [ms, setMs] = useState(0);
  const [take, setTake] = useState<{ blob: Blob; url: string; ms: number } | null>(null);
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; since: number; timer: ReturnType<typeof setInterval> } | null>(null);
  useEffect(() => () => { const r = rec.current; if (r) { clearInterval(r.timer); r.stream.getTracks().forEach(x => x.stop()); } }, []);
  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);
  async function startRec() {
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { void tellUser(t.st.micDenied); return; }
    let mr: MediaRecorder;
    try { mr = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 }); } catch { mr = new MediaRecorder(stream); }
    const chunks: Blob[] = [];
    mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      const r = rec.current; rec.current = null;
      stream.getTracks().forEach(x => x.stop());
      if (!r) return;
      clearInterval(r.timer);
      const took = Math.min(MAX_VOICE_MS, Date.now() - r.since);
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      setTake({ blob, url: URL.createObjectURL(blob), ms: took }); setState('done');
    };
    const since = Date.now();
    const timer = setInterval(() => { const n = Date.now() - since; setMs(n); if (n >= MAX_VOICE_MS) mr.stop(); }, 200);
    rec.current = { mr, stream, chunks, since, timer };
    mr.start(250); setMs(0); setState('rec');
  }
  async function send() {
    if (!take) return;
    setState('sending');
    const form = new FormData();
    const ext = take.blob.type.includes('ogg') ? 'ogg' : take.blob.type.includes('mp4') ? 'm4a' : 'webm';
    form.append('audio', take.blob, `status.${ext}`); form.append('duration_ms', String(Math.max(1, Math.round(take.ms)))); form.append('bg', bg); form.append('audience', audience);
    if (mentions.length) form.append('mentions', JSON.stringify(mentions));
    try { await api('/status/voice', { form }); onPosted(); }
    catch (e: any) { setState('done'); void tellUser(t.errors[e?.code] ?? t.errors.generic); }
  }
  const clock = (n: number) => `${Math.floor(n / 60000)}:${String(Math.floor((n % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-6">
      <span className={`w-32 h-32 rounded-full bg-white/15 flex items-center justify-center ${state === 'rec' ? 'animate-pulse' : ''}`}><Icon name="mic" className="w-14 h-14" /></span>
      <span className="text-[28px] tabular-nums" aria-live="polite">{state === 'rec' ? clock(ms) : take ? clock(take.ms) : '0:00'}</span>
      {take && state !== 'rec' && <audio src={take.url} controls className="w-72" />}
      <div className="flex items-center gap-3">
        {state === 'idle' && <button onClick={() => { void startRec(); }} className="h-12 px-6 rounded-full bg-white text-ink font-medium inline-flex items-center gap-2"><Icon name="mic" className="w-5 h-5" />{t.st.record}</button>}
        {state === 'rec' && <button onClick={() => rec.current?.mr.stop()} className="h-12 px-6 rounded-full bg-white text-ink font-medium inline-flex items-center gap-2"><Icon name="stop" className="w-5 h-5" />{t.st.stopRec}</button>}
        {(state === 'done' || state === 'sending') && (
          <>
            <button onClick={() => { setTake(null); void startRec(); }} disabled={state === 'sending'} className="h-12 px-5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-2"><Icon name="refresh" className="w-5 h-5" />{t.st.again}</button>
            <button onClick={() => { void send(); }} disabled={state === 'sending'} aria-label={t.st.post} className="w-14 h-14 rounded-full bg-green text-white flex items-center justify-center shadow-e3">
              {state === 'sending' ? <Spinner className="w-5 h-5" /> : <Icon name="send" className="w-6 h-6" />}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ---- privacy, mute, forward --------------------------------------------------------------------------------------

type Mode = 'audience' | 'except' | 'only';
function PrivacyDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<{ mode: Mode; except: Person[]; only: Person[] } | null>(null);
  const [picking, setPicking] = useState<null | 'except' | 'only'>(null);
  useEffect(() => { api<{ mode: Mode; except: Person[]; only: Person[] }>('/status/privacy').then(setData).catch(() => setData({ mode: 'audience', except: [], only: [] })); }, []);
  async function save(next: { mode: Mode; except: Person[]; only: Person[] }) {
    const before = data; setData(next);
    try { await api('/status/privacy', { method: 'PUT', body: { mode: next.mode, except: next.except.map(p => p.id), only: next.only.map(p => p.id) } }); }
    catch { setData(before); void tellUser(t.errors.generic); }
  }
  if (picking && data) {
    return <PeopleDialog title={picking === 'except' ? t.st.hideFrom : t.st.shareOnly} chosen={data[picking]} onCancel={() => setPicking(null)}
      onDone={people => { setPicking(null); void save({ ...data, mode: picking, [picking]: people }); }} />;
  }
  const opt = (mode: Mode, label: string, sub?: string, list?: 'except' | 'only') => (
    <li key={mode}>
      <label className="flex items-center gap-3 px-5 py-3 cursor-pointer hover:bg-[var(--color-selected)]">
        <input type="radio" name="st-privacy" checked={data?.mode === mode} onChange={() => { if (!data) return; if (list) setPicking(list); else void save({ ...data, mode }); }} className="accent-[var(--color-green)] w-5 h-5" />
        <span className="flex-1"><span className="block text-body text-ink">{label}</span>{sub && <span className="block text-preview text-muted">{sub}</span>}</span>
        {list && data?.mode === mode && <button type="button" onClick={e => { e.preventDefault(); setPicking(list); }} className="text-green text-preview font-medium"><Icon name="pen" className="w-4 h-4" /></button>}
      </label>
    </li>
  );
  return (
    <Dialog label={t.st.privacy} onClose={onClose}>
      <SheetHead title={t.st.privacy} onClose={onClose} />
      {!data ? <div className="py-10 flex justify-center"><Spinner /></div> : (
        <div className="pb-4">
          <p className="px-5 pt-1 pb-2 text-preview text-muted">{t.st.privWho}</p>
          <ul>
            {opt('audience', t.st.privAll)}
            {opt('except', t.st.privExcept, data.except.length ? fill(t.st.excluded, data.except.length) : undefined, 'except')}
            {opt('only', t.st.privOnly, data.only.length ? fill(t.st.included, data.only.length) : undefined, 'only')}
          </ul>
          <p className="px-5 pt-3 text-caption text-muted">{t.st.privNote}</p>
        </div>
      )}
    </Dialog>
  );
}

/** Choose people from everyone you share a chat with (the server's /people), searchable. */
function PeopleDialog({ title, chosen, onCancel, onDone }: { title: string; chosen: Person[]; onCancel: () => void; onDone: (p: Person[]) => void }) {
  const { t } = useI18n();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState(() => new Map(chosen.map(x => [x.id, x])));
  const [q, setQ] = useState('');
  useEffect(() => {
    api<Array<{ id: number; name: string; avatarAt?: string | null }>>('/people').then(rows => {
      const seen = new Set<number>();
      const list = [...chosen, ...rows.map(r => ({ id: r.id, name: r.name, avatarAt: r.avatarAt ?? null }))].filter(x => !seen.has(x.id) && !!seen.add(x.id));
      setPeople(list.sort((a, b) => a.name.localeCompare(b.name)));
    }).catch(() => setPeople(chosen));
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (people ?? []).filter(x => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (x: Person) => setPicked(m => { const n = new Map(m); if (n.has(x.id)) n.delete(x.id); else n.set(x.id, x); return n; });
  return (
    <Dialog label={title} onClose={onCancel}>
      <SheetHead title={title} onClose={onCancel} />
      <div className="px-5 pb-2"><input value={q} onChange={e => setQ(e.target.value)} placeholder={t.st.searchPeople} aria-label={t.st.searchPeople} className="input w-full" /></div>
      <p className="px-5 pb-1 text-caption text-muted">{fill(t.st.selected, picked.size)}</p>
      <ul className="max-h-[50vh] overflow-y-auto">
        {people === null ? <li className="py-8 flex justify-center"><Spinner /></li> : shown.length === 0 ? <li className="px-5 py-6 text-center text-muted">{t.st.noPeople}</li> : shown.map(x => (
          <li key={x.id}>
            <label className="flex items-center gap-3 px-5 py-2 cursor-pointer hover:bg-[var(--color-selected)]">
              <PersonAvatar id={x.id} name={x.name} avatarAt={x.avatarAt} className="w-10 h-10 text-body" />
              <span className="flex-1 truncate"><bdi>{x.name}</bdi></span>
              <input type="checkbox" checked={picked.has(x.id)} onChange={() => toggle(x)} className="accent-[var(--color-green)] w-5 h-5" />
            </label>
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
        <button className="btn btn-ghost" onClick={onCancel}>{t.cancel}</button>
        <button className="btn btn-primary" onClick={() => onDone([...picked.values()])}>{t.st.done}</button>
      </div>
    </Dialog>
  );
}

function MuteDialog({ person, onClose, onChanged }: { person: StatusPerson; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const name = person.user.name;
  async function go() {
    setBusy(true);
    try { await api('/status/mute', { body: { userId: person.user.id, muted: !person.muted } }); onChanged(); onClose(); }
    catch { setBusy(false); void tellUser(t.errors.generic); }
  }
  return (
    <Dialog label={person.muted ? t.st.unmute : t.st.mute} onClose={onClose}>
      <div className="px-6 pt-6 pb-2">
        <h2 className="text-title font-medium text-ink">{fill(person.muted ? t.st.unmuteTitle : t.st.muteTitle, name, '{name}')}</h2>
        {!person.muted && <p className="mt-2 text-body text-muted">{fill(t.st.muteBody, name, '{name}')}</p>}
      </div>
      <div className="flex justify-end gap-2 px-6 py-4">
        <button className="btn btn-ghost" onClick={onClose}>{t.cancel}</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => { void go(); }}>{busy ? <Spinner /> : person.muted ? t.st.unmute : t.st.mute}</button>
      </div>
    </Dialog>
  );
}

/** Forward one of my statuses into up to five chats (encrypted chats are left out: the server writes the copy). */
function ForwardDialog({ statusId, onClose }: { statusId: number; onClose: (done: boolean) => void }) {
  const { t } = useI18n();
  const [chats, setChats] = useState<CircleSummary[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<CircleSummary[]>('/circles').then(l => setChats(l.filter(c => !c.encrypted && !c.locked && !c.request))).catch(() => setChats([])); }, []);
  const shown = (chats ?? []).filter(c => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  async function send() {
    setBusy(true);
    try { await api(`/status/${statusId}/forward`, { body: { circles: picked } }); onClose(true); }
    catch (e: any) { setBusy(false); void tellUser(t.errors[e?.code] ?? t.errors.generic); }
  }
  return (
    <div className="text-ink">
      <Dialog label={t.st.forwardTo} onClose={() => onClose(false)}>
        <SheetHead title={t.st.forwardTo} onClose={() => onClose(false)} />
        <div className="px-5 pb-2"><input value={q} onChange={e => setQ(e.target.value)} placeholder={t.searchChats} aria-label={t.searchChats} className="input w-full" /></div>
        <p className="px-5 pb-1 text-caption text-muted">{t.st.forwardMax} · {fill(t.st.selected, picked.length)}</p>
        <ul className="max-h-[50vh] overflow-y-auto">
          {chats === null ? <li className="py-8 flex justify-center"><Spinner /></li> : shown.map(c => {
            const on = picked.includes(c.id);
            return (
              <li key={c.id}>
                <label className={`flex items-center gap-3 px-5 py-2 cursor-pointer hover:bg-[var(--color-selected)] ${!on && picked.length >= 5 ? 'opacity-50' : ''}`}>
                  <span className="flex-1 truncate"><bdi>{c.name}</bdi></span>
                  <input type="checkbox" checked={on} disabled={!on && picked.length >= 5} onChange={() => setPicked(p => (on ? p.filter(x => x !== c.id) : [...p, c.id]))} className="accent-[var(--color-green)] w-5 h-5" />
                </label>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
          <button className="btn btn-ghost" onClick={() => onClose(false)}>{t.cancel}</button>
          <button className="btn btn-primary" disabled={!picked.length || busy} onClick={() => { void send(); }}>{busy ? <Spinner /> : t.forward}</button>
        </div>
      </Dialog>
    </div>
  );
}

// ---- in a chat: the quote a status reply carries -----------------------------------------------------------------

/** Above a status reply in the chat, as WhatsApp's: who posted it, "Status", its words, and a small picture or its colour. */
export function StatusQuote({ card, mine, meId }: { card: Extract<Card, { type: 'status' }>; mine: boolean; meId: number }) {
  const { t } = useI18n();
  const who = card.owner === meId ? t.youLabel : card.name;
  const words = card.text || (card.kind === 'video' ? t.st.photo : card.kind === 'image' ? t.st.photo : card.kind === 'voice' ? t.st.voice : '');
  return (
    <div className={`mb-1 flex min-w-[236px] min-h-[52px] rounded-md overflow-hidden border-s-4 border-green ${mine ? 'bg-black/5' : 'bg-green-soft'}`} aria-label={`${who} · ${t.st.title}: ${words}`}>
      <div className="flex-1 min-w-0 px-2 py-1.5 flex flex-col justify-center">
        <span className="truncate text-preview font-bold text-green"><bdi>{who}</bdi> · {t.st.title}</span>
        <span className="flex items-center gap-1 text-preview text-muted">
          {card.kind !== 'text' && <Icon name={card.kind === 'video' ? 'video' : card.kind === 'voice' ? 'mic' : 'camera'} className="w-3.5 h-3.5 shrink-0" />}
          <span dir="auto" className="line-clamp-2">{words}</span>
        </span>
      </div>
      {card.thumb ? <img src={card.thumb} alt="" className="w-[52px] object-cover" />
        : card.kind === 'text' || card.kind === 'voice' ? (
          <span className="w-[52px] flex items-center justify-center text-white p-1" style={{ background: bgOf(card.bg) }}>
            {card.kind === 'voice' ? <Icon name="mic" className="w-5 h-5" /> : <span className="text-[7.5px] leading-[9px] font-bold text-center line-clamp-3">{card.text}</span>}
          </span>
        ) : <span className="w-[52px] flex items-center justify-center bg-black/15"><Icon name={card.kind === 'video' ? 'video' : 'image'} className="w-5 h-5 text-muted" /></span>}
    </div>
  );
}

/** For the chat list and the tab: how many people have a status I have not seen (muted ones not counted). */
export function useUnseenStatus(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const check = () => api<Feed>('/status').then(f => setN(f.feed.filter(p => p.unseen > 0 && !p.muted).length)).catch(() => {});
    void check();
    const off = live.on(f => { if ((f as { t?: string }).t === 'status') void check(); });
    const h = setInterval(check, 120_000);
    return () => { off(); clearInterval(h); };
  }, [on]);
  return n;
}
