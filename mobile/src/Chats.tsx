import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { BackHandler, FlatList, Keyboard, LayoutAnimation, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Reanimated, { FadeIn as FadeInAnim, FadeOut as FadeOutAnim } from 'react-native-reanimated';
import { Text, TextInput } from './Text';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

// One swiped-open row at a time, as in WhatsApp (QA #24): opening another closes it, and a tap anywhere in the list
// while one is open only closes it (QA #31). Opening a chat closes it too, so it is not still open on the way back.
let openRow: { ref: object; close: () => void } | null = null;
/** Closes the swiped-open row, if any. True when there was one. */
export function closeOpenRow(): boolean { const o = openRow; openRow = null; o?.close(); return !!o; }
import { Notices } from './Notices';
import { FindContacts } from './FindContacts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LockGate, LockedFolder, useChatLock, useLockFlow } from './ChatLockUi';
import { chatLock } from './chatLock';
import { api, avatarSource, type Chat, mediaSource } from './api';
import { Storage } from 'expo-sqlite/kv-store';
import { askConfirm, toast } from './feedback';


/** The chat list as last seen, for a start without a connection (cleared on signing out, session.tsx). */
export const LIST_KEY = 'thekra.chats';
import { live } from './live';
import { keptReader, onChatChange, openDirect, useE2ee } from './e2ee';
import { useSession } from './session';
import { typingLabel, useTyping } from './typing';
import { RequestsSheet } from './Requests';
import { ListsSheet, loadLists, type ChatListRow } from './Lists';
import { plainText } from '../../core/format';
import { isRtl, iso, locale, ltr, t, cardWord, systemText, num, countText } from './i18n';
import { fmtDate } from './fmt';
import { DateTimeSheet } from './DatePicker';
import { openChatAt, openChatWith, openNewChat, openSettings } from './nav';
import { hasCamera, usePick, type Picked } from './Attach';
import { StatusFromCamera } from './Status';
import { refreshBook } from './contactNames';
import { prefetchChat } from './ChatScreen';
import { rememberChat, savedChats } from './chatCache';
import { TAB_SPACE } from './Tabs';
import { usePending, type Pending } from './pendingPreview';
import { textScale, usePrefs } from './prefs';
import { Icon, type IconName } from './icons';
import {
  Avatar, Button, Chip, FadeIn, HeroArt, Muted,
  MenuGroup, MenuItem, SectionLabel, Sheet, SheetRow, Txt, DropMenu,
} from './ui';
import { elevation, font, radius, space, usePalette } from './theme';
import { openReminders, useReminderCounts } from './RemindersPage';
import { useCallIn } from './calls';

type Filter = 'all' | 'unread' | 'favourites' | 'groups' | 'family' | 'archived';
interface Person { id: number; name: string; via: string; chatId: number | null }

const toDate = (iso: string) => new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');

/** WhatsApp-style list time (the web's listTime): time today, Yesterday, weekday this week, else the date. */
function listTime(iso: string) {
  const d = toDate(iso), now = new Date();
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 0) return fmtDate(d, { hour: '2-digit', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return fmtDate(d, { weekday: 'long' });
  return fmtDate(d, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

const ios = Platform.OS !== 'android';   // WhatsApp lays the list out differently on each phone
const KIND_ICON: Record<string, IconName> = { image: 'image-fill', video: 'video-fill', voice: 'mic-fill', file: 'file-fill', sticker: 'sticker', location: 'location', contact: 'you', poll: 'chart', deleted: 'ban', encrypted: 'lock' };

/** One chat row. Memoised: the list refreshes every few seconds and unchanged rows should not redraw. */
/** An encrypted chat's last message, read on this phone (the server only knows that there is one). */
type DevicePreview = { text: string; kind: string; userId: number | null };
let memPreviews: { user?: number; rows: Record<number, DevicePreview>; read: boolean } = { rows: {}, read: false };
const kindWord = (k: string) => (k === 'deleted' ? t.deletedPreview : k === 'voice' ? t.voice : k === 'image' ? t.photo : k === 'video' ? t.attachVideo : k === 'file' ? t.attachFile : cardWord(k));

const Row = memo(function Row({ c, dp, reading, meId, typing, onOpen: openChat, onMenu, onPref, selected, pending, checkable }: { /** iPhone, "Select chats": a round check before the picture. */ checkable?: boolean; c: Chat; dp?: DevicePreview; /** The newest message of this chat still waiting to go: shown with its clock (QA #12). */ pending?: Pending; /** This phone has not read its encrypted chats' last lines yet. */ reading?: boolean; meId?: number; typing?: string; onOpen: (c: Chat) => void; onMenu: (c: Chat) => void; /** Android: picked by a long press, with the top bar's actions on it. */ selected?: boolean; /** Given in the list itself, where a row can be swiped. */ onPref?: (c: Chat, body: object) => void }) {
  const p = usePalette();
  // The chosen text size reaches the list too: names, last lines and times (QA #39), not only the bubbles.
  const k = textScale(usePrefs().textSize);
  const swipe = useRef<SwipeableMethods>(null);
  const pressFrom = useRef<{ x: number; y: number } | null>(null);
  // A row that leaves the list while swiped open (archived from its own swipe, the list reloaded) is no longer the open one,
  // or the next tap would only "close" it and not open the chat.
  useEffect(() => () => { if (openRow?.ref === swipe) openRow = null; }, []);
  const onOpen = (x: Chat) => { if (!closeOpenRow()) openChat(x); };
  const unread = c.unread > 0 || !!c.markedUnread;
  const callLine = useCallIn(c.id);
  // lastEncrypted (encryption switched off since): this phone's own copy of the newest message when it has one, else the server's newest readable one.
  const enc = c.lastKind === 'encrypted' || (!!c.lastEncrypted && !!dp);
  const kind = enc ? dp?.kind ?? 'encrypted' : c.lastKind;
  const who = enc ? (dp && dp.userId === meId ? t.you : '') : c.lastFromMe ? t.you : c.lastAuthor && c.kind !== 'direct' ? c.lastAuthor : '';
  const body = enc ? (dp ? (dp.text && plainText(dp.text)) || kindWord(dp.kind) : t.encNewMessage)
    : c.lastKind === 'deleted' ? t.deletedPreview : c.lastKind === 'voice' ? t.voice
    // A photo or video with a caption reads as its caption beside the icon (WhatsApp: "📷 At the beach"), else "Photo" / "Video".
    : c.lastKind === 'image' ? plainText(c.lastText ?? '') || t.photo : c.lastKind === 'video' ? plainText(c.lastText ?? '') || t.attachVideo
    : c.lastKind === 'file' ? t.attachFile : cardWord(c.lastKind) ? (plainText(c.lastText ?? '') || cardWord(c.lastKind))
    : (c.lastText ?? '').startsWith('sys:') ? systemText(c.lastText, meId) : plainText(c.lastText ?? '');   // a notice in words, as the web shows it
  const strong = unread && !c.muted;
  // My own last message says how far it got instead of saying "You:"; in a group, someone else's says whose it is.
  const mineLast = (c.lastKind || (enc && dp)) && (enc ? !!dp && dp.userId === meId : c.lastFromMe) && kind !== 'deleted';
  const iconKind = !!kind && !!KIND_ICON[kind];
  // A call as the last line (WhatsApp): the phone icon by direction, red for a call this member missed; no ticks and no "You:".
  const callIcon: IconName | undefined = kind !== 'call' ? undefined : c.lastCallMissed ? 'call-missed'
    : (() => { try { return JSON.parse((c.lastText ?? '').slice(4))?.a?.caller === meId ? 'call-out' : 'call-in'; } catch { return 'call-in'; } })();
  const row = (
    // A finger dragged sideways across the row is not a tap: without this, a swipe on Android (where rows have no swipe
    // actions) still opened the chat when let go, which WhatsApp never does.
    <Pressable onPressIn={e => { pressFrom.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }; }}
      onPress={e => { const f = pressFrom.current; if (f && Math.hypot(e.nativeEvent.pageX - f.x, e.nativeEvent.pageY - f.y) > 12) return; onOpen(c); }}
      onLongPress={() => onMenu(c)} delayLongPress={320}
      accessibilityRole="button" accessibilityLabel={c.name} accessibilityHint={unread ? `${c.unread}` : undefined}
      accessibilityActions={[{ name: 'longpress', label: t.moreActions }]} onAccessibilityAction={() => onMenu(c)}
      accessibilityState={selected ? { selected: true } : undefined}
      style={({ pressed }) => [s.row, { backgroundColor: (selected && !checkable) || pressed ? p.pressed : p.paper }]}>
      {checkable && (
        <View style={{ width: 24, height: 24, borderRadius: 12, alignSelf: 'center', marginEnd: -2, alignItems: 'center', justifyContent: 'center',
          backgroundColor: selected ? p.green : 'transparent', borderWidth: selected ? 0 : 1.5, borderColor: p.muted }}>
          {selected && <Icon name="check" size={14} color="#fff" strokeWidth={3} />}
        </View>
      )}
      <View>
        <ChatFace c={c} size={ios ? 58 : 52} />
        {selected && !checkable && (
          <View style={{ position: 'absolute', bottom: -2, end: -2, width: 22, height: 22, borderRadius: 11, backgroundColor: p.brand, borderWidth: 2, borderColor: p.pressed, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={13} color={p.onBrand} strokeWidth={3} />
          </View>
        )}
      </View>
      <View style={[s.rowBody, ios && { borderBottomColor: p.line, borderBottomWidth: StyleSheet.hairlineWidth }]}>
        <View style={s.line}>
          <Txt numberOfLines={1} style={{ flex: 1, fontSize: Math.round(17 * k), lineHeight: Math.round(22 * k), ...(ios ? font.bold : font.medium) }}>{c.name}</Txt>
          <Txt style={{ fontSize: Math.round((ios ? 15 : 12.5) * k), ...font.regular, color: strong ? p.green : p.muted }}>{listTime(pending ? new Date(pending.at).toISOString() : c.lastAt)}</Txt>
        </View>
        <View style={[s.line, { alignItems: 'flex-start' }]}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 4, minWidth: 0 }}>
            {typing ? (
              <Txt color="green" numberOfLines={1} style={{ flex: 1, fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k) }}>{typing}</Txt>
            ) : callLine ? (
              // A call ringing or going on in this chat: WhatsApp's green "Voice call · Ringing".
              <>
                <View style={{ paddingTop: 2 }}><Icon name="call-out" size={16} color={p.green} /></View>
                <Txt numberOfLines={1} style={{ flex: 1, fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k), color: p.muted }}>
                  <Txt style={{ fontSize: Math.round(15 * k), color: p.green, ...font.medium }}>{t.clNoteTitle}</Txt>{` · ${callLine}`}
                </Txt>
              </>
            ) : pending ? (
              <>
                <View style={{ paddingTop: 2 }}><Icon name={pending.failed ? 'alert' : 'clock'} size={16} color={pending.failed ? p.danger : p.muted} label={pending.failed ? t.upl.failed : t.tick.sending} /></View>
                {pending.kind !== 'text' && <View style={{ paddingTop: 2 }}><Icon name={KIND_ICON[pending.kind]} size={16} color={p.muted} /></View>}
                <Txt numberOfLines={ios ? 2 : 1} style={{ flex: 1, fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k), color: p.muted }}>{plainText(pending.text) || kindWord(pending.kind)}</Txt>
              </>
            ) : enc && !dp && reading ? (
              // Being read on this phone: a soft line where the words will be, not a lock and "New message".
              <View style={{ marginTop: 5, height: 12, width: '58%', borderRadius: 6, backgroundColor: p.line, opacity: 0.7 }} />
            ) : c.lastEncrypted && !c.lastKind && !dp ? (
              // Only old encrypted messages, and this phone kept none of them: an empty line, never "Say hello" to a chat with a history.
              <Txt color="muted" numberOfLines={1} style={{ fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k) }}>{' '}</Txt>
            ) : !c.lastKind && !(enc && dp) ? (
              // Nothing said yet: a one-to-one chat invites the first word (its "2 members" told nobody anything); a group says who is in it.
              <Txt color="muted" numberOfLines={1} style={{ fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k) }}>{c.kind === 'direct' ? t.sayHello : (c.members ?? 1) === 1 ? t.oneMember : countText(c.members ?? 1, t.membersN)}</Txt>
            ) : (
              <>
                {mineLast ? <View style={{ paddingTop: 2 }}><Icon name={c.lastTick === 'read' || c.lastTick === 'delivered' ? 'check-double' : 'check'} size={17} color={c.lastTick === 'read' ? p.read : p.muted} label={t.tick[c.lastTick ?? 'sent']} /></View>
                  : c.kind !== 'direct' && !!who && iconKind && <Txt numberOfLines={1} style={{ maxWidth: '45%', fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k), color: p.muted }}>{who}:</Txt>}
                {iconKind && <View style={{ paddingTop: 2 }}><Icon name={KIND_ICON[kind!]} size={16} color={p.muted} /></View>}
                {callIcon && <View style={{ paddingTop: 2 }}><Icon name={callIcon} size={16} color={c.lastCallMissed ? p.danger : p.muted} /></View>}
                {/* In a group, whose message it is runs on in the same text, so a second line starts under the name (WhatsApp). */}
                <Txt numberOfLines={ios ? 2 : 1} style={{ flex: 1, fontSize: Math.round(15 * k), lineHeight: Math.round(20 * k), color: c.lastCallMissed && callIcon ? p.danger : p.muted }}>{!mineLast && c.kind !== 'direct' && !!who && !iconKind && !callIcon ? `${who}: ` : ''}{body}</Txt>
              </>
            )}
          </View>
          {c.muted && <Icon name="mute" size={17} color={p.muted} />}
          {c.pinned && <Icon name="pin-fill" size={17} color={p.muted} rotate={45} />}
          {c.mentioned && <View style={[s.badge, { backgroundColor: p.tick }]}><Text style={{ color: p.onBrand, fontSize: 12, ...font.bold }}>@</Text></View>}
          {unread && (
            <View style={[s.badge, { backgroundColor: c.muted ? p.mutedFill : p.tick }]}>
              <Text style={{ color: c.muted ? '#fff' : p.onBrand, fontSize: 12, ...font.bold }}>{c.unread > 0 ? (c.unread > 99 ? '99+' : c.unread) : ''}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
  if (!ios || !onPref) return row;
  // The iPhone's swipes: unread and pin from the reading side, more and archive from the other (mirrored in Arabic).
  const act = (icon: IconName, label: string, colour: string, go: () => void) => (close: () => void) => (
    <Pressable key={label} onPress={() => { close(); go(); }} accessibilityRole="button" accessibilityLabel={label}
      style={{ width: 78, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: colour }}>
      <Icon name={icon} size={24} color="#fff" cut={colour} /><Text numberOfLines={1} style={{ color: '#fff', fontSize: 13, ...font.medium }}>{label}</Text>
    </Pressable>
  );
  const start = [...(unread ? [] : [act('chats-fill', t.filterUnread, p.blue, () => onPref(c, { markedUnread: true }))]), act('pin-fill', c.pinned ? t.unpin : t.pin, p.mutedFill, () => onPref(c, { pinned: !c.pinned }))];
  const end = [act('more', t.moreActions, p.mutedFill, () => onMenu(c)), act('archive', c.archived ? t.unarchiveChat : t.archiveChat, p.deep, () => onPref(c, { archived: !c.archived }))];
  const side = (xs: typeof start) => (_a: unknown, _b: unknown, m: { close: () => void }) => <View style={{ flexDirection: 'row' }}>{xs.map(x => x(() => m.close()))}</View>;
  return (
    <Swipeable ref={swipe} friction={1.6}
      onSwipeableWillOpen={() => { if (openRow?.ref !== swipe) closeOpenRow(); openRow = { ref: swipe, close: () => swipe.current?.close() }; }}
      onSwipeableClose={() => { if (openRow?.ref === swipe) openRow = null; }} leftThreshold={40} rightThreshold={40} overshootLeft={false} overshootRight={false}
      renderLeftActions={side(isRtl ? end : start)} renderRightActions={side(isRtl ? start : end)}>{row}</Swipeable>
  );
});

/** An icon in Android's top bar (the chosen chats' actions), with the round ripple-like press. */
function BarIcon({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <Icon name={icon} size={23} color={p.ink} />
    </Pressable>
  );
}

/** A chat's picture: the person's, the group's, or their initial. Always round, as in WhatsApp. */
export function ChatFace({ c, size }: { c: Chat; size: number }) {
  return <Avatar name={c.name} kind={c.kind} round size={size}
    photo={c.kind === 'direct' ? (c.peerId ? avatarSource(c.peerId, c.peerAvatarAt) : undefined) : c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />;
}

type Item =
  | { k: 'locked'; id: string; n: number }
  | { k: 'archive'; id: string; n: number }
  | { k: 'label'; id: string; text: string }
  | { k: 'chat'; id: string; c: Chat; i: number }
  | { k: 'person'; id: string; person: Person }
  | { k: 'facets'; id: string }
  | { k: 'hit'; id: string; m: Hit; i: number }
  | { k: 'skipped'; id: string; n: number }
  | { k: 'none'; id: string; text: string };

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
  const reminderCounts = useReminderCounts(true);
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { me } = useSession();
  // The list this phone saw last, at once: opening the app shows the chats (or the welcome, for none) with no skeleton.
  const [list, setList] = useState<Chat[] | null>(() => savedChats(me?.id));
  const [people, setPeople] = useState<Person[]>([]);
  const [failed, setFailed] = useState(false);
  const listRef = useRef(list); listRef.current = list;
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  // Where each filter chip sits in its row, to scroll a chosen one fully into view (#1).
  const chipRow = useRef<{ scrollTo: (o: { x: number; animated: boolean }) => void; scrollToEnd: (o: { animated: boolean }) => void } | null>(null);
  const chipAt = useRef(new Map<string, { x: number; w: number }>());
  const rowW = useRef(0);
  const chipLayout = (key: string) => (e: LayoutChangeEvent) => { chipAt.current.set(key, { x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width }); };
  // Run once the row is laid out again: choosing a filter can add or remove a chip (Archived appears or goes), which
  // moves the others, and a scroll worked out from the old places missed (All stayed out of view).
  const showChip = (key: string) => {
    setTimeout(() => {
      // "All" is the first chip: show the row from its start (the right end in Arabic), never centred on it with half cut off.
      if (key === 'all') { if (isRtl) chipRow.current?.scrollToEnd({ animated: true }); else chipRow.current?.scrollTo({ x: 0, animated: true }); return; }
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
  const [searchedFor, setSearchedFor] = useState('');   // the words the message search last answered for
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
        .then(r => { if (live) { setHits(r.results); setSkipped(r.skipped); setSearchedFor(q); } })
        .catch(() => { if (live) { setHits([]); setSkipped(0); setSearchedFor(q); } });   // offline: the chats still match by name
    }, 250);   // one request per pause in the typing
    return () => { live = false; clearTimeout(h); };
  }, [query, kind, from, to]);
  const [menu, setMenu] = useState<Chat | null>(null);
  const [muting, setMuting] = useState(false);   // the row menu's second step: for how long
  const { e2ee } = useE2ee();
  const typersOf = useTyping(me?.id ?? 0);
  const pendingNow = usePending((list ?? []).map(x => x.id));
  // Kept for as long as the app runs (in memory only: the decrypted lines are not written outside the sealed store),
  // so coming back to the list never flashes. `readOnce`: until this phone has read them, a row shows a soft placeholder
  // line, not a lock and "New message".
  const [devicePreview, setDevicePreview] = useState<Record<number, DevicePreview>>(() => (memPreviews.user === me?.id ? memPreviews.rows : {}));
  const [readOnce, setReadOnce] = useState(() => memPreviews.user === me?.id && memPreviews.read);
  // If this phone cannot read them (encryption not set up yet), the placeholder gives way to the usual words.
  useEffect(() => { if (readOnce) return; const tm = setTimeout(() => setReadOnce(true), 4000); return () => clearTimeout(tm); }, [readOnce]);

  // The same answer as last time (the 15-second poll, mostly) changes nothing: no redraw of every row, no fetching the first
  // chats again, no saving. On the Oppo each needless round held the app up for a quarter of a second.
  const lastList = useRef(''), lastPeople = useRef('');
  const load = useCallback(async () => {
    try {
      const rows = await api<Chat[]>('/circles');
      const sig = JSON.stringify(rows);
      setFailed(false);
      if (sig !== lastList.current) {
        lastList.current = sig;
        setList(rows);
        rows.forEach(rememberChat);   // a chat opened from elsewhere (a star, a search hit) then draws at once, with no loader
        // The first chats are fetched ahead, so opening one shows its messages at once (plain chats; encrypted ones need the device).
        rows.filter(c => !c.encrypted && !c.archived && !c.request).slice(0, 8).forEach(c => { void prefetchChat(c.id); });
        Storage.setItem(LIST_KEY, JSON.stringify({ user: me?.id, rows })).catch(() => {});
        // The badge on the tab bar counts what a muted chat does not shout about.
        onUnread?.(rows.filter(c => !c.muted && !c.archived && !c.request).reduce((n, c) => n + (c.unread || 0), 0));
      }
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
    api<Person[]>('/people').then(ps => { const sig = JSON.stringify(ps); if (sig !== lastPeople.current) { lastPeople.current = sig; setPeople(ps); } }).catch(() => {});
  }, [onUnread, me?.id]);
  useEffect(() => {
    load();
    // Ticks: several receipts can land together (a group reading one message), so they share one reload.
    let wait: ReturnType<typeof setTimeout> | null = null;
    const soon = () => { if (!wait) wait = setTimeout(() => { wait = null; void load(); }, 1200); };
    // A new message, or being put into a chat (added to a group, or invited into one), refreshes the list; the poll is the safety net.
    const off = live.on(f => { if (f.t === 'open' || f.t === 'msg' || f.t === 'member_added') load(); else if (f.t === 'receipt') soon(); });
    const id = setInterval(load, 15000);
    return () => { off(); clearInterval(id); if (wait) clearTimeout(wait); };
  }, [load]);
  // Coming back to the list (from a chat that was answered, left or changed) shows it as it is now.
  // Coming back to the tab: the fresh list is fetched once the tab bar's glass has finished moving, so redrawing the list
  // never makes the switch stutter. The first time it is fetched at once.
  const seen = useRef(false);
  useFocusEffect(useCallback(() => {
    const go = () => { void load(); loadLists().then(setLists).catch(() => { /* lists are a convenience: the chat list works without them */ }); };
    if (!seen.current) { seen.current = true; go(); void refreshBook().then(changed => { if (changed) void load(); }); return; }
    const tm = setTimeout(go, 450);
    return () => clearTimeout(tm);
  }, [load]));

  // An encrypted chat's last message is read here, on the phone. Nothing read yet, or the list knows of a newer one:
  // read the newest few so the line under the name is the real last message (the web's rule).
  // Encryption switched off: a chat whose last message is an old encrypted one shows it from what this phone kept (keptReader), with no call about encryption.
  const encKey = (list ?? []).filter(c => c.encrypted || c.lastEncrypted).map(c => `${c.id}:${c.lastAt}`).join();
  const reader = e2ee ?? keptReader();   // re-read on every render: the phone's store opens a moment after the list
  useEffect(() => {
    if (!reader || !list) return;
    let on = true;
    const refresh = async () => {
      const chats = list.filter(x => (e2ee && x.encrypted) || x.lastEncrypted).slice(0, 30);
      const keep = (next: Record<number, DevicePreview>) => { memPreviews = { user: me?.id, rows: next, read: true }; return next; };
      const put = (id: number, pv: { text: string; kind: string; userId: number | null }) =>
        setDevicePreview(cur => keep({ ...cur, [id]: { text: pv.text, kind: pv.kind, userId: pv.userId } }));
      // First what this phone already read (quick, all at once); then, one chat at a time, any with something newer
      // fetched and decrypted, each shown as soon as it is read (one slow chat used to hold back every other line).
      const behind: Chat[] = [];
      const known = await Promise.all(chats.map(c => reader.preview(c.id).catch(() => null)));
      if (!on) return;
      const first: Record<number, DevicePreview> = {};
      chats.forEach((c, i) => {
        const pv = known[i];
        if (pv) first[c.id] = { text: pv.text, kind: pv.kind, userId: pv.userId };
        const stale = !!pv?.at && !!c.lastAt && toDate(c.lastAt).getTime() > toDate(pv.at).getTime() + 1000;
        if ((!pv && (c.lastKind || c.lastEncrypted)) || stale) behind.push(c);
      });
      setDevicePreview(cur => keep({ ...cur, ...first }));
      setReadOnce(true);
      for (const c of behind) {
        if (!on) return;
        const stale = !!known[chats.indexOf(c)];
        const limit = stale ? 10 : 30;
        if (e2ee && c.encrypted) await e2ee.history(c.id, `after=0&limit=${limit}`).catch(() => []);
        else await api<never[]>(`/circles/${c.id}/messages?after=0&limit=${limit}`).then(rows => reader.decryptRows(c.id, rows, { offline: true })).catch(() => []);
        const pv = await reader.preview(c.id).catch(() => null);
        if (on && pv) put(c.id, pv);
      }
    };
    void refresh();
    const off = onChatChange(() => { void refresh(); });
    return () => { on = false; off(); };
  }, [reader, encKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Message requests wait in their own place, out of the list, until answered (the web's rule).
  // A locked chat is not in the list, the filters or the search: it lives only under "Locked chats" (the web's rule).
  const lockedChats = (list ?? []).filter(c => c.locked);
  const requests = (list ?? []).filter(c => c.request && !c.locked);
  const [asking, setAsking] = useState(false);
  const all = (list ?? []).filter(c => !c.request && !c.locked);
  const visible = all.filter(c => !c.archived);
  const counts = {
    unread: visible.filter(c => c.unread > 0 || c.markedUnread).length,
    family: visible.filter(c => c.kind === 'circle').length,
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
      if (filter === 'groups' && c.kind !== 'group') return false;
      if (filter === 'family' && c.kind !== 'circle') return false;
      return !q || c.name.toLowerCase().includes(q) || (c.lastText ?? '').toLowerCase().includes(q);
    });
    const out: Item[] = [];
    if (plain && lockedChats.length) out.push({ k: 'locked', id: 'locked', n: lockedChats.length });
    const push = (cs: Chat[]) => cs.forEach((c, i) => out.push({ k: 'chat', id: `c${c.id}`, c, i }));
    if (plain && counts.archived) out.push({ k: 'archive', id: 'archive', n: counts.archived });
    push(rows);   // one list by time, the family in it like everyone else (they have a filter, and their own tab)
    if (q.length >= 2) {
      out.push({ k: 'facets', id: 'facets' });
      if (hits.length || skipped) {
        out.push({ k: 'label', id: 'lm', text: t.searchMessages });
        hits.forEach((m, i) => out.push({ k: 'hit', id: `h${m.id}`, m, i }));
        if (skipped) out.push({ k: 'skipped', id: 'sk', n: skipped });
      }
    }
    if (filter === 'all' && !inList && q) {
      const ppl = people.filter(x => !x.chatId && x.name.toLowerCase().includes(q));
      if (ppl.length) { out.push({ k: 'label', id: 'lp', text: t.sectionPeople }); ppl.forEach(x => out.push({ k: 'person', id: `p${x.id}`, person: x })); }
    }
    // Nothing anywhere (once the message search has answered for these words): said, as WhatsApp does (QA #27).
    // A note that some chats were not searched is not a result: the line comes first, above it.
    if (q && !out.some(x => x.k === 'chat' || x.k === 'hit' || x.k === 'person') && (q.length < 2 || searchedFor === query.trim())) {
      const none = { k: 'none' as const, id: 'none', text: t.noResultsFor.replace('{q}', query.trim()) };
      const at = out.findIndex(x => x.id === 'lm');
      if (at >= 0) out.splice(at, 0, none); else out.push(none);
    }
    return out;
  }, [all, people, filter, query, counts.archived, lockedChats.length, lists, listId, hits, skipped, searchedFor]);

  const [more, setMore] = useState(false);
  // Android: a long press picks chats (WhatsApp for Android), and the top bar turns into their actions.
  const [sel, setSel] = useState<number[]>([]);
  const selRef = useRef(sel); selRef.current = sel;
  const [selMore, setSelMore] = useState(false);
  const [selMute, setSelMute] = useState(false);
  // iPhone: WhatsApp's "Select chats" (from ⋯): a check on every row and a bar of actions; Android picks by a long press.
  const [selecting, setSelecting] = useState(false);
  const stopSelecting = () => { setSelecting(false); setSel([]); };
  const pickRow = useCallback((c: Chat) => setSel(xs => xs.includes(c.id) ? xs.filter(x => x !== c.id) : [...xs, c.id]), []);
  const onOpenRow = useCallback((c: Chat) => { if (selRef.current.length) pickRow(c); else onOpen(c); }, [onOpen, pickRow]);
  useEffect(() => {
    if (ios || !sel.length) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setSel([]); return true; });
    return () => sub.remove();
  }, [sel.length]);
  // Android: Back leaves a search (its words cleared) before it leaves the app.
  const searchingNow = !!query;
  useEffect(() => {
    if (ios || !searchingNow) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setQuery(''); searchBox.current?.blur(); Keyboard.dismiss(); setSearching(false); return true; });
    return () => sub.remove();
  }, [searchingNow]);
  const picked = (list ?? []).filter(c => sel.includes(c.id));
  const onAll = (body: object | ((c: Chat) => object)) => { const cs = picked; setSel([]); setSelecting(false); cs.forEach(c => { void pref(c, typeof body === 'function' ? body(c) : body); }); };
  // The next screen opens once the menu is gone: opening it (and the broadcast sheet on it) while this sheet was still
  // closing left the menu stuck on top of everything, taking every tap (iOS shows one sheet at a time).
  const goNext = useRef<null | (() => void)>(null);
  const leave = (to: 'group' | 'circle' | 'broadcast' | 'join') => { goNext.current = () => openNewChat(to); setMore(false); };
  // Read all (WhatsApp's ⋯ menu, QA #32): every unread chat marked read at its newest message (the server stops at the newest).
  const readAll = async (only?: Chat[]) => {
    setMore(false);
    const unreadChats = (only ?? all).filter(c => (c.unread > 0 || c.markedUnread) && !c.request);
    if (!unreadChats.length) return;
    setList(l => l?.map(c => (unreadChats.some(u => u.id === c.id) ? { ...c, unread: 0, markedUnread: false, mentioned: false } : c)) ?? l);
    await Promise.all(unreadChats.map(c => api(`/circles/${c.id}/read`, { body: { seq: 2 ** 31 } }).catch(() => {})));
    void load();
  };
  // Chat lock: the gate (Face ID / PIN) before the folder opens or before a chat is locked; the folder of locked chats.
  const { unlocked } = useChatLock();
  const [gate, setGate] = useState<null | 'folder' | Chat>(null);
  const [folder, setFolder] = useState(false);
  const pendingLock = useRef<Chat | null>(null);
  const openLocked = () => { if (chatLock.isUnlocked()) setFolder(true); else setGate('folder'); };
  // Locking asks for the key first (so it exists before anything hides); removing a lock needs it open too.
  const lockFlow = useLockFlow<Chat>(c => pref(c, { locked: true }));
  const lockToggle = (c: Chat) => { pendingLock.current = c; setMenu(null); };
  // Clear chat, from the row's sheet as in WhatsApp (QA #30): asked once the sheet has gone (iOS shows one window at a time).
  const pendingClear = useRef<Chat | null>(null);
  // Delete chat (one-to-one, as WhatsApp): cleared for me and out of my list until they write again.
  const pendingDelete = useRef<Chat | null>(null);
  // Asked once, then gone from the list at once; the server clears each for me (one-to-one chats only, as the server allows).
  const deleteChats = (cs: Chat[]) => {
    if (!cs.length) return;
    const title = cs.length === 1 ? t.deleteChatHead.replace('{name}', cs[0].name) : t.deleteChatsHead.replace('{n}', String(cs.length));
    void askConfirm({ title, body: t.deleteChatBody, ok: t.deleteChatOk, danger: true }).then(async yes => {
      if (!yes) return;
      setSel([]); setSelecting(false);
      const ids = new Set(cs.map(c => c.id));
      setList(l => l?.filter(c => !ids.has(c.id)) ?? l);
      const done = await Promise.all(cs.map(c => api(`/circles/${c.id}/delete-chat`, { body: {} }).then(() => true, () => false)));
      toast(done.every(Boolean) ? t.chatDeletedToast : t.failed);
      void load();
    });
  };
  const afterMenu = () => {
    const del = pendingDelete.current; pendingDelete.current = null;
    if (del) { deleteChats([del]); return; }
    const cl = pendingClear.current; pendingClear.current = null;
    if (cl) {
      void askConfirm({ title: t.priv.clearHead, body: t.priv.clearConfirm, ok: t.priv.clearHistory, danger: true }).then(async yes => {
        if (!yes) return;
        try { await api(`/circles/${cl.id}/clear`, { body: {} }); void load(); } catch { toast(t.failed); }
      });
      return;
    }
    const c = pendingLock.current; pendingLock.current = null;
    if (!c) return;
    if (c.locked) { void pref(c, { locked: false }); return; }
    lockFlow.start(c);   // what locking does, then Face ID / the PIN, then "This chat is locked"
  };
  const openById = async (id: number) => {
    const rows = await api<Chat[]>('/circles').catch(() => all);
    setList(rows);
    const c = rows.find(x => x.id === id);
    if (c) onOpen(c);
  };
  async function openPerson(x: Person) {
    try { const r = await openDirect({ userId: x.id }); await openById(r.id); } catch { /* the row stays */ }
  }
  // One function for the life of the screen, so the rows stay memoised.
  const prefRef = useRef(pref); prefRef.current = pref;
  const rowPref = useCallback((c: Chat, body: object) => {
    void prefRef.current(c, body);
    if ('archived' in body) toast((body as { archived: boolean }).archived ? t.chatArchived : t.chatUnarchived);
  }, []);
  async function pref(c: Chat, body: object) {
    setMenu(null);
    setList(l => l?.map(x => (x.id === c.id ? { ...x, ...body } : x)) ?? l);   // answer the tap at once; the reload is the truth
    try { await api(`/circles/${c.id}/prefs`, { method: 'PATCH', body }); } catch { /* reload below restores */ }
    load();
  }
  // The long-press menu. While the locked folder is open it is drawn inside the folder, so a locked chat's name and
  // actions never show over the chat list behind it.
  const inFolder = folder && unlocked;
  const menuSheet = (
    <Sheet open={!!menu} onClose={() => setMenu(null)} onClosed={() => { setMuting(false); afterMenu(); }}>
      {menu && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingBottom: space.md, paddingHorizontal: space.xs }}>
            <ChatFace c={menu} size={44} />
            <Txt size="title" weight="medium" numberOfLines={1} style={{ flex: 1 }}>{menu.name}</Txt>
            {ios && (
              <Pressable onPress={() => setMenu(null)} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={8}
                style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, backgroundColor: pressed ? p.line : p.fill, alignItems: 'center', justifyContent: 'center' })}>
                <Icon name="x" size={16} color={p.muted} />
              </Pressable>
            )}
          </View>
          {muting ? (
            <MenuGroup>
              <MenuItem icon="mute" label={t.mute8h} onPress={() => pref(menu, { muted: true, muteHours: 8 })} />
              <MenuItem icon="mute" label={t.mute1w} onPress={() => pref(menu, { muted: true, muteHours: 168 })} />
              <MenuItem icon="mute" label={t.muteAlways} onPress={() => pref(menu, { muted: true })} />
            </MenuGroup>
          ) : (
            <>
              <MenuGroup>
                {menu.muted ? <MenuItem icon="bell" label={t.unmute} onPress={() => pref(menu, { muted: false })} /> : <MenuItem icon="mute" label={t.muteChat} chevron onPress={() => setMuting(true)} />}
                {/* A locked chat is never pinned or archived: it lives only in the Locked chats folder. */}
                {!menu.locked && <MenuItem icon="pin" label={menu.pinned ? t.unpin : t.pin} onPress={() => pref(menu, { pinned: !menu.pinned })} />}
                {menu.unread === 0 && !menu.markedUnread && <MenuItem icon="chats" label={t.markUnread} onPress={() => pref(menu, { markedUnread: true })} />}
                <MenuItem icon={menu.favourite ? 'star-fill' : 'star'} label={menu.favourite ? t.removeFavourite : t.addFavourite} onPress={() => pref(menu, { favourite: !menu.favourite })} />
              </MenuGroup>
              <MenuGroup>
                <MenuItem icon="lock" label={menu.locked ? t.priv.unlockChat : t.lockChatRow} onPress={() => lockToggle(menu)} />
                {!menu.locked && <MenuItem icon="archive" label={menu.archived ? t.unarchiveChat : t.archiveChat} onPress={() => { const was = menu.archived; void pref(menu, { archived: !was }); toast(was ? t.chatUnarchived : t.chatArchived); }} />}
              </MenuGroup>
              <MenuGroup>
                <MenuItem icon="trash" label={t.priv.clearHead} danger onPress={() => { pendingClear.current = menu; setMenu(null); }} />
                {menu.kind === 'direct' && <MenuItem icon="trash" label={t.deleteChatOk} danger onPress={() => { pendingDelete.current = menu; setMenu(null); }} />}
              </MenuGroup>
            </>
          )}
        </>
      )}
    </Sheet>
  );
  const [shot, setShot] = useState<Picked[] | null>(null);
  const [toStatus, setToStatus] = useState<Picked | null>(null);
  // Chosen in the Send to sheet; the status screen opens once that sheet has left (iOS shows one screen at a time).
  const statusNext = useRef<Picked | null>(null);
  const shoot = usePick(setShot);
  // iPhone, as WhatsApp: searching hides the big title and the chips and shows Cancel (QA #26); scrolled down, a compact
  // bar with a small "Chats" stays at the top instead of the list running bare under the clock (QA #25).
  const [searching, setSearching] = useState(false);
  const searchMode = ios && (searching || !!query);
  // While words are typed, the search's own chips (Text, Photo...) replace the list's (All, Unread...) on both phones, as WhatsApp.
  const hideChips = searchMode || !!query.trim();
  const searchBox = useRef<ComponentRef<typeof TextInput>>(null);
  const setSearchMode = (on: boolean) => { LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity')); setSearching(on); };
  const cancelSearch = () => { setQuery(''); searchBox.current?.blur(); setSearchMode(false); };
  const [compact, setCompact] = useState(false);
  const doneButton = (
    <Pressable onPress={stopSelecting} accessibilityRole="button" hitSlop={10} style={{ minHeight: 34, justifyContent: 'center' }}>
      <Txt weight="bold" style={{ fontSize: 17, color: p.green }}>{t.done}</Txt>
    </Pressable>
  );
  // Reminders (TAM-05): a bell with how many are overdue or waiting to be confirmed.
  const remindersDue = (reminderCounts?.overdue ?? 0) + (reminderCounts?.suggested ?? 0);
  const reminderBell = (
    <Pressable onPress={() => openReminders()} accessibilityRole="button" hitSlop={8}
      accessibilityLabel={remindersDue ? `${t.rmd.title}, ${remindersDue}` : t.rmd.title}
      style={({ pressed }) => ({ width: ios ? 34 : 44, height: ios ? 34 : 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Icon name="bell" size={ios ? 24 : 23} color={p.ink} />
      {remindersDue > 0 && (
        <View style={{ position: 'absolute', top: ios ? -2 : 4, end: ios ? -4 : 4, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}>
          <Txt style={{ fontSize: 11, lineHeight: 14, color: '#fff', ...font.bold }}>{remindersDue > 99 ? '99+' : remindersDue}</Txt>
        </View>
      )}
    </Pressable>
  );
  // Calls (TAM-08): the call history, as WhatsApp's Calls; Tamtim's tabs are full, so it opens from here.
  const header = (
    <View style={{ gap: space.md, paddingBottom: space.xs }}>
      {/* WhatsApp's two headings: on the iPhone the buttons sit above a large title, on Android the app's name is the title. */}
      {ios ? (searchMode ? null :
        <View style={{ paddingHorizontal: space.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
            {selecting ? doneButton : <RoundButton icon="more" label={t.moreActions} onPress={() => setMore(true)} />}
            {!selecting && <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              {reminderBell}
              {/* WhatsApp's camera: take the photo first, then choose who gets it. */}
              <Pressable onPress={() => { void shoot(hasCamera() ? 'camera' : 'library'); }} accessibilityRole="button" accessibilityLabel={t.attachCamera} hitSlop={8}
                style={({ pressed }) => ({ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
                <Icon name="camera" size={25} color={p.ink} />
              </Pressable>
              <RoundButton icon="plus" label={t.newChatTitle} onPress={() => openNewChat()} brand />
            </View>}
          </View>
          <Txt weight="heavy" accessibilityRole="header" style={{ fontSize: 33, lineHeight: 41, letterSpacing: -0.4, marginTop: 2 }}>{t.tabChats}</Txt>
        </View>
      ) : sel.length > 0 ? (
        <View style={{ paddingHorizontal: space.sm, flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: 2 }}>
          <BarIcon icon="arrow-back" label={t.back} onPress={() => setSel([])} />
          <Txt weight="medium" style={{ flex: 1, fontSize: 21, marginStart: space.md }}>{sel.length}</Txt>
          <BarIcon icon={picked.every(c => c.pinned) ? 'pin-fill' : 'pin'} label={picked.every(c => c.pinned) ? t.unpin : t.pin} onPress={() => { const un = picked.every(c => c.pinned); onAll({ pinned: !un }); }} />
          {picked.length > 0 && picked.every(c => c.kind === 'direct' && !c.request) && <BarIcon icon="trash" label={t.deleteChatOk} onPress={() => deleteChats(picked)} />}
          <BarIcon icon="mute" label={picked.every(c => c.muted) ? t.unmute : t.muteChat} onPress={() => { if (picked.every(c => c.muted)) onAll({ muted: false }); else setSelMute(true); }} />
          <BarIcon icon="archive" label={picked.every(c => c.archived) ? t.unarchiveChat : t.archiveChat} onPress={() => { const un = picked.every(c => c.archived); onAll({ archived: !un }); toast(un ? t.chatUnarchived : t.chatArchived); }} />
          <BarIcon icon="more-v" label={t.moreActions} onPress={() => setSelMore(true)} />
        </View>
      ) : (
        <View style={{ paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center', minHeight: 56 }}>
          {/* The tab's name, as the other tabs' titles ("Updates", "Family"). */}
          <Txt weight="regular" accessibilityRole="header" style={{ flex: 1, fontSize: 22, lineHeight: 30 }}>{t.tabChats}</Txt>
          {reminderBell}
          {/* WhatsApp for Android now has only ⋮ here (its camera moved to Updates). */}
          <Pressable onPress={() => setMore(true)} accessibilityRole="button" accessibilityLabel={t.moreActions} hitSlop={10}
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, marginEnd: -10, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="more-v" size={24} color={p.ink} />
          </Pressable>
        </View>
      )}
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
      {!hideChips && <Notices />}
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md }, !ios && { marginTop: -8, marginHorizontal: -4 }]}>
        <View style={{ flex: 1 }}>
          <SearchPill value={query} onChange={setQuery} placeholder={t.searchChats} inputRef={searchBox}
            onFocus={() => { if (ios) { if (!searching) setSearchMode(true); } else setSearching(true); }}
            onBlur={() => { if (!ios) setSearching(false); }}
            onBack={!ios && (searching || !!query) ? () => { setQuery(''); searchBox.current?.blur(); Keyboard.dismiss(); setSearching(false); } : undefined} />
        </View>
        {searchMode && (
          <Pressable onPress={cancelSearch} accessibilityRole="button" hitSlop={8}>
            <Txt style={{ fontSize: 17, color: p.green }}>{t.cancel}</Txt>
          </Pressable>
        )}
      </View>
      {all.length > 0 && !hideChips && (
        // The row is wider than the screen (more so with larger text): the end gets room so the last chip is never cut
        // at the edge, and a chip that is chosen is scrolled fully into view (#1).
        <ScrollView ref={chipRow as never} onLayout={e => { rowW.current = e.nativeEvent.layout.width; }}
          // In Arabic the row starts at its right end; iOS lays it out from the left, so with "All" chosen it is brought to its start
          // whenever the chips are (re)measured, instead of showing "All" half cut off at the edge.
          onContentSizeChange={() => { if (isRtl && filter === 'all' && listId === null) chipRow.current?.scrollToEnd({ animated: false }); }} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: space.lg }} style={[{ marginHorizontal: -space.lg }, !ios && { marginTop: 12 }]}>
          <Chip label={t.filterAll} onLayout={chipLayout('all')} on={filter === 'all' && listId === null} onPress={() => { setFilter('all'); setListId(null); showChip('all'); }} />
          <Chip label={t.filterUnread} onLayout={chipLayout('unread')} on={filter === 'unread'} count={counts.unread} onPress={() => { setFilter('unread'); setListId(null); showChip('unread'); }} />
          <Chip label={t.filterFavourites} onLayout={chipLayout('favourites')} on={filter === 'favourites'} onPress={() => { setFilter('favourites'); setListId(null); showChip('favourites'); }} />
          <Chip label={t.filterGroups} onLayout={chipLayout('groups')} on={filter === 'groups'} onPress={() => { setFilter('groups'); setListId(null); showChip('groups'); }} />
          {(counts.family > 0 || filter === 'family') && <Chip label={t.tabFamily} onLayout={chipLayout('family')} on={filter === 'family'} onPress={() => { setFilter('family'); setListId(null); showChip('family'); }} />}
          {filter === 'archived' && <Chip label={t.archivedChats} onLayout={chipLayout('archived')} on={filter === 'archived'} onPress={() => { setFilter('archived'); setListId(null); showChip('archived'); }} />}
          {lists.map(l => <Chip key={l.id} label={l.name} on={listId === l.id} onPress={() => { setFilter('all'); setListId(listId === l.id ? null : l.id); }} />)}
          <Pressable onPress={() => setListsOpen(true)} accessibilityRole="button" accessibilityLabel={t.lists.manage} hitSlop={4}
            style={ios ? { height: 36, width: 44, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: p.fill }
              : { height: 32, width: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: p.chipLine }}>
            <Icon name="plus" size={ios ? 18 : 20} color={p.muted} />
          </Pressable>
        </ScrollView>
      )}
      {requests.length > 0 && (
        <Pressable onPress={() => setAsking(true)} accessibilityRole="button" accessibilityLabel={t.req.title} style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: 44 }}>
          <View style={{ width: ios ? 58 : 52, alignItems: 'center' }}><Icon name="envelope" size={22} color={p.muted} /></View>
          <Txt weight="medium" style={{ flex: 1, fontSize: 16 }}>{t.req.title}</Txt>
          <Txt size="small" weight="bold" color="green">{requests.length}</Txt>
        </Pressable>
      )}
      {failed && <Txt size="small" color="danger" accessibilityRole="alert">{t.offline}</Txt>}
      </View>
    </View>
  );

  const empty = list === null ? <View /> : all.length === 0 ? (   // still coming: the plain screen, never grey bars (as WhatsApp)
    <Onboarding onCreate={() => openNewChat('circle')} onJoin={() => openNewChat('join')} />
  ) : (
    <FilterEmpty filter={query.trim() ? 'search' : filter} query={query.trim()}
      onAll={() => { setQuery(''); setFilter('all'); setListId(null); showChip('all'); }} onGroup={() => openNewChat('group')} />
  );


  return (
    // Android: WhatsApp's 56 dp bar starts right under the status bar.
    <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top + (ios ? space.sm : 0) }}>
      {ios && compact && !searchMode && (
        <Reanimated.View entering={FadeInAnim.duration(150)} exiting={FadeOutAnim.duration(150)}
          style={{ position: 'absolute', top: 0, start: 0, end: 0, zIndex: 10, paddingTop: inset.top, height: inset.top + 50, paddingHorizontal: space.lg,
            flexDirection: 'row', alignItems: 'center', backgroundColor: p.paper, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
          {selecting ? <View style={{ width: 60 }}>{doneButton}</View> : <RoundButton icon="more" label={t.moreActions} onPress={() => setMore(true)} />}
          <Txt weight="bold" accessibilityRole="header" style={{ flex: 1, textAlign: 'center', fontSize: 17 }}>{selecting && sel.length ? t.selectedN.replace('{n}', String(sel.length)) : t.tabChats}</Txt>
          {selecting ? <View style={{ width: 60 }} /> : <RoundButton icon="plus" label={t.newChatTitle} onPress={() => openNewChat()} brand />}
        </Reanimated.View>
      )}
      <FlatList
        data={items} keyExtractor={x => x.id}
        onScroll={ios ? e => { const c = e.nativeEvent.contentOffset.y > 70; if (c !== compact) setCompact(c); } : undefined} scrollEventThrottle={32}
        ListHeaderComponent={header} ListEmptyComponent={empty}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: ios ? TAB_SPACE : 96 }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} colors={[p.brand]}
          onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        renderItem={({ item }) => item.k === 'locked' || item.k === 'archive' ? (
          <Pressable onPress={() => { if (item.k === 'locked') openLocked(); else { setFilter('archived'); setListId(null); showChip('archived'); } }} accessibilityRole="button"
            accessibilityLabel={item.k === 'locked' ? t.priv.lockedChats : t.archivedChats} style={({ pressed }) => [s.row, { minHeight: 48 }, pressed && { backgroundColor: p.pressed }]}>
            <View style={{ width: ios ? 58 : 52, alignItems: 'center' }}><Icon name={item.k === 'locked' ? 'lock' : 'archive'} size={21} color={p.muted} /></View>
            <View style={[s.rowBody, { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 }, ios && { borderBottomColor: p.line, borderBottomWidth: StyleSheet.hairlineWidth }]}>
              <Txt style={{ flex: 1, fontSize: 16, ...font.medium }}>{item.k === 'locked' ? t.priv.lockedChats : t.archivedChats}</Txt>
              <Txt size="small" color="muted">{item.n}</Txt>
            </View>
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
              style={({ pressed }) => [{ paddingHorizontal: space.lg + 4, paddingVertical: 10, gap: 2 }, pressed && { backgroundColor: p.pressed }]}>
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
        ) : item.k === 'none' ? (
          <Txt color="muted" style={{ textAlign: 'center', fontSize: 15, lineHeight: 20, paddingHorizontal: space.xl, marginTop: space.xl }}>{item.text}</Txt>
        ) : item.k === 'label' ? (
          <SectionLabel style={{ paddingHorizontal: space.lg, marginTop: space.lg, marginBottom: 2 }}>{item.text}</SectionLabel>
        ) : item.k === 'chat' ? (
          // Every row at once, as WhatsApp draws its list: no fade or stagger, which read as the list arriving piece by piece.
          <Row c={item.c} pending={pendingNow.get(item.c.id)} dp={devicePreview[item.c.id]} reading={!readOnce} meId={me?.id} typing={typingLabel(typersOf(item.c.id), t, item.c.kind !== 'direct')} onOpen={ios ? (selecting ? pickRow : onOpen) : onOpenRow} onMenu={ios ? (selecting ? pickRow : setMenu) : pickRow} onPref={selecting ? undefined : rowPref} selected={(!ios || selecting) && sel.includes(item.c.id)} checkable={ios && selecting} />
        ) : (
          <Pressable onPress={() => openPerson(item.person)} accessibilityRole="button"
            style={({ pressed }) => [s.row, pressed && { backgroundColor: p.pressed }]}>
            <Avatar name={item.person.name} size={50} />
            <View style={{ flex: 1 }}><Txt weight="medium" numberOfLines={1}>{item.person.name}</Txt><Muted numberOfLines={1}>{item.person.via}</Muted></View>
            <Icon name="chats" size={20} color={p.muted} />
          </Pressable>
        )}
      />

      {/* Android starts a chat from the corner of the screen, under the thumb. */}
      {!ios && all.length > 0 && (
        <Pressable onPress={() => openNewChat()} accessibilityRole="button" accessibilityLabel={t.newChatTitle}
          style={({ pressed }) => [{ position: 'absolute', bottom: space.lg, end: space.lg, width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 }, elevation(p, 2)]}>
          <Icon name="new-chat" size={26} color={p.onBrand} cut={p.brand} />
        </Pressable>
      )}

      {/* Long press on a chat (inside the locked folder while it is open, below). */}
      {!inFolder && menuSheet}
      {lockFlow.ui}

      {/* The first time on this phone: find the family in the address book (asked once). */}
      <FindContacts userId={me?.id} />
      <LockGate open={gate !== null} otherDevice={lockedChats.length > 0} onClose={() => setGate(null)}
        onDone={() => { const g = gate; setGate(null); if (g === 'folder') setTimeout(() => setFolder(true), 450); else if (g) void pref(g, { locked: true }); }} />
      <LockedFolder open={folder && unlocked} chats={lockedChats} onClose={() => setFolder(false)} onOpen={c => { setFolder(false); onOpen(c); }}
        renderRow={c => <Row c={c} pending={pendingNow.get(c.id)} dp={devicePreview[c.id]} reading={!readOnce} meId={me?.id} typing={typingLabel(typersOf(c.id), t, c.kind !== 'direct')}
          onOpen={x => { setFolder(false); setTimeout(() => onOpen(x), 280); }} onMenu={setMenu} />}>
        {inFolder && menuSheet}
      </LockedFolder>
      {/* ⋯ (⋮ on Android): starting something other than a chat, and on Android the way to Settings. */}
      {!ios && <DropMenu open={selMore} onClose={() => setSelMore(false)} items={[
        ...(picked.some(c => c.unread > 0 || c.markedUnread) ? [] : [{ label: t.markUnread, onPress: () => onAll({ markedUnread: true }) }]),
        { label: picked.every(c => c.favourite) ? t.removeFavourite : t.addFavourite, onPress: () => { const un = picked.every(c => c.favourite); onAll({ favourite: !un }); } },
        ...(picked.length === 1 ? [{ label: picked[0].locked ? t.priv.unlockChat : t.priv.lockChat, onPress: () => { const c = picked[0]; setSel([]); pendingLock.current = c; afterMenu(); } }] : []),
        ...(picked.length < all.length ? [{ label: t.selectAll, onPress: () => setSel(all.map(c => c.id)) }] : []),
      ]} />}
      {(
        <Sheet open={selMute} onClose={() => setSelMute(false)} title={t.muteChat}>
          <SheetRow icon="mute" label={t.mute8h} onPress={() => { setSelMute(false); onAll({ muted: true, muteHours: 8 }); }} />
          <SheetRow icon="mute" label={t.mute1w} onPress={() => { setSelMute(false); onAll({ muted: true, muteHours: 168 }); }} />
          <SheetRow icon="mute" label={t.muteAlways} onPress={() => { setSelMute(false); onAll({ muted: true }); }} />
        </Sheet>
      )}
      {!ios && <DropMenu open={more} onClose={() => setMore(false)} items={[
        { label: t.newGroup, onPress: () => openNewChat('group') },
        { label: t.newFamilyCircle, onPress: () => openNewChat('circle') },
        { label: t.priv.broadcast, onPress: () => openNewChat('broadcast') },
        { label: t.linkedDevices, onPress: () => openSettings('devices') },
        { label: t.rowStarred, onPress: () => openSettings('starred') },
        { label: t.readAll, onPress: () => { void readAll(); } },
        { label: t.settingsTab, onPress: () => openSettings() },
      ]} />}
      <Sheet open={more && ios} onClose={() => setMore(false)} onClosed={() => { const f = goNext.current; goNext.current = null; f?.(); }}>
        <MenuGroup>
          <MenuItem icon="group" label={t.newGroup} onPress={() => leave('group')} />
          <MenuItem icon="home" label={t.newFamilyCircle} onPress={() => leave('circle')} />
          <MenuItem icon="megaphone" label={t.priv.broadcast} onPress={() => leave('broadcast')} />
        </MenuGroup>
        <MenuGroup>
          <MenuItem icon="check-double" label={t.readAll} onPress={() => { void readAll(); }} />
          <MenuItem icon="check" label={t.selectChats} onPress={() => { setMore(false); setSel([]); setSelecting(true); }} />
        </MenuGroup>
      </Sheet>
      {/* iPhone "Select chats": the actions on the chosen chats, in a bar over the tabs (WhatsApp: Archive, Read, …). */}
      {ios && selecting && (
        <Reanimated.View entering={FadeInAnim.duration(160)} exiting={FadeOutAnim.duration(120)}
          style={{ position: 'absolute', start: space.lg, end: space.lg, bottom: TAB_SPACE + space.xs, flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center',
            minHeight: 50, borderRadius: 25, backgroundColor: p.menu, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line,
            shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}>
          {([
            [picked.length && picked.every(c => c.archived) ? t.unarchiveChat : t.archiveChat, !!picked.length, () => { const un = picked.every(c => c.archived); onAll({ archived: !un }); toast(un ? t.chatUnarchived : t.chatArchived); }],
            [picked.length ? t.readWord : t.readAll, true, () => { const cs = picked.length ? picked : undefined; stopSelecting(); void readAll(cs); }],
            [picked.length && picked.every(c => c.muted) ? t.unmute : t.muteChat, !!picked.length, () => { if (picked.every(c => c.muted)) onAll({ muted: false }); else setSelMute(true); }],
          ] as const).map(([label, on, go]) => (
            <Pressable key={label} disabled={!on} onPress={go} accessibilityRole="button" accessibilityState={{ disabled: !on }} hitSlop={6}
              style={({ pressed }) => ({ paddingHorizontal: space.md, paddingVertical: space.sm, opacity: pressed ? 0.5 : 1 })}>
              <Txt weight="medium" style={{ fontSize: 16, color: on ? p.green : p.muted }}>{label}</Txt>
            </Pressable>
          ))}
        </Reanimated.View>
      )}
      <DateTimeSheet open={picking !== null} title={picking ? t.facet[picking] : ''} min={new Date(2015, 0, 1)}
        value={picking && custom[picking] ? new Date(`${custom[picking]}T12:00`) : new Date()} onClose={() => setPicking(null)}
        onPick={d => { if (picking) setCustom(c => ({ ...c, [picking]: dayStr(d) })); setPicking(null); }} />
      <ListsSheet open={listsOpen} lists={lists} chats={all} onClose={() => setListsOpen(false)}
        onChange={next => { setLists(next); if (listId !== null && !next.some(l => l.id === listId)) setListId(null); }} />
      {/* After the camera: which chat it goes to. The chat then opens on its usual send screen, caption and all. */}
      <Sheet open={!!shot} onClose={() => setShot(null)} title={t.sendToTitle}
        onClosed={() => { if (statusNext.current) { setToStatus(statusNext.current); statusNext.current = null; } }}>
        <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled">
          {/* WhatsApp lists My status first: one photo or video becomes a status, on the status caption screen. */}
          {shot?.length === 1 && !shot[0].isFile && (
            <Pressable onPress={() => { statusNext.current = shot[0]; setShot(null); }} accessibilityRole="button" accessibilityLabel={t.stMine}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58, paddingHorizontal: space.xs, backgroundColor: pressed ? p.pressed : undefined, borderRadius: radius.md })}>
              <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="status" size={22} color={p.brand} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt numberOfLines={1} style={{ fontSize: 16.5 }}>{t.stMine}</Txt>
                <Txt numberOfLines={1} color="muted" style={{ fontSize: 13.5 }}>{t.stLasts}</Txt>
              </View>
            </Pressable>
          )}
          {all.map(c => (
            <Pressable key={c.id} onPress={() => { const items = shot ?? []; setShot(null); setTimeout(() => openChatWith(c, items), 300); }} accessibilityRole="button" accessibilityLabel={c.name}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58, paddingHorizontal: space.xs, backgroundColor: pressed ? p.pressed : undefined, borderRadius: radius.md })}>
              <ChatFace c={c} size={42} />
              <Txt numberOfLines={1} style={{ flex: 1, fontSize: 16.5 }}>{c.name}</Txt>
              {!!c.encrypted && <Icon name="lock" size={14} color={p.muted} label={t.e2ee.private} />}
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
      <RequestsSheet open={asking} onClose={() => setAsking(false)} requests={requests} onOpen={onOpen} />
      {toStatus && <StatusFromCamera media={{ uri: toStatus.uri, type: toStatus.type, name: toStatus.name, isVideo: toStatus.isVideo, w: toStatus.w, h: toStatus.h }}
        onClose={() => setToStatus(null)} onPosted={() => setToStatus(null)} />}
    </View>
  );
}

/** First run: no chats at all. A composed welcome, not an empty list. */
/**
 * A filter or search with nothing in it. Each says what the view is for and offers the next
 * step, in plain words under the filters, as WhatsApp does.
 */
function FilterEmpty({ filter, query, onAll, onGroup }: { filter: Filter | 'search'; query: string; onAll: () => void; onGroup: () => void }) {
  const c = {
    search: { title: t.emptySearchTitle.replace('{q}', query), body: t.emptySearchBody, cta: t.emptyClear, go: onAll },
    unread: { title: t.emptyUnreadTitle, body: t.emptyUnreadBody, cta: t.emptySeeAll, go: onAll },
    favourites: { title: t.emptyFavTitle, body: t.emptyFavBody, cta: t.emptySeeAll, go: onAll },
    family: { title: t.chatNoMatch, body: '', cta: t.emptySeeAll, go: onAll },
    groups: { title: t.emptyGroupsTitle, body: t.emptyGroupsBody, cta: t.newGroup, go: onGroup },
    archived: { title: t.emptyArchivedTitle, body: t.emptyArchivedBody, cta: t.emptySeeAll, go: onAll },
    all: { title: t.chatNoMatch, body: '', cta: t.emptySeeAll, go: onAll },
  }[filter];
  return (
    <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: space.xl, paddingTop: space.xxl + space.lg }}>
      <Txt weight="medium" style={{ fontSize: 17, textAlign: 'center' }}>{c.title}</Txt>
      {!!c.body && <Muted style={{ textAlign: 'center', lineHeight: 21, maxWidth: 300 }}>{c.body}</Muted>}
      <Pressable onPress={c.go} accessibilityRole="button" hitSlop={8} style={{ paddingVertical: space.md }}><Txt weight="medium" color="green">{c.cta}</Txt></Pressable>
    </View>
  );
}

export function Onboarding({ onCreate, onJoin }: { onCreate: () => void; onJoin: () => void }) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.lg }}>
      <HeroArt />
      <FadeIn delay={60} style={{ alignItems: 'center', gap: space.sm }}>
        <Txt weight="bold" style={{ fontSize: 22, lineHeight: 29, textAlign: 'center' }}>{t.onbTitle}</Txt>
        <Txt color="muted" style={{ fontSize: 15.5, textAlign: 'center', lineHeight: 22, maxWidth: 340 }}>{t.onbText}</Txt>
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
    <View style={{ alignSelf: 'stretch', paddingHorizontal: space.sm }}>
      {items.map(([ic, title, body]) => (
        <View key={ic} style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: 10 }}>
          <Icon name={ic} size={24} color={p.muted} />
          <View style={{ flex: 1 }}><Txt weight="medium" style={{ fontSize: 16 }}>{title}</Txt><Muted style={{ lineHeight: 19 }}>{body}</Muted></View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  // Android: WhatsApp's 76-high row, the photo 10 in from the edge and the name at 72 (measured on the phone).
  row: { flexDirection: 'row', alignItems: 'center', gap: ios ? 14 : 10, paddingStart: ios ? space.lg : 10 },
  // The divider runs from the text to the edge, under the avatar's neighbour, as the big messengers draw it.
  rowBody: { flex: 1, minWidth: 0, gap: 2, minHeight: 76, justifyContent: 'center', paddingVertical: 9, paddingEnd: space.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { minWidth: 21, height: 21, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
});

/** A round header button: plain (soft) or the brand's green for the main action. */
function RoundButton({ icon, label, onPress, brand }: { icon: IconName; label: string; onPress: () => void; brand?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={({ pressed }) => [{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
        backgroundColor: brand ? p.brand : p.fill, opacity: pressed ? 0.75 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] },
        ]}>
      <Icon name={icon} size={20} strokeWidth={brand ? 2.2 : 1.75} color={brand ? p.onBrand : p.ink} />
    </Pressable>
  );
}

/** The search field the way a phone draws it: a soft filled pill, no outline until it is in use. */
function SearchPill({ value, onChange, placeholder, inputRef, onFocus, onBlur, onBack }: { value: string; onChange: (v: string) => void; placeholder: string; inputRef?: React.Ref<ComponentRef<typeof TextInput>>; onFocus?: () => void; onBlur?: () => void;
  /** Android, while searching: the search's own ← (WhatsApp for Android puts it where the magnifier was). */ onBack?: () => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: ios ? space.sm : 16, height: ios ? 40 : 48, paddingHorizontal: ios ? space.md : space.lg, borderRadius: ios ? 12 : 24,
      backgroundColor: p.fill }}>
      {onBack ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10}>
          <Icon name="arrow-back" size={20} color={p.ink} />
        </Pressable>
      ) : <Icon name="search" size={ios ? 18 : 22} color={p.muted} strokeWidth={ios ? undefined : 2.2} />}
      <TextInput ref={inputRef} onFocus={onFocus} onBlur={onBlur} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={p.muted} returnKeyType="search" autoCorrect={false}
        accessibilityLabel={placeholder}
        style={{ flex: 1, height: '100%', paddingVertical: 0, fontSize: 17, color: p.ink, ...font.regular, textAlign: isRtl ? 'right' : 'left' }} />
      {!!value && (
        <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={t.clearSearch} hitSlop={8}
          style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: p.muted + '55' }}>
          <Icon name="x" size={13} color={p.card} />
        </Pressable>
      )}
    </View>
  );
}
