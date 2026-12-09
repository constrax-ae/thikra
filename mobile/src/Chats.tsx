import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Notices } from './Notices';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BroadcastLists } from './Broadcast';
import { LockGate, LockedFolder, useChatLock } from './ChatLockUi';
import { chatLock } from './chatLock';
import { api, ApiError, type Chat, mediaSource } from './api';
import { Storage } from 'expo-sqlite/kv-store';
import { toast } from './feedback';
import { callingCode, flagEmoji } from '../../core/phone.ts';
import { deviceCountry, withCountry } from './country';


/** The chat list as last seen, for a start without a connection (cleared on signing out, session.tsx). */
export const LIST_KEY = 'thekra.chats';
import { live } from './live';
import { e2eeEnabled, getE2ee, onChatChange, openDirect, useE2ee } from './e2ee';
import { useSession } from './session';
import { BrandLogo } from './BrandLogo';
import { typingLabel, useTyping } from './typing';
import { RequestsSheet } from './Requests';
import { ListsSheet, loadLists, type ChatListRow } from './Lists';
import { plainText } from '../../core/format';
import { iso, locale, ltr, t, cardWord } from './i18n';
import { DateTimeSheet } from './DatePicker';
import { openChatAt, openContacts } from './nav';
import { FORWARD, Icon, type IconName } from './icons';
import {
  Avatar, Button, Chip, Eyebrow, FadeIn, Field, HeroArt, IconButton, IconTile, ChatListSkeleton, Muted,
  Press, SectionLabel, Sheet, SheetRow, Txt,
} from './ui';
import { elevation, font, radius, space, usePalette } from './theme';

type Filter = 'all' | 'unread' | 'favourites' | 'groups' | 'archived';
type Form = null | 'menu' | 'chat' | 'group' | 'circle' | 'join';
interface Person { id: number; name: string; via: string; chatId: number | null }

const toDate = (iso: string) => new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');

/** WhatsApp-style list time (the web's listTime): time today, Yesterday, weekday this week, else the date. */
function listTime(iso: string) {
  const d = toDate(iso), now = new Date();
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  return d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

const KIND_ICON: Record<string, IconName> = { image: 'image', video: 'video', voice: 'mic', file: 'file', deleted: 'ban', encrypted: 'lock' };

/** One chat row. Memoised: the list refreshes every few seconds and unchanged rows should not redraw. */
/** An encrypted chat's last message, read on this phone (the server only knows that there is one). */
type DevicePreview = { text: string; kind: string; userId: number | null };
const kindWord = (k: string) => (k === 'deleted' ? t.deletedPreview : k === 'voice' ? t.voice : k === 'image' ? t.photo : k === 'video' ? t.attachVideo : k === 'file' ? t.attachFile : cardWord(k));

const Row = memo(function Row({ c, dp, meId, typing, onOpen, onMenu }: { c: Chat; dp?: DevicePreview; meId?: number; typing?: string; onOpen: (c: Chat) => void; onMenu: (c: Chat) => void }) {
  const p = usePalette();
  const unread = c.unread > 0 || !!c.markedUnread;
  const enc = c.lastKind === 'encrypted';
  const kind = enc ? dp?.kind ?? 'encrypted' : c.lastKind;
  const who = enc ? (dp && dp.userId === meId ? t.you : '') : c.lastFromMe ? t.you : c.lastAuthor && c.kind !== 'direct' ? c.lastAuthor : '';
  const body = enc ? (dp ? (dp.text && plainText(dp.text)) || kindWord(dp.kind) : t.encNewMessage)
    : c.lastKind === 'deleted' ? t.deletedPreview : c.lastKind === 'voice' ? t.voice : c.lastKind === 'image' ? t.photo : c.lastKind === 'video' ? t.attachVideo
    : c.lastKind === 'file' ? t.attachFile : cardWord(c.lastKind) ? (plainText(c.lastText ?? '') || cardWord(c.lastKind)) : plainText(c.lastText ?? '');
  return (
    <Pressable onPress={() => onOpen(c)} onLongPress={() => onMenu(c)} delayLongPress={320}
      accessibilityRole="button" accessibilityLabel={c.name} accessibilityHint={unread ? `${c.unread}` : undefined}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: p.greenSoft }]}>
      <Avatar name={c.name} kind={c.kind} size={50} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={s.line}>
          <Txt weight="medium" numberOfLines={1} style={{ flexShrink: 1 }}>{c.name}</Txt>
          {/* An encrypted chat says so at a glance, as on the web. */}
          {c.encrypted && <Icon name="lock" size={13} color={p.green} />}
          <View style={{ flex: 1 }} />
          <Txt size="caption" weight={unread && !c.muted ? 'heavy' : 'regular'} color={unread && !c.muted ? 'green' : 'muted'}>{listTime(c.lastAt)}</Txt>
        </View>
        <View style={s.line}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
            {typing ? (
              <Txt size="small" weight="medium" color="green" numberOfLines={1} style={{ flex: 1 }}>{typing}</Txt>
            ) : !c.lastKind ? (
              <Txt size="small" color="muted" numberOfLines={1}>{(c.members ?? 1) === 1 ? t.oneMember : `${c.members} ${t.members}`}</Txt>
            ) : (
              <>
                {!!who && <Txt size="small" color={unread ? 'ink' : 'muted'}>{who}:</Txt>}
                {kind && KIND_ICON[kind] && <Icon name={KIND_ICON[kind]} size={14} color={p.muted} />}
                <Txt size="small" color={unread ? 'ink' : 'muted'} numberOfLines={1} style={{ flex: 1 }}>{body}</Txt>
              </>
            )}
          </View>
          {c.muted && <Icon name="mute" size={15} color={p.muted} />}
          {c.pinned && <Icon name="pin" size={15} color={p.muted} />}
          {unread && (
            <View style={[s.badge, { backgroundColor: c.muted ? p.mutedFill : p.brand }]}>
              <Text style={{ color: p.onBrand, fontSize: 11, fontFamily: font.heavy }}>{c.unread > 0 ? (c.unread > 99 ? '99+' : c.unread) : ''}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
});

type Item =
  | { k: 'locked'; id: string; n: number }
  | { k: 'label'; id: string; text: string }
  | { k: 'chat'; id: string; c: Chat; i: number }
  | { k: 'person'; id: string; person: Person }
  | { k: 'facets'; id: string }
  | { k: 'hit'; id: string; m: Hit; i: number }
  | { k: 'skipped'; id: string; n: number };

// Search inside messages across chats (the web's CHAT-02): the server looks in the chats it can read and says how many it
// left out (encrypted or locked), so the screen tells the truth instead of implying there was nothing.
interface Hit { id: number; kind: 'text' | 'voice' | 'system'; body: string; transcript: string | null; createdAt: string; author: string | null; circleId: number; circleName: string; attachment: 'image' | 'video' | 'file' | null }
type Kind = '' | 'text' | 'photo' | 'video' | 'file' | 'voice' | 'link';
type Range = '' | 'today' | 'week' | 'month' | 'custom';
/** A day as the server reads it, in this person's timezone. */
const dayStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function rangeDates(r: Range): { from: string; to: string } {
  const now = new Date(), today = dayStr(now);
  if (r === 'today') return { from: today, to: today };
  if (r === 'week') { const d = new Date(now); d.setDate(d.getDate() - 6); return { from: dayStr(d), to: today }; }
  if (r === 'month') return { from: dayStr(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  return { from: '', to: '' };
}
const hitTime = (s: string) => new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

export function Chats({ onOpen, onUnread }: { onOpen: (c: Chat) => void; onUnread?: (n: number) => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [list, setList] = useState<Chat[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [failed, setFailed] = useState(false);
  const listRef = useRef(list); listRef.current = list;
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  // Where each filter chip sits in its row, to scroll a chosen one fully into view (#1).
  const chipRow = useRef<{ scrollTo: (o: { x: number; animated: boolean }) => void } | null>(null);
  const chipAt = useRef(new Map<string, { x: number; w: number }>());
  const rowW = useRef(0);
  const chipLayout = (key: string) => (e: LayoutChangeEvent) => { chipAt.current.set(key, { x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width }); };
  // Run once the row is laid out again: choosing a filter can add or remove a chip (Archived appears or goes), which
  // moves the others, and a scroll worked out from the old places missed (All stayed out of view).
  const showChip = (key: string) => {
    setTimeout(() => {
      const c = chipAt.current.get(key);
      if (c) chipRow.current?.scrollTo({ x: Math.max(0, c.x + c.w / 2 - rowW.current / 2), animated: true });
    }, 120);
  };
  const [query, setQuery] = useState('');
  // The person's own chat lists (the web's Lists): a list chip narrows "All" to the chats in it.
  const [lists, setLists] = useState<ChatListRow[]>([]);
  const [listId, setListId] = useState<number | null>(null);
  const [listsOpen, setListsOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [kind, setKind] = useState<Kind>('');
  const [range, setRange] = useState<Range>('');
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [picking, setPicking] = useState<null | 'from' | 'to'>(null);
  const { from, to } = range === 'custom' ? custom : rangeDates(range);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setHits([]); setSkipped(0); return; }
    let live = true;
    const h = setTimeout(() => {
      api<{ results: Hit[]; skipped: number }>(`/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`)
        .then(r => { if (live) { setHits(r.results); setSkipped(r.skipped); } })
        .catch(() => { if (live) { setHits([]); setSkipped(0); } });   // offline: the chats still match by name
    }, 250);   // one request per pause in the typing
    return () => { live = false; clearTimeout(h); };
  }, [query, kind, from, to]);
  const [menu, setMenu] = useState<Chat | null>(null);
  const [form, setForm] = useState<Form>(null);
  const [field, setField] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { me } = useSession();
  const { e2ee } = useE2ee();
  const typersOf = useTyping(me?.id ?? 0);
  const [devicePreview, setDevicePreview] = useState<Record<number, DevicePreview>>({});

  const load = useCallback(async () => {
    try {
      const rows = await api<Chat[]>('/circles');
      setList(rows); setFailed(false);
      Storage.setItem(LIST_KEY, JSON.stringify({ user: me?.id, rows })).catch(() => {});
      // The badge on the tab bar counts what a muted chat does not shout about.
      onUnread?.(rows.filter(c => !c.muted && !c.archived && !c.request).reduce((n, c) => n + (c.unread || 0), 0));
    } catch {
      // No connection: the list this phone saw last, so an offline start shows the person's chats (#14), never the
      // "start your family" screen as if there were none. Nothing saved: the skeleton stays, with the offline line.
      setFailed(true);
      if (!listRef.current) {
        try {
          const saved = JSON.parse((await Storage.getItem(LIST_KEY)) ?? 'null') as { user?: number; rows?: Chat[] } | null;
          if (saved?.rows && saved.user === me?.id) setList(l => l ?? saved.rows!);
        } catch { /* nothing saved */ }
      }
    }
    api<Person[]>('/people').then(setPeople).catch(() => {});
  }, [onUnread, me?.id]);
  useEffect(() => {
    load();
    // A new message, or being put into a chat (added to a group, or invited into one), refreshes the list; the poll is the safety net.
    const off = live.on(f => { if (f.t === 'open' || f.t === 'msg' || f.t === 'member_added') load(); });
    const id = setInterval(load, 15000);
    return () => { off(); clearInterval(id); };
  }, [load]);
  // Coming back to the list (from a chat that was answered, left or changed) shows it as it is now.
  useFocusEffect(useCallback(() => { void load(); loadLists().then(setLists).catch(() => { /* lists are a convenience: the chat list works without them */ }); }, [load]));

  // An encrypted chat's last message is read here, on the phone. Nothing read yet, or the list knows of a newer one:
  // read the newest few so the line under the name is the real last message (the web's rule).
  const encKey = (list ?? []).filter(c => c.encrypted).map(c => `${c.id}:${c.lastAt}`).join();
  useEffect(() => {
    if (!e2ee || !list) return;
    let on = true;
    const refresh = async () => {
      const out: Record<number, DevicePreview> = {};
      for (const c of list.filter(x => x.encrypted).slice(0, 30)) {
        let pv = await e2ee.preview(c.id).catch(() => null);
        const stale = !!pv?.at && !!c.lastAt && toDate(c.lastAt).getTime() > toDate(pv.at).getTime() + 1000;
        if ((!pv && c.lastKind) || stale) { await e2ee.history(c.id, `after=0&limit=${stale ? 10 : 30}`).catch(() => []); pv = await e2ee.preview(c.id).catch(() => null); }
        if (pv) out[c.id] = { text: pv.text, kind: pv.kind, userId: pv.userId };
      }
      if (on) setDevicePreview(out);
    };
    void refresh();
    const off = onChatChange(() => { void refresh(); });
    return () => { on = false; off(); };
  }, [e2ee, encKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Message requests wait in their own place, out of the list, until answered (the web's rule).
  // A locked chat is not in the list, the filters or the search: it lives only under "Locked chats" (the web's rule).
  const lockedChats = (list ?? []).filter(c => c.locked);
  const requests = (list ?? []).filter(c => c.request && !c.locked);
  const [asking, setAsking] = useState(false);
  const all = (list ?? []).filter(c => !c.request && !c.locked);
  const visible = all.filter(c => !c.archived);
  const counts = {
    unread: visible.filter(c => c.unread > 0 || c.markedUnread).length,
    favourites: visible.filter(c => c.favourite).length,
    groups: visible.filter(c => c.kind !== 'direct').length,
    archived: all.filter(c => c.archived).length,
  };

  const items: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inList = listId !== null ? lists.find(l => l.id === listId)?.circleIds ?? [] : null;
    const plain = filter === 'all' && !q && !inList;   // sections and the locked folder only on the plain "All"
    const rows = all.filter(c => {
      if (filter === 'archived' ? !c.archived : c.archived) return false;
      if (inList && !inList.includes(c.id)) return false;
      if (filter === 'unread' && !(c.unread > 0 || c.markedUnread)) return false;
      if (filter === 'favourites' && !c.favourite) return false;
      if (filter === 'groups' && c.kind === 'direct') return false;
      return !q || c.name.toLowerCase().includes(q) || (c.lastText ?? '').toLowerCase().includes(q);
    });
    const out: Item[] = [];
    if (plain && lockedChats.length) out.push({ k: 'locked', id: 'locked', n: lockedChats.length });
    const push = (cs: Chat[]) => cs.forEach((c, i) => out.push({ k: 'chat', id: `c${c.id}`, c, i }));
    if (plain) {
      // Family circles stay on top (the web's rule); everything else keeps the server's order by time.
      const fam = rows.filter(c => c.kind === 'circle'), rest = rows.filter(c => c.kind !== 'circle');
      if (fam.length) { out.push({ k: 'label', id: 'lf', text: t.sectionFamily }); push(fam); }
      if (rest.length) { out.push({ k: 'label', id: 'lc', text: t.sectionChats }); push(rest); }
    } else push(rows);
    if (q.length >= 2) {
      out.push({ k: 'facets', id: 'facets' });
      if (hits.length || skipped) {
        out.push({ k: 'label', id: 'lm', text: t.searchMessages });
        hits.forEach((m, i) => out.push({ k: 'hit', id: `h${m.id}`, m, i }));
        if (skipped) out.push({ k: 'skipped', id: 'sk', n: skipped });
      }
    }
    if (filter === 'all' && !inList) {
      const ppl = people.filter(x => !x.chatId && (!q || x.name.toLowerCase().includes(q)));
      if (ppl.length) { out.push({ k: 'label', id: 'lp', text: t.sectionPeople }); ppl.forEach(x => out.push({ k: 'person', id: `p${x.id}`, person: x })); }
    }
    return out;
  }, [all, people, filter, query, lockedChats.length, lists, listId, hits, skipped]);

  const openSheet = (f: Form) => { setForm(f); setField(''); setError(''); };
  // Chat lock: the gate (Face ID / PIN) before the folder opens or before a chat is locked; the folder of locked chats.
  const { unlocked } = useChatLock();
  const [gate, setGate] = useState<null | 'folder' | Chat>(null);
  const [folder, setFolder] = useState(false);
  const pendingLock = useRef<Chat | null>(null);
  const openLocked = () => { if (chatLock.isUnlocked()) setFolder(true); else setGate('folder'); };
  // Locking asks for the key first (so it exists before anything hides); removing a lock needs it open too.
  const lockToggle = (c: Chat) => { pendingLock.current = c; setMenu(null); };
  const afterMenu = () => {
    const c = pendingLock.current; pendingLock.current = null;
    if (!c) return;
    if (c.locked) { void pref(c, { locked: false }); return; }
    if (chatLock.isUnlocked()) void pref(c, { locked: true }); else setGate(c);
  };
  // Broadcast lists open once the new-chat sheet has gone (iOS shows one sheet at a time).
  const [broadcast, setBroadcast] = useState(false);
  const wantBroadcast = useRef(false);
  const openById = async (id: number) => {
    const rows = await api<Chat[]>('/circles').catch(() => all);
    setList(rows);
    const c = rows.find(x => x.id === id);
    if (c) onOpen(c);
  };
  async function submit() {
    if (!field.trim() || busy) return;
    setBusy(true); setError('');
    try {
      let r: { id: number };
      // As on the web: with encryption on, a one-to-one chat and a group are encrypted; a family circle stays readable by
      // the server (the memory features need it). Chosen here, once, never changed.
      // A number typed without "+" or "00" is read in this phone's country, as at sign-in (#19): "050 123 4567" in the
      // Emirates is +971 50 123 4567. With "+" it is used as typed.
      if (form === 'chat') r = await openDirect({ phone: withCountry(field.trim()) });
      else if (form === 'join') r = await api('/circles/join', { body: { code: field.trim() } });
      else {
        const enc = e2eeEnabled() && form === 'group';
        r = await api('/circles', { body: { name: field.trim(), kind: form === 'group' ? 'group' : 'circle', ...(enc ? { encrypted: true } : {}) } });
        if (enc) getE2ee()?.startChat(r.id).catch(() => undefined);
      }
      setForm(null);
      await openById(r.id);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setError(code === 'user_not_found' ? `${t.errUserNotFound}. ${t.notRegisteredHint}` : code === 'invalid_invite' ? t.errInvalidInvite : code === 'offline' ? t.offline : t.failed);
    } finally { setBusy(false); }
  }
  async function openPerson(x: Person) {
    try { const r = await openDirect({ userId: x.id }); await openById(r.id); } catch { /* the row stays */ }
  }
  async function pref(c: Chat, body: object) {
    setMenu(null);
    setList(l => l?.map(x => (x.id === c.id ? { ...x, ...body } : x)) ?? l);   // answer the tap at once; the reload is the truth
    try { await api(`/circles/${c.id}/prefs`, { method: 'PATCH', body }); } catch { /* reload below restores */ }
    load();
  }
  const goInvite = () => {
    const fam = all.find(c => c.kind === 'circle');
    if (fam) onOpen({ ...fam, openInvite: true } as Chat); else openSheet('circle');
  };

  const header = (
    <View style={{ paddingHorizontal: space.lg, gap: space.lg, paddingBottom: space.sm }}>
      {/* One header row, the way a phone heads its main screen: the app icon, the page title
          with its eyebrow, and the one primary action. (The separate "Tamtim" wordmark row and a
          Memory shortcut used to sit above this; the icon already carries the brand, and Memory
          is a tab right below.) */}
      {/* The Tamtim logo (Arabic or English by the app's language) and the one primary action. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52 }}>
        <BrandLogo height={44} />
        <IconButton name="plus-circle" tone="brand" size={48} label={t.newChatTitle} onPress={() => openSheet('menu')} style={{ borderRadius: 16 }} />
      </View>
      <Notices />
      <Field icon="search" clearable value={query} onChange={setQuery} placeholder={t.searchChats} returnKeyType="search" autoCorrect={false} />
      {all.length > 0 && (
        // The row is wider than the screen (more so with larger text): the end gets room so the last chip is never cut
        // at the edge, and a chip that is chosen is scrolled fully into view (#1).
        <ScrollView ref={chipRow as never} onLayout={e => { rowW.current = e.nativeEvent.layout.width; }} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingEnd: space.lg }} style={{ marginHorizontal: -4 }}>
          <Chip label={t.filterAll} onLayout={chipLayout('all')} on={filter === 'all' && listId === null} onPress={() => { setFilter('all'); setListId(null); showChip('all'); }} />
          <Chip label={t.filterUnread} onLayout={chipLayout('unread')} on={filter === 'unread'} count={counts.unread} onPress={() => { setFilter('unread'); setListId(null); showChip('unread'); }} />
          <Chip label={t.filterFavourites} onLayout={chipLayout('favourites')} on={filter === 'favourites'} count={counts.favourites} onPress={() => { setFilter('favourites'); setListId(null); showChip('favourites'); }} />
          <Chip label={t.filterGroups} onLayout={chipLayout('groups')} on={filter === 'groups'} count={counts.groups} onPress={() => { setFilter('groups'); setListId(null); showChip('groups'); }} />
          {(counts.archived > 0 || filter === 'archived') && <Chip label={t.archivedChats} onLayout={chipLayout('archived')} on={filter === 'archived'} count={counts.archived} onPress={() => { setFilter('archived'); setListId(null); showChip('archived'); }} />}
          {lists.map(l => <Chip key={l.id} label={l.name} on={listId === l.id} count={l.circleIds.length} onPress={() => { setFilter('all'); setListId(listId === l.id ? null : l.id); }} />)}
          <Pressable onPress={() => setListsOpen(true)} accessibilityRole="button" accessibilityLabel={t.lists.manage} hitSlop={4}
            style={{ height: 36, minWidth: 40, paddingHorizontal: 10, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Icon name={lists.length ? 'pen' : 'plus'} size={16} color={p.muted} />
            {!lists.length && <Txt size="small" weight="medium" color="muted">{t.lists.title}</Txt>}
          </Pressable>
        </ScrollView>
      )}
      {requests.length > 0 && (
        <Press onPress={() => setAsking(true)} label={t.req.title}
          style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }, elevation(p, 1)]}>
          <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: `${p.gold}26`, alignItems: 'center', justifyContent: 'center' }}><Icon name="envelope" size={22} color={p.goldDark} /></View>
          <View style={{ flex: 1 }}>
            <Txt weight="medium">{t.req.title}</Txt>
            <Muted>{t.req.count.replace('{n}', String(requests.length))}</Muted>
          </View>
          <Icon name="chevron" size={18} color={p.muted} rotate={FORWARD} />
        </Press>
      )}
      {failed && <Txt size="small" color="danger" accessibilityRole="alert">{t.offline}</Txt>}
    </View>
  );

  // At the end of the list, scrolling with it (#4, #34): pinned above the tab bar it covered search results and, with
  // larger text, most of the chats. Not while searching.
  const footer = list && all.length > 0 && !query.trim() ? (
    <FadeIn delay={120} style={{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm }}>
      <Press onPress={goInvite} label={t.closerTitle}
        style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md + 2, borderRadius: radius.lg + 2,
          backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }, elevation(p, 1)]}>
        <IconTile name="group" size={44} />
        <View style={{ flex: 1 }}>
          <Txt weight="medium">{t.closerTitle}</Txt>
          <Muted>{people.length === 0 && all.some(c => c.kind === 'circle') ? t.lonelyAction : t.closerBody}</Muted>
        </View>
        <Icon name="arrow-out" size={20} color={p.muted} />
      </Press>
    </FadeIn>
  ) : undefined;

  const empty = list === null ? <ChatListSkeleton /> : all.length === 0 ? (
    <Onboarding onCreate={() => openSheet('circle')} onJoin={() => openSheet('join')} />
  ) : (
    <FilterEmpty filter={query.trim() ? 'search' : filter} query={query.trim()}
      onAll={() => { setQuery(''); setFilter('all'); setListId(null); showChip('all'); }} onGroup={() => openSheet('group')} />
  );

  const sheetTitle = { menu: t.newChatTitle, chat: t.newChat, group: t.newGroup, circle: t.newFamilyCircle, join: t.joinWithInvite }[form ?? 'menu'];

  return (
    <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top + space.sm }}>
      <FlatList
        data={items} keyExtractor={x => x.id}
        ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={items.length ? footer : undefined}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: space.md }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} colors={[p.brand]}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        renderItem={({ item }) => item.k === 'locked' ? (
          <Pressable onPress={openLocked} accessibilityRole="button" accessibilityLabel={t.priv.lockedChats}
            style={({ pressed }) => [s.row, pressed && { backgroundColor: p.greenSoft }]}>
            <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={22} color="#fff" /></View>
            <View style={{ flex: 1 }}><Txt weight="medium">{t.priv.lockedChats}</Txt><Muted>{t.priv.lockedCount.replace('{n}', String(item.n))}</Muted></View>
            <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />
          </Pressable>
        ) : item.k === 'facets' ? (
          <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, gap: space.xs }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, alignItems: 'center' }}>
              {([['', t.filterAll], ['text', t.facet.text], ['photo', t.photo], ['video', t.attachVideo], ['voice', t.voice], ['file', t.attachFile], ['link', t.facet.link]] as const).map(([k, label]) => (
                <Chip key={k || 'any'} label={label} on={kind === k} onPress={() => setKind(k)} />
              ))}
              <View style={{ width: StyleSheet.hairlineWidth, height: 20, backgroundColor: p.line, marginHorizontal: 4 }} />
              {([['today', t.facet.today], ['week', t.facet.week], ['month', t.facet.month], ['custom', t.facet.custom]] as const).map(([k, label]) => (
                <Chip key={k} label={label} on={range === k} onPress={() => setRange(range === k ? '' : k)} />
              ))}
            </ScrollView>
            {range === 'custom' && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                {(['from', 'to'] as const).map(w => (
                  <Pressable key={w} onPress={() => setPicking(w)} accessibilityRole="button"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
                    <Muted style={{ fontSize: 12 }}>{t.facet[w]}</Muted>
                    <Txt size="small" weight="medium">{custom[w] ? ltr(custom[w]) : '—'}</Txt>
                  </Pressable>
                ))}
                {!!(custom.from || custom.to) && <Pressable onPress={() => setCustom({ from: '', to: '' })} accessibilityRole="button" hitSlop={6}><Muted style={{ textDecorationLine: 'underline' }}>{t.facet.clear}</Muted></Pressable>}
              </View>
            )}
          </View>
        ) : item.k === 'hit' ? (
          <FadeIn delay={Math.min(item.i, 8) * 35}>
            <Pressable onPress={() => openChatAt((list ?? []).find(c => c.id === item.m.circleId) ?? null, item.m.circleId, item.m.id)} accessibilityRole="button"
              style={({ pressed }) => [{ paddingHorizontal: space.lg + 4, paddingVertical: 10, gap: 2 }, pressed && { backgroundColor: p.greenSoft }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{item.m.circleName}</Txt>
                <Muted style={{ fontSize: 12 }}>{hitTime(item.m.createdAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</Muted>
              </View>
              <Muted numberOfLines={1}>
                {item.m.author ? <Text style={{ color: p.ink }}>{iso(item.m.author)}: </Text> : null}
                {item.m.kind === 'voice' ? (item.m.transcript || t.voice) : item.m.body ? plainText(item.m.body) : item.m.attachment === 'image' ? t.photo : item.m.attachment === 'video' ? t.attachVideo : t.attachFile}
              </Muted>
            </Pressable>
          </FadeIn>
        ) : item.k === 'skipped' ? (
          <Muted style={{ paddingHorizontal: space.lg + 4, paddingVertical: space.sm, fontSize: 12.5 }}>{t.searchSkipped.replace('{n}', String(item.n))}</Muted>
        ) : item.k === 'label' ? (
          <SectionLabel style={{ paddingHorizontal: space.lg + 4, marginTop: space.md }}>{item.text}</SectionLabel>
        ) : item.k === 'chat' ? (
          <FadeIn delay={Math.min(item.i, 8) * 35}><Row c={item.c} dp={devicePreview[item.c.id]} meId={me?.id} typing={typingLabel(typersOf(item.c.id), t, item.c.kind !== 'direct')} onOpen={onOpen} onMenu={setMenu} /></FadeIn>
        ) : (
          <Pressable onPress={() => openPerson(item.person)} accessibilityRole="button"
            style={({ pressed }) => [s.row, pressed && { backgroundColor: p.greenSoft }]}>
            <Avatar name={item.person.name} size={50} />
            <View style={{ flex: 1 }}><Txt weight="medium" numberOfLines={1}>{item.person.name}</Txt><Muted numberOfLines={1}>{item.person.via}</Muted></View>
            <Icon name="chats" size={20} color={p.muted} />
          </Pressable>
        )}
      />

      {/* Long press on a chat. */}
      <Sheet open={!!menu} onClose={() => setMenu(null)} onClosed={afterMenu}>
        {menu && (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingBottom: space.md, paddingHorizontal: space.xs }}>
              <Avatar name={menu.name} kind={menu.kind} size={44} photo={menu.photo ? mediaSource(`/api/media/${menu.photo}`) : undefined} />
              <Txt size="title" weight="medium" numberOfLines={1} style={{ flex: 1 }}>{menu.name}</Txt>
            </View>
            <SheetRow icon="pin" label={menu.pinned ? t.unpin : t.pin} onPress={() => pref(menu, { pinned: !menu.pinned })} />
            {menu.muted
              ? <SheetRow icon="bell" label={t.unmute} onPress={() => pref(menu, { muted: false })} />
              : <>
                  <SheetRow icon="mute" label={t.mute8h} onPress={() => pref(menu, { muted: true, muteHours: 8 })} />
                  <SheetRow icon="mute" label={t.mute1w} onPress={() => pref(menu, { muted: true, muteHours: 168 })} />
                  <SheetRow icon="mute" label={t.muteAlways} onPress={() => pref(menu, { muted: true })} />
                </>}
            <SheetRow icon={menu.favourite ? 'star-fill' : 'star'} label={menu.favourite ? t.removeFavourite : t.addFavourite} onPress={() => pref(menu, { favourite: !menu.favourite })} />
            <SheetRow icon="archive" label={menu.archived ? t.unarchiveChat : t.archiveChat} onPress={() => { const was = menu.archived; void pref(menu, { archived: !was }); toast(was ? t.chatUnarchived : t.chatArchived); }} />
            {menu.unread === 0 && !menu.markedUnread && <SheetRow icon="chats" label={t.markUnread} onPress={() => pref(menu, { markedUnread: true })} />}
            <SheetRow icon="lock" label={menu.locked ? t.priv.unlockChat : t.priv.lockChat} onPress={() => lockToggle(menu)} />
          </>
        )}
      </Sheet>

      <BroadcastLists open={broadcast} onClose={() => setBroadcast(false)} />
      <LockGate open={gate !== null} otherDevice={lockedChats.length > 0} onClose={() => setGate(null)}
        onDone={() => { const g = gate; setGate(null); if (g === 'folder') setTimeout(() => setFolder(true), 450); else if (g) void pref(g, { locked: true }); }} />
      <LockedFolder open={folder && unlocked} chats={lockedChats} onClose={() => setFolder(false)} onOpen={c => { setFolder(false); onOpen(c); }} />
      {/* New chat: the four ways in, then one field for whichever was chosen. */}
      <Sheet open={!!form} onClose={() => setForm(null)} title={sheetTitle} onClosed={() => { if (wantBroadcast.current) { wantBroadcast.current = false; setBroadcast(true); } }}>
        {form === 'menu' ? (
          <View style={{ paddingBottom: space.sm }}>
            <SheetRow icon="group" label={t.contacts.fromContacts} chevron onPress={() => { setForm(null); openContacts(); }} />
            <SheetRow icon="chats" label={t.newChat} chevron onPress={() => openSheet('chat')} />
            <SheetRow icon="group" label={t.newGroup} chevron onPress={() => openSheet('group')} />
            <SheetRow icon="heart" label={t.newFamilyCircle} chevron onPress={() => openSheet('circle')} />
            <SheetRow icon="link" label={t.joinWithInvite} chevron onPress={() => openSheet('join')} />
            <SheetRow icon="megaphone" label={t.priv.broadcast} chevron onPress={() => { wantBroadcast.current = true; setForm(null); }} />
          </View>
        ) : (
          <View style={{ gap: space.md, paddingBottom: space.sm }}>
            <Field
              value={field} onChange={setField} autoFocus invalid={!!error}
              placeholder={form === 'chat' ? `${flagEmoji(deviceCountry())} +${callingCode(deviceCountry())} …` : form === 'join' ? t.inviteCode : form === 'group' ? t.groupNameHint : t.circleName}
              keyboardType={form === 'chat' ? 'phone-pad' : 'default'} autoCapitalize={form === 'join' ? 'none' : 'sentences'}
              maxLength={60} returnKeyType="done" onSubmitEditing={submit}
            />
            {form === 'circle' && <Muted>{t.kindCircle}</Muted>}
            {form === 'chat' && <Muted>{t.phoneCountryHint.replace('{code}', `+${callingCode(deviceCountry())}`)}</Muted>}
            {!!error && <Txt size="small" color="danger" accessibilityRole="alert">{error}</Txt>}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label={t.back} kind="ghost" onPress={() => openSheet('menu')} style={{ flex: 1 }} />
              <Button label={form === 'chat' ? t.startChat : form === 'join' ? t.join : t.create} onPress={submit} busy={busy} disabled={!field.trim()} style={{ flex: 1 }} />
            </View>
          </View>
        )}
      </Sheet>
      <DateTimeSheet open={picking !== null} title={picking ? t.facet[picking] : ''} min={new Date(2015, 0, 1)}
        value={picking && custom[picking] ? new Date(`${custom[picking]}T12:00`) : new Date()} onClose={() => setPicking(null)}
        onPick={d => { if (picking) setCustom(c => ({ ...c, [picking]: dayStr(d) })); setPicking(null); }} />
      <ListsSheet open={listsOpen} lists={lists} chats={all} onClose={() => setListsOpen(false)}
        onChange={next => { setLists(next); if (listId !== null && !next.some(l => l.id === listId)) setListId(null); }} />
      <RequestsSheet open={asking} onClose={() => setAsking(false)} requests={requests} onOpen={onOpen} />
    </View>
  );
}

/** First run: no chats at all. A composed welcome, not an empty list. */
/**
 * A filter or search with nothing in it. Each says what the view is for and offers the next
 * step, inside a card the size of a few chat rows, so the page keeps its shape and the invite
 * card below stays where it always is.
 */
function FilterEmpty({ filter, query, onAll, onGroup }: { filter: Filter | 'search'; query: string; onAll: () => void; onGroup: () => void }) {
  const p = usePalette();
  const c = {
    search: { icon: 'search' as const, title: t.emptySearchTitle.replace('{q}', query), body: t.emptySearchBody, cta: t.emptyClear, go: onAll },
    unread: { icon: 'check' as const, title: t.emptyUnreadTitle, body: t.emptyUnreadBody, cta: t.emptySeeAll, go: onAll },
    favourites: { icon: 'star' as const, title: t.emptyFavTitle, body: t.emptyFavBody, cta: t.emptySeeAll, go: onAll },
    groups: { icon: 'group' as const, title: t.emptyGroupsTitle, body: t.emptyGroupsBody, cta: t.newGroup, go: onGroup },
    archived: { icon: 'archive' as const, title: t.emptyArchivedTitle, body: t.emptyArchivedBody, cta: t.emptySeeAll, go: onAll },
    all: { icon: 'search' as const, title: t.chatNoMatch, body: '', cta: t.emptySeeAll, go: onAll },
  }[filter];
  return (
    <FadeIn style={{ flex: 1, marginHorizontal: space.lg, marginTop: space.md }}>
      <View style={{ flex: 1, minHeight: 300, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl, borderRadius: radius.lg + 4,
        borderWidth: 1, borderStyle: 'dashed', borderColor: p.line, backgroundColor: p.card }}>
        <HeroArt icon={c.icon} size={0.8} />
        <View style={{ alignItems: 'center', gap: 6 }}>
          <Txt size="title" weight="medium" style={{ textAlign: 'center' }}>{c.title}</Txt>
          {!!c.body && <Muted style={{ textAlign: 'center', lineHeight: 21, maxWidth: 280 }}>{c.body}</Muted>}
        </View>
        <Press onPress={c.go} label={c.cta}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: space.lg, borderRadius: 20, backgroundColor: p.greenSoft }}>
          <Txt size="small" weight="medium" color="green">{c.cta}</Txt>
        </Press>
      </View>
    </FadeIn>
  );
}

function Onboarding({ onCreate, onJoin }: { onCreate: () => void; onJoin: () => void }) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.lg }}>
      <HeroArt />
      <FadeIn delay={60} style={{ alignItems: 'center', gap: space.sm }}>
        <Eyebrow color="green">{t.hubWelcomeEyebrow}</Eyebrow>
        <Txt size="title" weight="medium" style={{ fontSize: 24, textAlign: 'center' }}>{t.onbTitle}</Txt>
        <Txt color="muted" size="small" style={{ textAlign: 'center', lineHeight: 21, maxWidth: 340 }}>{t.onbText}</Txt>
      </FadeIn>
      <FadeIn delay={120} style={{ alignSelf: 'stretch', gap: space.sm }}>
        <Button label={t.newFamilyCircle} icon="plus" onPress={onCreate} />
        <Button label={t.joinWithInvite} icon="link" kind="ghost" onPress={onJoin} />
      </FadeIn>
      <FeatureList />
    </View>
  );
}

/** What Tamtim is for, in three lines (the web's FeatureList). */
export function FeatureList() {
  const p = usePalette();
  const items: Array<[IconName, string, string]> = [
    ['heart', t.featCircleTitle, t.featCircleBody], ['memory', t.featMemoryTitle, t.featMemoryBody], ['envelope', t.featSealedTitle, t.featSealedBody],
  ];
  return (
    <View style={{ alignSelf: 'stretch', gap: space.sm }}>
      {items.map(([ic, title, body], i) => (
        <FadeIn key={ic} delay={180 + i * 70}
          style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md + 2, borderRadius: radius.lg + 2,
            backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }, elevation(p, 1)]}>
          <IconTile name={ic} />
          <View style={{ flex: 1 }}><Txt size="small" weight="medium">{title}</Txt><Muted>{body}</Muted></View>
        </FadeIn>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.sm, paddingHorizontal: space.md, paddingVertical: space.md, borderRadius: radius.lg + 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
});

