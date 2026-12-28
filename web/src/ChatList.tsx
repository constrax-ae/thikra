import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError, toDate, type Across, type CircleSummary, type Kind, type MessageHit } from './api';
import { useI18n, intlLocale, systemText } from './i18n';
import { withCountry } from './country';
import { memberCount } from './plural';
import { Dialog } from './Dialog';
import { live } from './live';
import { ErrorState } from './States';
import { warmChat } from './chatCache';
import { LinkBrowser, useNeedsLink } from './LinkBrowser';
import { Icon, type IconName } from './icons';
import { typingLabel, useTyping } from './typing';
import { Avatar, PersonAvatar } from './Groups';
import { BroadcastLists } from './Broadcast';
import { PinGate, useLock } from './Privacy';
import { deviceLock } from './lock';
import { ListsDialog, load as loadLists, type ChatListRow } from './Lists';
import { Menu } from './Menu';
import { askConfirm } from './confirm';
import { InviteNumber } from './InviteNumber';
import { keptReader, onChatChange, openDirect, useE2ee } from './e2ee';
import { JUMP_KEY } from './reminders';
import { ChatTypeBadge } from './E2eeUi';
import { plainText } from '../../core/format';

interface Person { id: number; name: string; via: string; chatId: number | null; avatarAt?: string | null }
type Filter = 'all' | 'unread' | 'favourites' | 'groups' | 'family' | 'archived';

/** WhatsApp-style list time: time today, "Yesterday", weekday within the week, otherwise the date. */
function listTime(iso: string, lang: string, t: { today: string; yesterday: string }) {
  const d = toDate(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const loc = intlLocale(lang);
  if (diff <= 0) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return d.toLocaleDateString(loc, { weekday: 'long' });
  return d.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

type Range = '' | 'today' | 'week' | 'month' | 'custom';
/** A day as the date input writes it, in THIS person's timezone (toISOString would roll over for anyone east of London). */
const dayStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** What each named range means. "Custom" is handled by the two fields; the rest need no typing at all. */
function rangeDates(r: Range): { from: string; to: string } {
  const now = new Date(), today = dayStr(now);
  if (r === 'today') return { from: today, to: today };
  if (r === 'week') { const d = new Date(now); d.setDate(d.getDate() - 6); return { from: dayStr(d), to: today }; }
  if (r === 'month') return { from: dayStr(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  return { from: '', to: '' };
}
const RANGES: Array<[Exclude<Range, ''>, (t: { facet: { today: string; week: string; month: string; custom: string } }) => string]> = [
  ['today', t => t.facet.today], ['week', t => t.facet.week], ['month', t => t.facet.month], ['custom', t => t.facet.custom],
];

const LIST_KEY = 'tamtim.chatlist';
/** The chat list kept from last time (names, times, previews of readable chats: an encrypted chat's words are never in it). */
function savedList(): CircleSummary[] | null {
  try { const v = JSON.parse(localStorage.getItem(LIST_KEY) ?? 'null'); return Array.isArray(v?.rows) ? v.rows : null; } catch { return null; }
}
function savedOwner(): number | null { try { return JSON.parse(localStorage.getItem(LIST_KEY) ?? 'null')?.user ?? null; } catch { return null; } }
function saveList(rows: CircleSummary[], user: number | null) { try { if (user !== null) localStorage.setItem(LIST_KEY, JSON.stringify({ user, rows: rows.filter(c => !c.locked) })); /* a locked chat is never written down */ } catch { /* full or private: the list just loads */ } }
/** Signing out forgets it. */
export function forgetSavedList() { try { localStorage.removeItem(LIST_KEY); } catch { /* nothing kept */ } }

export function ChatList({ onOpen, activeId, onCount, docked }: { onOpen: (id: number) => void; activeId?: number; onCount?: (n: number) => void;
  /** In the desktop layout the list is a pane of its own: it carries its header and scrolls inside itself. */
  docked?: boolean }) {
  const { t, lang } = useI18n();
  // The list as it was last time, kept on this device, so it is on screen the moment the page opens (as WhatsApp), then brought up to date.
  const [list, setList] = useState<CircleSummary[] | null>(savedList);
  const [meId, setMeId] = useState<number | null>(null);   // a call notice reads per side ("Voice call · No answer" for my own call)
  useEffect(() => { api<{ id: number }>('/me').then(m => setMeId(m.id)).catch(() => {}); }, []);
  const firstRows = useRef<Set<number> | null>(null);   // the rows on screen at the start do not slide in; only a chat that arrives later does
  if (list && !firstRows.current) firstRows.current = new Set(list.map(c => c.id));
  const [filter, setFilter] = useState<Filter>('all');
  // A list is a filter the person made themselves; it narrows whatever filter is chosen above it.
  const [lists, setLists] = useState<ChatListRow[]>([]);
  const [listId, setListId] = useState<number | null>(null);
  const [listsOpen, setListsOpen] = useState(false);
  useEffect(() => { loadLists().then(setLists).catch(() => { /* lists are a convenience: the chat list works without them */ }); }, []);
  const [query, setQuery] = useState('');
  // Searching the WORDS of every chat, not only their names: the server does it (GET /api/search) because the
  // history is not on this device. It cannot read an encrypted chat and will not open a locked one, and it says how
  // many it left out so the screen can tell the truth instead of implying there was nothing there.
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [skipped, setSkipped] = useState(0);
  // CHAT-02 facets: what kind of thing, and when. They narrow the message results only — the chats above are matched
  // by name as before.
  const [kind, setKind] = useState<'' | 'text' | 'photo' | 'video' | 'file' | 'voice' | 'link'>('');
  const [range, setRange] = useState<Range>('');
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const { from, to } = range === 'custom' ? custom : rangeDates(range);
  const setFrom = (v: string) => setCustom(c => ({ ...c, from: v }));
  const setTo = (v: string) => setCustom(c => ({ ...c, to: v }));
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setHits([]); setSkipped(0); return; }
    let live = true;
    const h = setTimeout(() => {
      api<Across>(`/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`)
        .then(r => { if (live) { setHits(r.results); setSkipped(r.skipped); } })
        .catch(() => { if (live) { setHits([]); setSkipped(0); } });   // offline: the chats above still match by name
    }, 250);   // one request per pause in the typing, not one per letter
    return () => { live = false; clearTimeout(h); };
  }, [query, kind, from, to]);
  /** Open the chat this message is in and land on the message itself. */
  const openHit = (m: MessageHit) => {
    try { sessionStorage.setItem(JUMP_KEY, String(m.id)); } catch { /* the chat still opens, without the jump */ }
    onOpen(m.circleId);
  };
  const [menu, setMenu] = useState<{ c: CircleSummary; x: number; y: number } | null>(null);
  const [hubMenu, setHubMenu] = useState<HTMLElement | null>(null);
  const [sheet, setSheet] = useState<null | 'new' | 'chat' | 'group' | 'circle' | 'join'>(null);
  const sheetRef = useRef(sheet); sheetRef.current = sheet;
  const [broadcast, setBroadcast] = useState(false);
  const [folder, setFolder] = useState(false);                         // the locked chats
  const [asking, setAsking] = useState(false);                         // the message requests
  const [locking, setLocking] = useState<CircleSummary | null>(null);   // a chat waiting for the PIN before it is locked
  const lock = useLock();
  const [field, setField] = useState('');
  const [error, setError] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [newQ, setNewQ] = useState('');   // the search on the "new chat" pane
  const pressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { on: e2on, e2ee } = useE2ee();
  const [devicePreview, setDevicePreview] = useState<Record<number, { text: string; kind: string; userId: number | null }>>({});
  const me_id = useRef<number | null>(null);
  useEffect(() => { api<{ id: number }>('/me').then(m => {
    me_id.current = m.id;
    if (savedOwner() !== null && savedOwner() !== m.id) { forgetSavedList(); setList(null); }   // kept for somebody else on this browser: never shown
  }).catch(() => {}); }, []);
  const typersOf = useTyping(0);   // "typing…" / "recording audio…" in place of the last message while it lasts

  // A failed load used to be swallowed, which looked exactly like "you have no chats".
  // The flag is cleared on the next success, so a blip during the 8s refresh never
  // replaces a list that is already on screen.
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(() => api<CircleSummary[]>('/circles').then(l => { setList(l); setLoadFailed(false); onCount?.(l.length); saveList(l, me_id.current); }).catch(() => setLoadFailed(true)), [onCount]);
  // The chats near the top are fetched before they are opened, so a tap shows the chat at once instead of a loading screen.
  const warmed = useRef(false);
  useEffect(() => {
    if (!list || warmed.current) return;
    warmed.current = true;
    const top = list.filter(c => !c.locked).slice(0, 8);
    let i = 0;
    const next = () => { const c = top[i++]; if (c) void warmChat(c.id, !!c.encrypted).finally(next); };
    next(); next();   // two at a time: the list itself stays quick
  }, [list]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 8000); // the badges and previews stay fresh while the list is on screen
    // A chat made or joined elsewhere (someone opened a private chat with you, approved your request) appears at once.
    const off = live.on(f => { if (f.t === 'member_added') load(); });
    window.addEventListener('thikra:chats', load);   // a request accepted or declined inside the chat
    return () => { clearInterval(timer); off(); window.removeEventListener('thikra:chats', load); };
  }, [load]);

  // Hear every chat in the list live, including ones created or joined after the page loaded (and again after a reconnect).
  useEffect(() => {
    const ids = (list ?? []).map(c => c.id);
    live.join(ids);
    return live.on(f => { if (f.t === 'open') live.join(ids); });
  }, [list]);

  // An encrypted chat's last message is read here, on the device (the server only knows that there is one).
  // Encryption switched off: a chat whose last message is an old encrypted one shows it from what this browser kept (keptReader).
  const encKey = (list ?? []).filter(c => c.encrypted || c.lastEncrypted).map(c => `${c.id}:${c.lastAt}`).join();
  const reader = e2ee ?? keptReader();
  useEffect(() => {
    if (!reader || !list) return;
    let live = true;
    const refresh = async () => {
      const out: Record<number, { text: string; kind: string; userId: number | null }> = {};
      for (const c of list.filter(x => (e2ee && x.encrypted) || x.lastEncrypted).slice(0, 30)) {
        let p = await reader.preview(c.id).catch(() => null);
        // Nothing read here yet, or a newer message arrived while this chat was closed (a broadcast, a message in another chat):
        // read the newest few on this device so the line under the name is the real last message, not the one before it.
        const ms = (v: string) => /(Z|[+-]\d\d:?\d\d)$/.test(v) ? Date.parse(v) : toDate(v).getTime();   // the server's "YYYY-MM-DD HH:MM:SS" (UTC) or a full ISO time
        const stale = !!p?.at && !!c.lastAt && ms(c.lastAt) > ms(p.at) + 1000;
        if ((!p && c.lastKind) || stale) {
          const q = `after=0&limit=${stale ? 10 : 30}`;
          if (e2ee && c.encrypted) await e2ee.history(c.id, q).catch(() => []);
          else await api<any[]>(`/circles/${c.id}/messages?${q}`).then(rows => reader.decryptRows(c.id, rows, { offline: true })).catch(() => []);
          p = await reader.preview(c.id).catch(() => null);
        }
        if (p) out[c.id] = p;
      }
      if (live) setDevicePreview(out);
    };
    refresh();
    const off = onChatChange(() => { refresh(); });
    return () => { live = false; off(); };
  }, [reader, encKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api<Person[]>('/people').then(setPeople).catch(() => {}); }, [list?.length]);

  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);
  // A number that is not on Tamtim: offer to invite it (TAM-02) instead of a dead end.
  const [notOn, setNotOn] = useState<string | null>(null);
  const failNumber = (e: unknown, phone: string) => { if (e instanceof ApiError && e.code === 'user_not_found') { setError(''); setNotOn(phone); } else fail(e); };
  // A locked chat is not in the main list, the filters or the search: it lives only under "Locked chats", behind the PIN of this device.
  const lockedChats = (list ?? []).filter(c => c.locked);
  // A message request is not in the main list either, so a stranger cannot push a chat into it: it waits under "Message requests".
  const requests = (list ?? []).filter(c => c.request && !c.locked);
  const all = (list ?? []).filter(c => !c.locked && !c.request);
  const visible = all.filter(c => !c.archived);
  const counts = {
    unread: visible.filter(c => c.unread > 0 || c.markedUnread).length,
    favourites: visible.filter(c => c.favourite).length,
    groups: visible.filter(c => c.kind !== 'direct').length,
    family: visible.filter(c => c.kind === 'circle').length,
    archived: all.filter(c => c.archived).length,
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = all.filter(c => {
      if (filter === 'archived' ? !c.archived : c.archived) return false;
      if (filter === 'unread' && !(c.unread > 0 || c.markedUnread)) return false;
      if (filter === 'favourites' && !c.favourite) return false;
      if (filter === 'groups' && c.kind === 'direct') return false;
      if (filter === 'family' && c.kind !== 'circle') return false;
      if (listId !== null && !(lists.find(l => l.id === listId)?.circleIds ?? []).includes(c.id)) return false;
      return !q || c.name.toLowerCase().includes(q) || c.lastText.toLowerCase().includes(q);
    });
    // One list by last message, as WhatsApp keeps it (owner decision, 14 Dec): family circles are found with the Family chip.
    return rows;
  }, [all, filter, query, listId, lists]);

  const sectioned = false;
  const fam = shown.filter(c => c.kind === 'circle');
  const others = shown.filter(c => c.kind !== 'circle');
  // People from your circles you have no chat with yet: offered under the chats, and found by search.
  const peopleShown = useMemo(() => {
    if (filter !== 'all') return [];
    const q = query.trim().toLowerCase();
    return people.filter(p => !p.chatId && (!q || p.name.toLowerCase().includes(q)));
  }, [people, filter, query]);
  async function openPerson(p: Person) {
    setError('');
    try { const r = await openDirect({ userId: p.id }); onOpen(r.id); } catch (e) { fail(e); }
  }

  async function pref(c: CircleSummary, body: object) {
    setMenu(null); setError('');
    try { await api(`/circles/${c.id}/prefs`, { method: 'PATCH', body }); await load(); } catch (e) { fail(e); }
  }

  /** WhatsApp's "Delete chat", one-to-one only: cleared for me and out of my list until the next message. */
  async function deleteChat(c: CircleSummary) {
    setMenu(null); setError('');
    if (!(await askConfirm(`${t.deleteChatHead.replace('{name}', c.name)} ${t.deleteChatBody}`, { confirmLabel: t.deleteChatOk, danger: true }))) return;
    try {
      await api(`/circles/${c.id}/delete-chat`, { body: {} });
      if (activeId === c.id) location.hash = '/';
      await load();
    } catch (e) { fail(e); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    try {
      let r: { id: number };
      if (sheet === 'chat') {
        const phone = withCountry(field, lang);
        try { r = await openDirect({ phone }); } catch (err) { failNumber(err, phone); return; }
      }
      else if (sheet === 'join') r = await api('/circles/join', { body: { code: field.trim() } });
      else {
        // With encryption on, a group is private (encrypted) and a family circle is readable by the server: chosen here, once, never changed.
        r = await api('/circles', { body: { name: field, kind: (sheet === 'group' ? 'group' : 'circle') as Kind, ...(e2on && sheet === 'group' ? { encrypted: true } : {}) } });
        if (e2on && sheet === 'group') e2ee?.startChat(r.id).catch(() => undefined);
      }
      // Reload before navigating: the list drives the sidebar's onboarding card, and
      // without this the person who just made their first circle is still told to
      // "start with your family" until the 8s refresh catches up.
      setSheet(null); setField(''); setError(''); await load(); onOpen(r.id);
    } catch (err) { fail(err); }
  }

  // The preview line. Line icons from the app's set stand for the attachment kind (never
  // emoji: they render differently on every platform and ignore the theme's text colour).
  const KIND_ICON: Record<string, IconName> = { call: 'phone', image: 'image', video: 'video', voice: 'mic', file: 'file', deleted: 'ban', contact: 'you', location: 'pin', live: 'location', sticker: 'smile', gif: 'smile', poll: 'chart' };
  const KIND_WORD = (k: string) => ({ image: t.photoWord, video: t.videoWord, voice: t.voiceWord, file: t.fileWord, deleted: t.deletedPreview, text: '', gif: t.gifWord, sticker: t.stickerWord, contact: t.contactWord, location: t.locationWord, live: t.liveWord, poll: t.newPoll } as Record<string, string>)[k] ?? '';
  const Preview = ({ c }: { c: CircleSummary }) => {
    const typing = typingLabel(typersOf(c.id), t, c.kind !== 'direct');
    if (typing) return <span className="truncate text-green font-medium">{typing}</span>;
    // lastEncrypted (encryption switched off since): this browser's own copy of the newest message when it has one, else the server's newest readable one.
    if (c.lastKind === 'encrypted' || (c.lastEncrypted && devicePreview[c.id])) {
      // An encrypted chat's last message is read on this device; the server only knows there is one.
      const p = devicePreview[c.id];
      if (!p) return <><Icon name="lock" className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{t.e2ee.previewGeneric}</span></>;
      const ic = KIND_ICON[p.kind];
      return (
        <>
          {p.userId === me_id.current && <span className="shrink-0">{t.youLabel}:</span>}
          {ic && <Icon name={ic} className="w-3.5 h-3.5 shrink-0" />}
          <span className="truncate" dir="auto">{(p.text && plainText(p.text)) || KIND_WORD(p.kind)}</span>
        </>
      );
    }
    // A one-to-one chat with nothing in it yet says nothing, as WhatsApp: '2 members' only puzzled people. Groups keep their count.
    if (!c.lastKind && c.kind === 'direct') return null;
    if (!c.lastKind) return <>{c.members === 1 ? t.oneMember : memberCount(c.members, lang, t.members)}</>;
    const word = KIND_WORD(c.lastKind);
    const body = c.lastKind === 'deleted' ? word : (c.lastText.startsWith('sys:') ? systemText(c.lastText, t, meId) : plainText(c.lastText)) || word;
    const who = c.lastFromMe ? t.youLabel : c.lastAuthor && c.kind !== 'direct' ? c.lastAuthor : '';
    const ic = KIND_ICON[c.lastKind];
    return (
      <>
        {/* <bdi> isolates the name: a Latin name inside an Arabic line (or the reverse)
            otherwise drags the colon and the following text to the wrong side. */}
        {who && <span className="shrink-0"><bdi>{who}</bdi>:</span>}
        {ic && <Icon name={ic} className={`w-3.5 h-3.5 shrink-0${c.lastCallMissed ? ' text-danger' : ''}`} />}
        {/* its own direction, so an English line in the Arabic list is cut at its end ("…"), not at its start */}
        <span className={`truncate${c.lastCallMissed ? ' text-danger' : ''}`} dir="auto">{body}</span>
      </>
    );
  };

  // ⌘K / Ctrl+K jumps to the search, like every desktop messenger.
  const searchRef = useRef<HTMLInputElement>(null);
  // The desktop shortcuts, on the chat that is open: mute, archive, pin, mark unread — the four things people do over
  // and over while reading through a list. They all take Ctrl/⌘ + Alt so nothing collides with typing in Arabic or
  // English, and they do nothing when no chat is open. The list of them is in You → Chats.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); return; }
      if (e.key === 'Escape' && document.activeElement === searchRef.current && query) { e.preventDefault(); setQuery(''); return; }
      // Esc leaves the New chat pane, as in WhatsApp Web (a dialog open above it closes first: it stops the key).
      if (e.key === 'Escape' && docked && sheetRef.current === 'new' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); setSheet(null); setNewQ(''); return; }
      if (!mod || !e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'n') { e.preventDefault(); openSheet('new'); return; }
      const c = (list ?? []).find(x => x.id === activeId);
      if (!c) return;
      if (key === 'm') { e.preventDefault(); pref(c, { muted: !c.muted }); }
      else if (key === 'e') { e.preventDefault(); pref(c, { archived: !c.archived }); }
      else if (key === 'p') { e.preventDefault(); pref(c, { pinned: !c.pinned }); }
      else if (key === 'u') { e.preventDefault(); pref(c, { markedUnread: !c.markedUnread }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list, activeId, query]);   // eslint-disable-line react-hooks/exhaustive-deps
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  // Whether an archived chat stays archived when a message comes (You > Chats): said at the top of the archive.
  const [keepArchived, setKeepArchived] = useState<boolean | null>(null);
  useEffect(() => {
    if (filter !== 'archived') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [role="menu"]')) setFilter('all'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filter]);
  useEffect(() => { if (filter === 'archived') api<{ keep_archived?: number }>('/me').then(m => setKeepArchived(m.keep_archived !== 0)).catch(() => {}); }, [filter]);
  const openSheet = (s: NonNullable<typeof sheet>) => { setSheet(s); setError(''); setField(''); };

  // The rail's "Archived" opens this list on the archived chats (they are a filter here, not a screen of their own).
  useEffect(() => {
    const on = (e: Event) => { const f = (e as CustomEvent<string>).detail;
      if (f === 'all') { setFilter(x => (x === 'archived' ? 'all' : x)); return; }   // the rail's "Chats": out of Archived, back to the list (as WhatsApp)
      if (f === 'archived') { sessionStorage.removeItem('thikra:filter'); setFilter('archived'); setListId(null); setQuery(''); } };
    // The rail can ask before this list is on screen (it was closing a panel): the wish waits here.
    if (sessionStorage.getItem('thikra:filter') === 'archived') { sessionStorage.removeItem('thikra:filter'); setFilter('archived'); setListId(null); setQuery(''); }
    window.addEventListener('thikra:filter', on);
    return () => window.removeEventListener('thikra:filter', on);
  }, []);
  const chip = (k: Filter, label: string, n?: number) => {
    // "All" means everything: it also lets go of a personal list, and is only lit when no list is narrowing the chats.
    const on = filter === k && !(k === 'all' && listId !== null);
    return (
      <button key={k} onClick={() => { setFilter(k); if (k === 'all') setListId(null); }} aria-pressed={on}
        className={`shrink-0 h-8 px-3 rounded-full text-[0.8333rem] inline-flex items-center gap-1.5 border
          transition-[background-color,color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
          ${on ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:text-ink hover:bg-[var(--color-selected)]/60'} border-line`}>
        {label}
        {/* WhatsApp's chips carry no count. */}{n === -1 && null}
      </button>
    );
  };

  const sheetTitle = { new: t.newChatTitle, chat: t.newChat, group: t.newGroup, circle: t.newFamilyCircle, join: t.joinWithInvite }[sheet ?? 'new'];

  const row = (c: CircleSummary, i: number) => {
    const unread = c.unread > 0 || c.markedUnread;
    const active = activeId === c.id;
    return (
      // animate-slide-up plays only when the <li> mounts, so a chat arriving animates in
      // while the 8s refresh, which reuses the same keys, leaves settled rows alone.
      <li key={c.id} className={`group/row relative ${firstRows.current?.has(c.id) ? '' : 'animate-slide-up'}`}>
        <button
          data-selected={active || undefined} aria-current={active ? 'true' : undefined}
          className={`row-interactive w-full min-w-0 text-start flex items-center relative ${docked ? 'wa-row' : 'px-3 py-3 rounded-2xl gap-3.5'}`}
          onClick={() => onOpen(c.id)}
          onPointerEnter={() => { if (!c.locked) void warmChat(c.id, !!c.encrypted); }}
          onContextMenu={e => { e.preventDefault(); setMenu({ c, x: e.clientX, y: e.clientY }); }}
          onTouchStart={e => { const t0 = e.touches[0]; pressTimer.current = setTimeout(() => setMenu({ c, x: t0.clientX, y: t0.clientY }), 500); }}
          onTouchEnd={() => clearTimeout(pressTimer.current)} onTouchMove={() => clearTimeout(pressTimer.current)}>
          <Avatar name={c.name} kind={c.kind} photo={c.photo} className={docked ? 'w-[49px] h-[49px] text-title' : undefined} person={c.kind === 'direct' && c.peerId ? { id: c.peerId, avatarAt: c.peerAvatarAt } : null} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate flex-1 text-title text-ink"><bdi>{c.name}</bdi></span>
              <span className={`text-meta shrink-0 tabular-nums ${unread && !c.muted ? 'text-green font-bold' : 'text-muted'}`}>{listTime(c.lastAt, lang, t)}</span>
              {/* The heart or lock at the very end, in a slot of one width kept even when empty: the marks line up row under
                  row, and so do the dates, whatever "12:08 PM" or "Wednesday" takes. */}
              {e2on && <span className="w-3.5 shrink-0 flex justify-center"><ChatTypeBadge encrypted={c.encrypted} kind={c.kind} /></span>}
            </span>
            <span className="flex items-center gap-2 mt-1">
              <span className={`flex items-center gap-1 min-w-0 flex-1 text-preview ${unread ? 'text-ink' : 'text-muted'}`}>
                <Preview c={c} />
              </span>
              {c.mentioned && <span role="img" aria-label={t.mentionedYou} title={t.mentionedYou} className="shrink-0 w-5 h-5 rounded-full bg-brand text-white text-caption font-bold flex items-center justify-center">@</span>}
              {c.muted && <Icon name="mute" className="w-3.5 h-3.5 text-muted shrink-0" />}
              {c.pinned && <Icon name="pin" className="w-3.5 h-3.5 text-muted shrink-0" />}
              {unread && (
                <span aria-label={`${c.unread} ${t.unreadCount}`}
                  className={`min-w-5 h-5 px-1.5 rounded-full text-caption font-bold flex items-center justify-center text-white shrink-0 animate-scale-in ${c.muted ? 'bg-muted-fill' : 'bg-brand'}`}>
                  {c.unread > 0 ? (c.unread > 99 ? '99+' : c.unread) : ''}
                </span>
              )}
              {/* Room for the hover ⌄: the badges slide aside for it, as in WhatsApp, rather than sitting under it. */}
              <span aria-hidden className="hidden sm:block shrink-0 w-0 -ms-2 group-hover/row:w-6 group-hover/row:ms-0 group-focus-within/row:w-6 group-focus-within/row:ms-0 transition-[width,margin] duration-[var(--dur-fast)] ease-[var(--ease-standard)]" />
            </span>
          </span>
        </button>
        {/* WhatsApp puts one chevron at the end of the row on hover, and everything the row can do
            is behind it. A toolbar of loose icons made people guess at four glyphs instead of
            reading a list, and it sat over the end of the name. Touch keeps the long-press. */}
        <button type="button" aria-label={t.chatOptions} aria-haspopup="menu"
          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ c, x: r.left, y: r.bottom + 4 }); }}
          className={`hidden sm:flex absolute ${docked ? 'end-[15px]' : 'end-[7px]'} bottom-3 w-6 h-6 items-center justify-center rounded-full text-muted hover:text-ink
            opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto
            transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-standard)]`}>
          <Icon name="chevron" className="w-5 h-5 shrink-0" />
        </button>
      </li>
    );
  };

  // The hash alone is not enough: when that chat is already open (or the hash is already
  // .../settings) changing it does nothing visible, so the open chat is also told directly.
  const goInvite = () => {
    const f = all.find(c => c.kind === 'circle');
    if (!f) { openSheet('circle'); return; }
    try { sessionStorage.setItem('thikra_invite', String(f.id)); } catch { /* the event below still does it if the panel is open */ }
    location.hash = `/circle/${f.id}/settings`;
    window.dispatchEvent(new CustomEvent('thikra:invite', { detail: f.id }));
  };

  // WhatsApp's "New chat" is a pane that takes the list's place, not a card over it: a back arrow,
  // a search, the few things you can start, then everyone you know. On a phone there is only one
  // column, so there it stays the sheet it already was.
  if (docked && sheet === 'new') {
    const needle = newQ.trim().toLowerCase();
    const asPhone = /^\+?[\d\s()-]{7,}$/.test(newQ.trim()) && newQ.replace(/\D/g, '').length >= 7;
    const found = needle ? people.filter(p => p.name.toLowerCase().includes(needle) || p.via.toLowerCase().includes(needle)) : people;
    const start = (icon: IconName, label: string, go: () => void) => (
      <li key={label}>
        <button className="wa-row row-interactive w-full text-start flex items-center" onClick={go}>
          <span className="w-[49px] h-[49px] rounded-full bg-brand text-white flex items-center justify-center shrink-0">
            <Icon name={icon} className="w-6 h-6" />
          </span>
          <span className="min-w-0 flex-1 text-title text-ink truncate">{label}</span>
        </button>
      </li>
    );
    return (
      <div className="flex flex-col min-h-0 flex-1">
        <div className="px-4 h-[60px] shrink-0 flex items-center gap-5">
          <button type="button" aria-label={t.back} title={t.back} onClick={() => { setSheet(null); setNewQ(''); }}
            className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
            <Icon name="arrow-start" className="w-5 h-5" />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-title font-medium text-ink">{t.newChatTitle}</h1>
        </div>

        {/* Ringed in green while it is the only thing on the pane that takes typing. */}
        <label className="mx-4 shrink-0 flex items-center gap-2.5 h-11 px-4 rounded-full bg-[var(--color-input)]
          border border-green focus-within:shadow-[inset_0_0_0_1px_var(--color-green)]">
          <Icon name="search" className="w-5 h-5 text-muted shrink-0" />
          <input className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted"
            autoFocus type="search" spellCheck={false} autoComplete="off" value={newQ}
            placeholder={t.newChatSearch} aria-label={t.newChatSearch} onChange={e => setNewQ(e.target.value)} />
        </label>

        <div className="flex-1 min-h-0 overflow-y-auto pb-2 mt-2">
          {!needle && (
            <ul className="wa-list">
              {start('group', t.newGroup, () => setSheet('group'))}
              {start('heart', t.newFamilyCircle, () => setSheet('circle'))}
              {start('link', t.joinWithInvite, () => setSheet('join'))}
              {start('megaphone', t.priv.broadcast, () => { setSheet(null); setNewQ(''); window.dispatchEvent(new CustomEvent('thikra:panel', { detail: 'broadcast' })); })}
              {/* The invite that sat at the foot of the chat list lives here now, as WhatsApp has no card on its list. */}
              {start('arrow-out', t.inviteToTamtim, () => { setSheet(null); goInvite(); })}
            </ul>
          )}
          {/* A typed phone number can always be messaged, as in WhatsApp: nobody outside your chats is otherwise reachable from here. */}
          {asPhone && (
            <ul className="wa-list">
              {start('chats', t.messageNumber.replace('{n}', newQ.trim()), async () => {
                setError('');
                const phone = withCountry(newQ, lang);
                try { const r = await openDirect({ phone }); setSheet(null); setNewQ(''); await load(); onOpen(r.id); } catch (e) { failNumber(e, phone); }
              })}
            </ul>
          )}
          {asPhone && notOn && notOn === withCountry(newQ, lang) && <InviteNumber phone={notOn} />}
          {asPhone && error && <p role="alert" className="px-4 py-2 text-body text-danger">{error}</p>}
          {/* People in name order under a letter each, as WhatsApp lists contacts; a name that does not start with a letter goes under "#". */}
          {asPhone && found.length === 0 ? null : found.length === 0
            ? <p className="px-4 py-6 text-preview text-muted text-center">{t.noResults}</p>
            : letterGroups(found, lang).map(([letter, list]) => (
                <section key={letter} aria-label={letter}>
                  <h3 className="ps-8 pe-4 pt-7 pb-3.5 text-body text-[var(--color-green)]" aria-hidden><bdi>{letter}</bdi></h3>
                  <ul className="wa-list">
                    {list.map(p => (
                      <li key={p.id}>
                        <button className="wa-row row-interactive w-full text-start flex items-center" onClick={() => { setSheet(null); setNewQ(''); openPerson(p); }}>
                          <Avatar name={p.name} kind="direct" photo={null} person={{ id: p.id, avatarAt: p.avatarAt ?? null }} className="w-[49px] h-[49px] text-title" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-title text-ink"><bdi>{p.name}</bdi></span>
                            {p.via && <span className="block truncate text-preview text-muted"><bdi>{p.via}</bdi></span>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
        </div>
      </div>
    );
  }

  // Locked chats (once the PIN is in) and message requests are pages of the list pane in WhatsApp, as Archived is:
  // "← Locked chats", then the chats as ordinary rows. Not boxes over the screen.
  const paneOf = folder && lock.unlocked ? 'locked' : asking ? 'requests' : null;
  if (docked && paneOf) {
    const close = () => { setFolder(false); setAsking(false); };
    const items = paneOf === 'locked' ? lockedChats : requests;
    return (
      <div className="flex flex-col min-h-0 flex-1 animate-slide-in [--slide-from:-0.75rem]" onKeyDown={e => { if (e.key === 'Escape') close(); }}>
        <div className="flex items-center gap-5 px-4 h-[60px] shrink-0">
          <button type="button" onClick={close} aria-label={t.back} title={t.back} autoFocus
            className="w-10 h-10 -ms-1 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
            <Icon name="arrow-start" className="w-5 h-5" />
          </button>
          <h1 className="flex-1 min-w-0 truncate text-title font-medium text-ink">{paneOf === 'locked' ? t.priv.lockedChats : t.req.title}</h1>
        </div>
        {paneOf === 'requests' && <p className="px-8 py-3 text-center text-preview text-muted border-b border-line">{t.req.help}</p>}
        <ul className="flex-1 min-h-0 overflow-y-auto">
          {items.length === 0 && <li className="p-6 text-body text-muted text-center">{paneOf === 'requests' ? t.req.none : ''}</li>}
          {items.map(c => (
            <li key={c.id}>
              <button className="w-full px-4 py-3 flex items-center gap-3.5 text-start hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]" onClick={() => { close(); onOpen(c.id); }}>
                <Avatar name={c.name} kind={c.kind} photo={c.photo} person={c.peerId ? { id: c.peerId, avatarAt: c.peerAvatarAt } : null} className="w-12 h-12 text-title" />
                <span className="min-w-0 flex-1 border-b border-line pb-3 -mb-3">
                  <b className="block truncate font-medium text-ink"><bdi>{c.name}</bdi></b>
                  <span className="flex items-center gap-1 text-body text-muted min-w-0"><Preview c={c} /></span>
                </span>
                {c.unread > 0 && <span className="w-2.5 h-2.5 rounded-full bg-brand shrink-0" aria-label={t.unreadCount} />}
              </button>
            </li>
          ))}
        </ul>
        {paneOf === 'locked' && (
          <div className="px-4 py-3 border-t border-line">
            <button className="danger-row !text-ink !px-2 rounded-lg" onClick={() => { deviceLock.lock(); close(); }}><Icon name="lock" className="w-5 h-5 shrink-0" />{t.priv.lockNow}</button>
          </div>
        )}
      </div>
    );
  }


  return (
    <div className={docked ? 'flex flex-col min-h-0 flex-1' : 'flex flex-col min-h-full gap-4'}>
      {/* The pane names itself, with the one thing you start from here beside it: a new chat. A desktop
          messenger puts the title and that button on one line, and everything else below it. */}
      {/* Archived is a page of its own in WhatsApp: "← Archived", a line about how it behaves, then only those chats. */}
      {filter === 'archived' ? (
        <div className={`flex items-center gap-5 ${docked ? 'px-4 h-[60px] shrink-0' : 'pt-2 pb-1'}`}>
          <button type="button" onClick={() => setFilter('all')} aria-label={t.back} title={t.back}
            className="w-10 h-10 -ms-1 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
            <Icon name="arrow-start" className="w-5 h-5" />
          </button>
          <h1 className="flex-1 min-w-0 truncate text-title font-medium text-ink">{t.archivedChats}</h1>
        </div>
      ) : <>
      <div className={`flex items-center gap-1 ${docked ? 'px-4 h-[60px] shrink-0' : 'pt-2 pb-1'}`}>
        <h1 className="flex-1 min-w-0 truncate text-panel font-semibold text-ink">{t.tabChats}</h1>
        {/* WhatsApp Web: two plain 40px icons, New chat then ⋮. */}
        <button className="w-10 h-10 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]"
          aria-label={t.newChatTitle} title={t.newChatTitle} onClick={() => openSheet('new')}>
          <Icon name="chat-plus" className="w-6 h-6" />
        </button>
        <button type="button" aria-label={t.chatOptions} title={t.chatOptions} aria-haspopup="menu"
          onClick={e => setHubMenu(hubMenu ? null : e.currentTarget)}
          className="w-10 h-10 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
          <Icon name="more" className="w-6 h-6" />
        </button>
      </div>

      <label className={`group/search flex items-center gap-2.5 h-10 px-4 rounded-full bg-[var(--color-input)] border border-transparent
        transition-[border-color,box-shadow] duration-[var(--dur-fast)] ${docked ? 'mx-4 shrink-0' : 'elevated-1'}
        focus-within:border-green focus-within:shadow-[inset_0_0_0_1px_var(--color-green)]`}>
        <Icon name="search" className="w-5 h-5 text-muted shrink-0" />
        {/* A search term is not prose: no spellcheck squiggle, no capitalising, no autocorrect fighting an Arabic name. */}
        <input ref={searchRef} type="search" value={query} placeholder={t.searchOrStart} aria-label={t.searchOrStart}
          spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
          onChange={e => setQuery(e.target.value)}
          className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" />
        {/* The browser's own clear button goes with `appearance: none` (which the field needs, so a selection or an
            autofill tint is not clipped into a pill), so the field carries its own. */}
        {query ? (
          <button type="button" aria-label={t.clearSearch} title={t.clearSearch}
            onClick={() => { setQuery(''); searchRef.current?.focus(); }}
            className="shrink-0 w-6 h-6 rounded-full text-muted hover:text-ink hover:bg-line flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
            <Icon name="x" className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </label>

      {all.length > 0 && query.trim().length < 2 && (
        <div className={`flex gap-2 overflow-x-auto no-scrollbar ${docked ? 'px-4 py-2 shrink-0' : '-mx-1 px-1 pb-0.5'}`} role="group">
          {chip('all', t.filterAll)}
          {chip('unread', t.filterUnread, counts.unread)}
          {chip('favourites', t.filterFavourites, counts.favourites)}
          {chip('groups', t.filterGroups, counts.groups)}
          {counts.family > 0 && chip('family', t.filterFamily, counts.family)}
          {lists.map(l => {
            const on = listId === l.id;
            return (
              <button key={`list-${l.id}`} onClick={() => setListId(on ? null : l.id)} aria-pressed={on}
                className={`shrink-0 h-[33px] px-3.5 rounded-full text-body inline-flex items-center gap-1.5 transition-[background-color,color,box-shadow] duration-[var(--dur-fast)]
                  ${on ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:text-ink hover:bg-[var(--color-selected)]/60'}`}><bdi>{l.name}</bdi></button>
            );
          })}
          <button onClick={() => setListsOpen(true)} aria-label={t.lists.manage}
            className="shrink-0 w-8 h-8 rounded-full inline-flex items-center justify-center border border-line text-muted
              transition-[background-color,color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
              hover:text-ink hover:bg-[var(--color-selected)]/60">
            <Icon name="plus" className="w-[18px] h-[18px]" />
          </button>
        </div>
      )}
      </>}

      {listsOpen && <ListsDialog lists={lists} chats={all} onChange={next => { setLists(next); if (listId !== null && !next.some(l => l.id === listId)) setListId(null); }} onClose={() => setListsOpen(false)} />}

      {/* WhatsApp Web's rows above the chats: an icon where the avatar goes, the name, a count at the end. No card. */}
      {filter === 'archived' ? (
        keepArchived !== false && <p className="px-8 py-4 text-center text-preview text-muted border-b border-line">{t.keepArchivedNote}</p>
      ) : !query.trim() && <>
        {counts.archived > 0 && (
          <button className={`wa-top-row ${docked ? '' : '-mx-2'}`} onClick={() => { setFilter('archived'); setListId(null); }}>
            <span aria-hidden className="wa-top-icon"><Icon name="archive" className="w-6 h-6" /></span>
            <span className="min-w-0 flex-1 text-title text-ink">{t.archivedChats}</span>
            <span className="text-caption font-medium text-green">{counts.archived}</span>
          </button>
        )}
        {lockedChats.length > 0 && filter === 'all' && (
          <button className={`wa-top-row ${docked ? '' : '-mx-2'}`} onClick={() => setFolder(true)}>
            <span aria-hidden className="wa-top-icon"><Icon name="lock" className="w-6 h-6" /></span>
            <span className="min-w-0 flex-1 text-title text-ink">{t.priv.lockedChats}</span>
            <span className="text-caption font-medium text-green">{lockedChats.length}</span>
          </button>
        )}
        {requests.length > 0 && (
          <button className={`wa-top-row ${docked ? '' : '-mx-2'}`} onClick={() => setAsking(true)}>
            <span aria-hidden className="wa-top-icon"><Icon name="envelope" className="w-6 h-6" /></span>
            <span className="min-w-0 flex-1 text-title text-ink">{t.req.title}</span>
            <span className="text-caption font-medium text-green">{requests.length}</span>
          </button>
        )}
      </>}
      {error && !sheet && <p role="alert" className="text-body text-danger">{error}</p>}

      {list === null ? <div className={docked ? 'flex-1 min-h-0 overflow-y-auto' : ''}>{loadFailed ? <ErrorState onRetry={load} /> : null}</div> : (
        <div className={docked ? 'flex-1 min-h-0 overflow-y-auto pb-2 space-y-4' : 'space-y-5'}>
          {query.trim().length >= 2 && (
            <div className="space-y-1.5">
              {/* One scrolling line of facets, as the filter chips above do: on a phone these wrapped into three
                  ragged rows and pushed the results off the screen. */}
              <div className={`flex gap-2 overflow-x-auto no-scrollbar ${docked ? 'px-4 py-1' : '-mx-1 px-1 pb-0.5'}`} role="group" aria-label={t.searchMessages}>
                {([['', t.filterAll], ['text', t.facet.text], ['photo', t.photoWord], ['video', t.videoWord], ['voice', t.voiceWord], ['file', t.fileWord], ['link', t.facet.link]] as const).map(([k, label]) => (
                  <button key={k || 'any'} type="button" aria-pressed={kind === k} onClick={() => setKind(k as typeof kind)}
                    className={`shrink-0 h-8 px-3 rounded-full border border-line text-[0.8333rem] transition-colors duration-[var(--dur-fast)] ${kind === k ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:text-ink hover:bg-[var(--color-selected)]/60'}`}>{label}</button>
                ))}
                <span aria-hidden className="shrink-0 self-center w-px h-5 bg-line mx-0.5" />
                {/* When, said the way people say it. A raw pair of date boxes was the first try and it looked like a form. */}
                {RANGES.map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(range === k ? '' : k)}
                    className={`shrink-0 h-8 px-3 rounded-full border border-line text-[0.8333rem] inline-flex items-center gap-1.5 transition-colors duration-[var(--dur-fast)] ${range === k ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:text-ink hover:bg-[var(--color-selected)]/60'}`}>
                    {k === 'custom' && <Icon name="clock" className="w-4 h-4" />}{label(t)}
                  </button>
                ))}
              </div>
              {range === 'custom' && (
                <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-card border border-line elevated-1 px-3 py-1.5 animate-slide-up">
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-caption text-muted">{t.facet.from}</span>
                    <input type="date" dir="ltr" className="bare-input bg-transparent text-body text-ink w-[8.5rem]" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} />
                  </label>
                  <span aria-hidden className="text-muted">–</span>
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-caption text-muted">{t.facet.to}</span>
                    <input type="date" dir="ltr" className="bare-input bg-transparent text-body text-ink w-[8.5rem]" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} />
                  </label>
                  {(from || to) && (
                    <button type="button" className="text-caption text-muted hover:text-ink underline underline-offset-2" onClick={() => { setFrom(''); setTo(''); }}>{t.facet.clear}</button>
                  )}
                </div>
              )}
            </div>
          )}
          {query.trim().length >= 2 && shown.length === 0 && peopleShown.length === 0 && hits.length === 0 && (
            <p className="px-6 py-5 text-center text-body text-muted">{t.noResults}</p>
          )}
          {shown.length === 0 && peopleShown.length === 0 && query.trim().length < 2 && (all.length === 0 ? (
            <Onboarding onCreate={() => openSheet('circle')} onJoin={() => openSheet('join')} />
          ) : (
            <EmptyFilter t={t} filter={query.trim() ? null : filter}
              onAll={() => { setFilter('all'); setListId(null); }} onGroup={() => openSheet('group')} />
          ))}
          {sectioned ? (
            <>
              {fam.length > 0 && <Section docked={docked} title={t.sectionFamily}>{fam.map(row)}</Section>}
              {others.length > 0 && <Section docked={docked} title={t.sectionChats}>{others.map(row)}</Section>}
            </>
          ) : shown.length > 0 && <ul className={docked ? 'wa-list' : 'space-y-0.5'}>{shown.map(row)}</ul>}
          {query.trim().length >= 2 && hits.length > 0 && (
            <Section docked={docked} title={t.searchMessages}>
              {hits.map((m, i) => (
                <li key={m.id} className="animate-slide-up" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                  <button className={`w-full text-start ${docked ? 'px-4 py-3 hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]' : 'row-interactive px-3 py-2.5 rounded-2xl'}`} onClick={() => openHit(m)}>
                    <span className="flex items-baseline gap-2">
                      <b className="min-w-0 flex-1 truncate"><bdi>{m.circleName}</bdi></b>
                      <span className="text-caption text-muted shrink-0">{listTime(m.createdAt, lang, t)}</span>
                    </span>
                    <span className="block text-body text-muted truncate">
                      {m.userId !== null && m.userId === me_id.current ? <span>{t.youLabel}: </span> : m.author ? <span className="text-ink"><bdi>{m.author}</bdi>: </span> : null}
                      {m.kind === 'voice' ? (m.transcript || t.voiceWord)
                        : m.body ? plainText(m.body)
                        : m.attachment === 'image' ? t.photoWord : m.attachment === 'video' ? t.videoWord : t.fileWord}
                    </span>
                  </button>
                </li>
              ))}
            </Section>
          )}
          {query.trim().length >= 2 && skipped > 0 && (
            <p className={`text-preview text-muted flex items-start gap-2 ${docked ? 'px-4' : 'px-3'}`}><Icon name="lock" className="w-3.5 h-3.5 mt-0.5 shrink-0" /><span>{t.searchSkipped.replace('{n}', String(skipped))}</span></p>
          )}
          {peopleShown.length > 0 && (
            <Section docked={docked} title={t.sectionPeople} note={t.sectionPeopleNote}>
              {peopleShown.map((p, i) => (
                <li key={p.id} className="animate-slide-up" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                  <button className="row-interactive w-full px-3 py-3 rounded-2xl text-start flex items-center gap-3.5" onClick={() => openPerson(p)}>
                    <PersonAvatar id={p.id} name={p.name} avatarAt={p.avatarAt} className="w-12 h-12 text-title" />
                    <span className="min-w-0 flex-1"><b className="block truncate">{p.name}</b><span className="block text-body text-muted truncate">{p.via}</span></span>
                    <Icon name="chats" className="w-5 h-5 text-muted shrink-0" />
                  </button>
                </li>
              ))}
            </Section>
          )}
        </div>
      )}

      {/* Sits at the foot of the list (and of the sidebar on desktop): the nudge that turns a quiet
          app into a busy one. When nobody else has joined yet it says so, in words. */}
      {list !== null && all.length > 0 && !docked && (
        <div className="mt-auto pt-2">
          <button onClick={goInvite}
            className={`group/closer w-full text-start flex items-center transition-[box-shadow,border-color,transform] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
              ${docked ? 'row-interactive gap-[0.9375rem] px-[0.875rem] py-3' : `gap-3.5 p-3.5 rounded-2xl bg-card border border-line elevated-1
                hover:shadow-[var(--shadow-e2)] hover:border-green/40 hover:-translate-y-0.5`}`}>
            <span className={`rounded-xl bg-green-soft text-[var(--color-on-soft)] flex items-center justify-center shrink-0 ${docked ? 'w-10 h-10' : 'w-11 h-11'}`}>
              <Icon name="group" className={docked ? 'w-5 h-5' : 'w-6 h-6'} />
            </span>
            <span className="min-w-0 flex-1">
              <b className={`block text-ink ${docked ? 'text-title font-normal' : ''}`}>{t.closerTitle}</b>
              <span className={`block text-muted ${docked ? 'text-preview truncate' : 'text-body'}`}>{people.length === 0 && fam.length > 0 ? t.lonelyAction : t.closerBody}</span>
            </span>
            <Icon name="arrow-out" className="w-5 h-5 text-muted shrink-0 transition-transform duration-[var(--dur-fast)] group-hover/closer:translate-x-0.5 group-hover/closer:-translate-y-0.5 group-hover/closer:text-green rtl:-scale-x-100" />
          </button>
        </div>
      )}

      {/* WhatsApp's row menu: a list anchored where you opened it, not a card in the middle of the
          screen. Icon, then label, with the ones that take something away kept below a line. */}
      {menu && (
        // WhatsApp Web's chat-row menu, in its order: Archive, Mute ▸, Pin, Mark as unread, Add to favourites, Add to list ▸, Lock.
        <Menu at={{ x: menu.x, y: menu.y }} onClose={() => setMenu(null)} label={t.chatOptions} items={[
          { icon: 'archive', label: menu.c.archived ? t.unarchiveChat : t.archiveChat, onSelect: () => pref(menu.c, { archived: !menu.c.archived }) },
          menu.c.muted
            ? { icon: 'mute', label: `${t.unmute}${menu.c.mutedUntil ? ` (${t.mutedUntilWord} ${toDate(menu.c.mutedUntil).toLocaleString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' })})` : ''}`, onSelect: () => pref(menu.c, { muted: false }) }
            : { icon: 'mute', label: t.muteNotifs, sub: [
                { label: t.mute8h, onSelect: () => pref(menu.c, { muted: true, muteHours: 8 }) },
                { label: t.mute1w, onSelect: () => pref(menu.c, { muted: true, muteHours: 168 }) },
                { label: t.muteAlways, onSelect: () => pref(menu.c, { muted: true }) },
              ] },
          { icon: 'pin', label: menu.c.pinned ? t.unpin : t.pin, onSelect: () => pref(menu.c, { pinned: !menu.c.pinned }) },
          ...(menu.c.unread === 0 && !menu.c.markedUnread ? [{ icon: 'check-double' as const, label: t.markUnread, onSelect: () => pref(menu.c, { markedUnread: true }) }] : []),
          { icon: menu.c.favourite ? 'star-fill' : 'star', label: menu.c.favourite ? t.removeFavourite : t.addFavourite, onSelect: () => pref(menu.c, { favourite: !menu.c.favourite }) },
          { icon: 'filter', label: t.addToList, sub: [
            ...lists.map(l => {
              const inIt = l.circleIds.includes(menu.c.id), c = menu.c;
              return { label: l.name, checked: inIt, onSelect: () => { setMenu(null); api(`/lists/${l.id}`, { method: 'PATCH', body: { circleIds: inIt ? l.circleIds.filter(x => x !== c.id) : [...l.circleIds, c.id] } }).then(() => loadLists().then(setLists)).catch(fail); } };
            }),
            ...(lists.length ? ['sep' as const] : []),
            { icon: 'plus' as const, label: t.lists.manage, onSelect: () => { setMenu(null); setListsOpen(true); } },
          ] },
          'sep',
          { icon: 'lock', label: t.priv.lockChat, onSelect: () => { const c = menu.c; setMenu(null); if (lock.unlocked) pref(c, { locked: true }); else setLocking(c); } },
          ...(menu.c.kind === 'direct' ? [{ icon: 'trash' as const, label: t.deleteChatOk, danger: true, onSelect: () => void deleteChat(menu.c) }] : []),
        ]} />
      )}
      {/* The header's overflow: the places the rail also reaches, for anyone who looks here first. */}
      {hubMenu && (
        <Menu at={hubMenu} align="end" onClose={() => setHubMenu(null)} label={t.chatOptions} items={[
          { icon: 'group', label: t.newGroup, onSelect: () => openSheet('group') },
          { icon: 'heart', label: t.newFamilyCircle, onSelect: () => openSheet('circle') },
          { icon: 'bell', label: t.rm.title, onSelect: () => { location.hash = '#/reminders'; } },
          { icon: 'star', label: t.rowStarred, onSelect: () => window.dispatchEvent(new CustomEvent('thikra:panel', { detail: 'starred' })) },
          { icon: 'megaphone', label: t.priv.broadcast, onSelect: () => window.dispatchEvent(new CustomEvent('thikra:panel', { detail: 'broadcast' })) },
          { icon: 'archive', label: t.archivedChats, onSelect: () => setFilter('archived') },
          { icon: 'lock', label: t.priv.lockedChats, onSelect: () => setFolder(true) },
          'sep',
          { icon: 'key', label: t.logout, onSelect: () => window.dispatchEvent(new CustomEvent('thikra:logout')) },
        ]} />
      )}
      {locking && <PinGate onClose={() => setLocking(null)} onDone={() => { const c = locking; setLocking(null); pref(c, { locked: true }); }} />}
      {folder && (lock.unlocked ? (!docked &&
        <Dialog onClose={() => setFolder(false)} label={t.priv.lockedChats}>
          <h2 className="text-title font-bold flex items-center gap-2"><Icon name="lock" className="w-5 h-5 text-green" />{t.priv.lockedChats}</h2>
          <ul className="mt-3 space-y-0.5 max-h-72 overflow-y-auto">
            {lockedChats.map(c => <li key={c.id}><button className="row-interactive w-full p-2 rounded-xl text-start flex items-center gap-3" onClick={() => { setFolder(false); onOpen(c.id); }}><Avatar name={c.name} kind={c.kind} photo={c.photo} person={c.kind === 'direct' && c.peerId ? { id: c.peerId, avatarAt: c.peerAvatarAt } : null} className="w-9 h-9 text-header" /><b className="truncate flex-1">{c.name}</b>
                    {e2on && <ChatTypeBadge encrypted={c.encrypted} kind={c.kind} />}{c.unread > 0 && <span className="w-2.5 h-2.5 rounded-full bg-brand" aria-label={t.unreadCount} />}</button></li>)}
          </ul>
          <div className="mt-4 flex gap-2"><button className="btn btn-primary flex-1" onClick={() => { deviceLock.lock(); setFolder(false); }}>{t.priv.lockNow}</button><button className="btn btn-ghost" onClick={() => setFolder(false)}>{t.close}</button></div>
        </Dialog>
      ) : <PinGate onClose={() => setFolder(false)} onDone={() => {}} otherDevice={!lock.hasPin} />)}
      {asking && !docked && (
        <Dialog onClose={() => setAsking(false)} label={t.req.title}>
          <h2 className="text-title font-bold flex items-center gap-2"><Icon name="envelope" className="w-5 h-5 text-gold-dark" />{t.req.title}</h2>
          <p className="mt-1 text-body text-muted">{t.req.help}</p>
          <ul className="mt-3 space-y-0.5 max-h-80 overflow-y-auto">
            {requests.length === 0 && <li className="p-3 text-body text-muted text-center">{t.req.none}</li>}
            {requests.map(c => (
              <li key={c.id}>
                <button className="row-interactive w-full p-2 rounded-xl text-start flex items-center gap-3" onClick={() => { setAsking(false); onOpen(c.id); }}>
                  <Avatar name={c.name} kind={c.kind} photo={c.photo} person={c.peerId ? { id: c.peerId, avatarAt: c.peerAvatarAt } : null} className="w-10 h-10 text-header" />
                  <span className="min-w-0 flex-1"><b className="block truncate">{c.name}</b><span className="flex items-center gap-1 text-body text-muted min-w-0"><Preview c={c} /></span></span>
                  <Icon name="chevron" className="w-4 h-4 text-muted -rotate-90 rtl:rotate-90 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
          <button className="btn btn-ghost w-full mt-4" onClick={() => setAsking(false)}>{t.close}</button>
        </Dialog>
      )}
      {broadcast && <BroadcastLists onClose={() => setBroadcast(false)} />}

      {sheet && (
        <Dialog onClose={() => { setSheet(null); setError(''); }} label={sheetTitle}>
          <h2 className="text-title font-bold">{sheetTitle}</h2>
          {sheet === 'new' ? (
            <div className="mt-3 flex flex-col gap-1">
              {e2on && <p className="text-preview text-muted px-1 pb-1">{t.e2ee.chooseFixed}</p>}
              {([
                ['chat', 'chats', e2on ? t.e2ee.optDirect : t.newChat, e2on ? t.e2ee.optDirectHelp : '', e2on],
                ['group', 'group', e2on ? t.e2ee.optGroup : t.newGroup, e2on ? t.e2ee.optGroupHelp : '', e2on],
                ['circle', 'heart', e2on ? t.e2ee.optCircle : t.newFamilyCircle, e2on ? t.e2ee.optCircleHelp : '', false],
                ['join', 'link', t.joinWithInvite, '', false],
                ['broadcast', 'send', t.priv.broadcast, '', false],
              ] as const).map(([k, ic, label, help, locked]) => (
                <button key={k} className="row-interactive w-full flex items-center gap-3 p-2.5 rounded-xl text-start"
                  onClick={() => { if (k === 'broadcast') { setSheet(null); setBroadcast(true); } else setSheet(k); }}>
                  <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name={ic} className="w-5 h-5" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 font-bold">{label}{locked && <Icon name="lock" className="w-3.5 h-3.5 text-green" />}</span>
                    {help && <span className="block text-preview text-muted">{help}</span>}
                  </span>
                  <Icon name="chevron" className="w-4 h-4 text-muted -rotate-90 rtl:rotate-90" />
                </button>
              ))}
            </div>
          ) : (
            <form onSubmit={submit} className="mt-3 space-y-2">
              <input className="field" autoFocus required dir={sheet === 'group' || sheet === 'circle' ? undefined : 'ltr'}
                inputMode={sheet === 'chat' ? 'tel' : undefined} maxLength={60}
                placeholder={sheet === 'chat' ? t.phoneNumber : sheet === 'join' ? t.inviteCode : sheet === 'group' ? t.groupNameHint : t.circleName}
                value={field} onChange={e => setField(e.target.value)} />
              {sheet === 'circle' && <p className="text-preview text-muted">{t.kindCircle}</p>}
              {e2on && sheet === 'circle' && <p className="text-preview text-muted">{t.e2ee.optCircleHelp}</p>}
              {e2on && sheet === 'group' && <><p className="text-preview text-muted flex items-start gap-1.5"><Icon name="lock" className="w-3.5 h-3.5 mt-0.5 shrink-0" />{t.e2ee.optGroupHelp}</p><p className="text-preview text-muted">{t.e2ee.notAudited}</p><p className="text-preview text-muted">{t.e2ee.lostWarn}</p></>}
              {e2on && sheet === 'chat' && <><p className="text-preview text-muted flex items-start gap-1.5"><Icon name="lock" className="w-3.5 h-3.5 mt-0.5 shrink-0" />{t.e2ee.optDirectHelp}</p><p className="text-preview text-muted">{t.e2ee.notAudited}</p><p className="text-preview text-muted">{t.e2ee.lostWarn}</p></>}
              {error && <p role="alert" className="text-body text-danger">{error}</p>}
              {sheet === 'chat' && notOn && notOn === withCountry(field, lang) && <div className="-mx-4"><InviteNumber phone={notOn} /></div>}
              {/* WhatsApp's dialog buttons: at the bottom on the end side, the way out first and the action last. */}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" className="btn btn-ghost !px-5" onClick={() => setSheet('new')}>{t.back}</button>
                <button className="btn !px-6">{sheet === 'chat' ? t.startChat : sheet === 'join' ? t.join : t.create}</button>
              </div>
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
}

/** The illustration used by the empty list and the desktop welcome pane: two stacked tiles and
 *  a pair of gold sparkles, drawn from the theme tokens so it follows light and dark. */
export function HeroArt({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const lg = size === 'lg';
  return (
    <div aria-hidden className={`relative ${lg ? 'w-48 h-40' : 'w-40 h-32'} animate-scale-in`}>
      <span className={`absolute end-2 top-0 ${lg ? 'w-32 h-32' : 'w-26 h-26'} rounded-[2rem] rotate-6 bg-line/70 border border-line flex items-center justify-center`}>
        <span className={`${lg ? 'w-14 h-14 border-[6px]' : 'w-11 h-11 border-[5px]'} rounded-full border-green/50`} />
      </span>
      <span className={`absolute start-4 bottom-0 ${lg ? 'w-24 h-24' : 'w-20 h-20'} rounded-[1.6rem] bg-brand text-white flex items-center justify-center elevated-3 ring-4 ring-paper`}>
        <Icon name="group" className={lg ? 'w-12 h-12' : 'w-10 h-10'} />
      </span>
      <span className="absolute start-0 top-2 text-gold-dark animate-pulse-soft"><Icon name="sparkle" className="w-5 h-5" /></span>
      <span className="absolute end-0 bottom-3 text-gold-dark animate-pulse-soft [animation-delay:600ms]"><Icon name="sparkle" className="w-4 h-4" /></span>
    </div>
  );
}

/** What Tamtim is for, in three lines. Shown under the first-run empty state and the welcome pane. */
export function FeatureList({ layout = 'stack' }: { layout?: 'stack' | 'row' }) {
  const { t } = useI18n();
  const items: Array<[IconName, string, string]> = [
    ['heart', t.featCircleTitle, t.featCircleBody],
    ['memory', t.featMemoryTitle, t.featMemoryBody],
    ['envelope', t.featSealedTitle, t.featSealedBody],
  ];
  return (
    <ul className={layout === 'row' ? 'grid grid-cols-3 gap-3' : 'space-y-2'}>
      {items.map(([ic, title, body], i) => (
        <li key={ic} className={`animate-slide-up flex gap-3 p-3.5 rounded-2xl bg-card border border-line elevated-1 ${layout === 'row' ? 'flex-col text-start' : 'items-center text-start'}`}
          style={{ animationDelay: `${120 + i * 70}ms` }}>
          <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name={ic} className="w-5 h-5" /></span>
          <span className="min-w-0">
            <b className="block text-body text-ink">{title}</b>
            <span className="block text-body text-muted leading-snug mt-0.5">{body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** First run: no chats at all. A composed welcome instead of an empty card at the top of a blank page. */
function Onboarding({ onCreate, onJoin }: { onCreate: () => void; onJoin: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center text-center pt-4 pb-2 gap-6">
      <HeroArt />
      <div className="space-y-2 max-w-sm animate-slide-up">
        <p className="text-caption font-bold uppercase tracking-[0.16em] text-green">{t.hubWelcomeEyebrow}</p>
        <h2 className="text-panel font-bold !text-ink tracking-tight">{t.onbTitle}</h2>
        <p className="text-body text-muted leading-relaxed">{t.onbText}</p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2 w-full max-w-sm animate-slide-up [animation-delay:80ms]">
        <button className="btn flex-1 h-12 !rounded-2xl inline-flex items-center justify-center gap-2" onClick={onCreate}><Icon name="plus" className="w-5 h-5" />{t.newFamilyCircle}</button>
        <button className="btn btn-ghost flex-1 h-12 !rounded-2xl inline-flex items-center justify-center gap-2" onClick={onJoin}><Icon name="link" className="w-5 h-5" />{t.joinWithInvite}</button>
      </div>
      <div className="w-full max-w-sm"><FeatureList /></div>
    </div>
  );
}

/** The right-hand pane on a wide screen when no chat is open. */
/** `empty` is the first-run case: there is nothing to pick yet, so inviting the family
 *  is the only thing to say. Telling someone to pick a conversation they do not have
 *  reads as a broken screen. */
export function ChatWelcome({ empty }: { empty?: boolean } = {}) {
  const { t } = useI18n();
  // A browser just signed in and not linked yet: WhatsApp Web's QR code first, so the encrypted chats open with their messages.
  const link = useNeedsLink();
  const { on: e2eeOn } = useE2ee();
  const [later, setLater] = useState(false);
  if (link.needed && !later && !empty) return (
    <div className="h-full overflow-y-auto bg-paper flex items-center justify-center px-6 py-10">
      <LinkBrowser onDone={() => { if (link.needed) setLater(true); }} onLinked={link.done} />
    </div>
  );
  return (
    <div className="h-full flex flex-col bg-paper">
      <div className="flex-1 overflow-y-auto flex items-center justify-center px-8 py-10">
        <div className="max-w-xl w-full flex flex-col items-center text-center gap-6">
          <HeroArt size="lg" />
          <div className="space-y-3 animate-slide-up">
            <p className="text-caption font-bold uppercase tracking-[0.16em] text-green">{t.hubWelcomeEyebrow}</p>
            <h2 className="text-4xl font-bold !text-ink tracking-tight">{empty ? t.onbTitle : t.hubWelcomeTitle}</h2>
            <p className="text-muted text-title leading-relaxed max-w-lg mx-auto text-balance">{empty ? t.onbText : t.hubWelcomeBody}</p>
          </div>
          <div className="w-full pt-4"><FeatureList layout="row" /></div>
        </div>
      </div>
      {/* The promise that belongs at the foot of an empty conversation pane, where this kind of app keeps it: only while
          encryption is on (with it switched off it would not be true). */}
      {e2eeOn && (
        <p className="shrink-0 pb-6 flex items-center justify-center gap-2 text-caption text-muted">
          <Icon name="lock" className="w-3.5 h-3.5 shrink-0" />{t.e2ee.whatPrivate}
        </p>
      )}
    </div>
  );
}

function Section({ title, note, children, docked }: { title: string; note?: string; children: React.ReactNode; docked?: boolean }) {
  return (
    <section>
      <h3 className={`text-preview font-medium text-muted mb-1.5 ${docked ? 'px-4 pt-3' : 'px-3'}`}>{title}</h3>
      <ul className={docked ? 'wa-list' : 'space-y-0.5'}>{children}</ul>
      {note && <p className={`text-preview text-muted mt-1.5 ${docked ? 'px-4' : 'px-3'}`}>{note}</p>}
    </section>
  );
}


/**
 * What a filter shows when it holds nothing. Each one says what is missing in its own words and
 * offers the way out, rather than a single "nothing matched" that leaves you stuck on an empty pane.
 */
function EmptyFilter({ t, filter, onAll, onGroup }: {
  t: ReturnType<typeof useI18n>['t'];
  /** null while searching: then it really is "nothing matched". */
  filter: Filter | null;
  onAll: () => void;
  onGroup: () => void;
}) {
  const kinds: Record<Filter, { icon: IconName; title: string; body: string; link?: [string, () => void] }> = {
    all: { icon: 'chats', title: t.chatNoMatch, body: '' },
    unread: { icon: 'check-double', title: t.emptyUnread, body: t.emptyUnreadBody, link: [t.viewAllChats, onAll] },
    favourites: { icon: 'star', title: t.emptyFavourites, body: t.emptyFavouritesBody, link: [t.viewAllChats, onAll] },
    groups: { icon: 'group', title: t.emptyGroups, body: t.emptyGroupsBody, link: [t.newGroup, onGroup] },
    archived: { icon: 'archive', title: t.emptyArchivedChats, body: '', link: [t.viewAllChats, onAll] },
    family: { icon: 'heart', title: t.chatNoMatch, body: '', link: [t.viewAllChats, onAll] },
  };
  const k = filter ? kinds[filter] : { icon: 'search' as IconName, title: t.chatNoMatch, body: '', link: undefined };
  return (
    <div className="py-16 px-8 flex flex-col items-center text-center gap-2 animate-fade-in">
      <span className="w-[72px] h-[72px] mb-2 rounded-full bg-green-soft text-[var(--color-on-soft)] flex items-center justify-center">
        <Icon name={k.icon} className="w-9 h-9" />
      </span>
      <p className="text-title text-ink">{k.title}</p>
      {k.body && <p className="text-preview text-muted max-w-[34ch]">{k.body}</p>}
      {k.link && (
        <button type="button" onClick={k.link[1]}
          className="mt-4 text-body font-medium text-green hover:underline underline-offset-4">
          {k.link[0]}
        </button>
      )}
    </div>
  );
}

/** People sorted by name in the screen's language and grouped by their first letter, "#" for anything else. */
function letterGroups<T extends { name: string }>(list: T[], lang: string): [string, T[]][] {
  const coll = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
  const sorted = [...list].sort((a, b) => coll.compare(a.name, b.name));
  const groups = new Map<string, T[]>();
  for (const p of sorted) {
    const first = [...p.name.trim()][0] ?? '';
    const key = /\p{L}/u.test(first) ? first.toLocaleUpperCase(lang) : '#';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  // "#" first, as WhatsApp lists numbers and symbols before the letters.
  return [...groups].sort(([a], [b]) => (a === '#' ? -1 : b === '#' ? 1 : 0));
}

