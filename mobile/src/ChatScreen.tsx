import { router } from 'expo-router';
import { textScale, usePrefs } from './prefs';
import { alignOwn } from './textDir';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import Reanimated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { GrowIn } from './GrowIn';
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { AppState, ActivityIndicator, Animated, BackHandler, FlatList, I18nManager, Keyboard, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { setActiveChat } from '../modules/tamtim-push';
import { Text, TextInput } from './Text';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, avatarSource, type Chat, type CircleDetail, type Me, type Msg, mediaSource } from './api';
import { Bubble, DayDivider, hhmm, SystemNote, toDate } from './Bubble';
import { MessageBanner } from './MessageBanner';
import { setVoiceOrder } from './Voice';
import { ForwardSheet, forwardable, InfoSheet, MessageActions } from './MessageActions';
import { TodayBanner } from './CircleExtras';
import { AttachPanel, PickedTray, pickedBox, usePick, type Picked, type UploadState } from './Attach';
import { takeHandoff } from './nav';
import { discard as discardUpload, handOver, onUploaded, retry as retryUpload, sentPictures, useUploads } from './uploads';
import { PollComposer } from './Poll';
import { SharePanel } from './Stickers';
import { gifFile } from './media';
import { dropWaiting, JOINING, onWaiting, queueEncrypted, retryWaiting, waitingIn } from './encQueue';
import { ContactSheet, LinkCard, LocationSheet, previewsOn, useLinkPreview } from './Cards';
import { LockGate, useChatLock, useLockFlow } from './ChatLockUi';
import { chatLock } from './chatLock';
import { firstLink } from '../../core/links';
import { beginShare } from './livelocation';
import { Recorder, readVoiceDraft, type VoiceDraft } from './Recorder';
import { Archive } from './Archive';
import { ChatInfo, clearChatAsk, exportChatNow, infoTitle, type InfoPage } from './ChatInfo';
import { live } from './live';
import { E2eeError, NetError, e2eeProblem, getE2ee, keptReader, onChatChange, openDirect, useE2ee } from './e2ee';
import { hideLocked } from '../../core/e2ee-device/view';
import { askConfirm } from './feedback';
import { toast } from './feedback';
import { clearChatNotifications } from './push';
import { typingLabel, useTyping } from './typing';
import { getSending } from './sending';
import { RequestBar } from './Requests';
import { Wallpaper } from './Wallpaper';
import { Viewer, type ViewerItem } from './Viewer';
import { VideoPlayer } from './VideoPlayer';
import { mentionQuery, mentionedIds, pickMention } from '../../core/mentions';
import { plainText } from '../../core/format';
import { Storage } from 'expo-sqlite/kv-store';
import { ChatSecuritySheet, NoticeLine, useNotices } from './Security';
import { alignStart, cardWord, iso, systemText, t, locale, ltr, lang, isRtl, num, countText } from './i18n';
import { usePresence } from './presence';
import { lastSeenText } from '../../core/lastseen';
import { Icon } from './icons';
import { Avatar, Button, DropMenu, IconButton, Muted, Sheet, Txt, SheetRow } from './ui';
import { dur, elevation, font, radius, space, useIsDark, usePalette, type Palette, NATIVE_DRIVER } from './theme';
import { CallNote, callNotice, callsAvailable, startVoiceCall } from './calls';
import { joinGroupCall, startGroupCall, useGroupCallIn } from './groupCalls';

type Tab = 'chat' | 'archive' | 'settings';

// The last page seen of each chat, kept for this session: reopening a chat paints at once
// and is then brought up to date (the web does the same).
const pageCache = new Map<number, Msg[]>();
/** Encrypted chats read this session, in memory only (never stored): opening one again is instant. Cleared with the app. */
const encCache = new Map<number, Msg[]>();
// The latest messages of plain chats, kept on the phone so a chat opened with no connection still shows them (T31), as the
// chat list does. Never encrypted chats: their words would then sit decrypted in ordinary storage. Cleared on sign-out.
const SAVED_KEY = 'thekra.msgs';
type Saved = Array<[number, Msg[]]>;   // oldest first; a list, not an object, so the order is kept (number keys sort themselves)
const savedChats = async (): Promise<Saved> => { try { const x = await Storage.getItem(SAVED_KEY); const v = x ? JSON.parse(x) : []; return Array.isArray(v) ? v : []; } catch { return []; } };
/** What the phone kept of a plain chat, read at once (no wait), so a chat opens with its messages already there. */
const savedNow = (id: number): Msg[] | undefined => {
  try { const x = Storage.getItemSync(SAVED_KEY); const v = x ? JSON.parse(x) : []; return Array.isArray(v) ? (v as Saved).find(([c]) => c === id)?.[1] : undefined; } catch { return undefined; }
};
/** Signing out: nothing read under one account stays in memory for the next. */
export function clearChatCaches(): void { pageCache.clear(); encCache.clear(); }
/** Fetch a plain chat's messages ahead of opening it (the chat list does this for its first chats): then it opens instantly. */
export async function prefetchChat(id: number): Promise<void> {
  if (pageCache.has(id)) return;
  try {
    const rows = await api<Msg[]>(`/circles/${id}/messages`);
    // Old encrypted messages (encryption switched off since): read now from what this phone kept, so the chat opens with
    // them in place (it used to open empty and fill a moment later). Never kept raw, nor copied to plain storage.
    if (rows.some(r => (r as Msg & { encKind?: string }).encKind)) {
      const kept = keptReader();
      if (kept && !encCache.has(id)) encCache.set(id, hideLocked((await kept.decryptRows(id, rows as never, { offline: true })) as unknown as Msg[]));
      return;
    }
    pageCache.set(id, rows); void saveChat(id, rows);
  } catch { /* opened normally later */ }
}
/** Old encrypted rows (encryption switched off since) are never drawn raw: an empty bubble is all they would be. */
const withoutLocked = (list: Msg[] | undefined): Msg[] | undefined => list?.filter(m => !(m as Msg & { encKind?: string }).encKind);
async function saveChat(id: number, rows: Msg[]) {
  const keep = (await savedChats()).filter(([c]) => c !== id).slice(-29);   // the 30 most recently opened chats
  await Storage.setItem(SAVED_KEY, JSON.stringify([...keep, [id, rows.slice(-60)]])).catch(() => {});
}
const detailCache = new Map<number, CircleDetail>();

/** What an encryption mistake says to the person (the web's wording). */
function encFail(err: unknown): string {
  const code = err instanceof E2eeError || err instanceof NetError ? err.code : 'generic';
  if (code === 'untrusted_commit' || code === 'bad_commit') return t.encStuck;
  if (code === 'not_member') return t.encNotMember;
  if (['not_ready', 'no_key_packages', 'send_failed', 'device_gone', 'device_unconfirmed'].includes(code)) return t.encNotReady;
  return t.failed;
}
/** A message's client id: random, from the phone's secure source (Hermes has no crypto.randomUUID). */
const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

/** A function that keeps one identity for the screen's life and always runs the latest version of `fn`. */
function useSteady<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

export function ChatScreen({ chat, me, onBack, onSealed, onOpenChat, focusId }: { chat: Chat; me: Me; onBack: () => void; onSealed?: (circleId: number) => void; onOpenChat?: (c: Chat) => void;
  /** Open at this message (a reminder or a notification pointed at it). */ focusId?: number }) {
  const p = usePalette();
  const dark = useIsDark();
  const inset = useSafeAreaInsets();
  // The box rides on the keyboard frame by frame (react-native-keyboard-controller); while the keyboard is up it covers the
  // home indicator / navigation bar, so the room kept for them shrinks away in step with it.
  const kb = useReanimatedKeyboardAnimation();
  // Android: the box floats a little above the navigation bar, as in WhatsApp for Android.
  const restPad = Platform.OS === 'android' ? inset.bottom + 6 : Math.max(inset.bottom, space.sm);
  // Shrink only by what the keyboard really covers: a floating keyboard bar (Android) covers nothing, so the room stays.
  // With a panel open under the box (attach, stickers) the box sits right on it. Part of the same animated style: swapping the
  // animated style for a plain one left the last animated padding in place, and a gap the height of the navigation bar
  // opened between the box and the attach sheet.
  const panelPad = useSharedValue(0);
  const barPad = useAnimatedStyle(() => ({ paddingBottom: panelPad.value > 0 ? panelPad.value : Math.max(space.sm, restPad - Math.abs(kb.height.value)) }));
  useEffect(() => {
    // Keep the newest message in sight when the keyboard opens.
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => {
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 80);
    });
    return () => show.remove();
  }, []);
  const s = useMemo(() => styles(p), [p]);
  const [detail, setDetail] = useState<CircleDetail | null>(() => detailCache.get(chat.id) ?? null);
  // An encrypted chat is decrypted on this phone, and nothing readable from it is cached outside the engine's sealed store.
  const enc = !!chat.encrypted;
  const { e2ee } = useE2ee();
  const removed = !e2ee && e2eeProblem() === 'device_revoked';
  const [encState, setEncState] = useState<'ok' | 'stuck' | 'waiting' | 'not_member'>('ok');
  const [security, setSecurity] = useState(false);
  const [infoFor, setInfoFor] = useState<Msg | null>(null);
  const [viewing, setViewing] = useState(-1);
  const [playing, setPlaying] = useState<import('./api').Attachment | null>(null);
  // Photos and files on their way (encrypting and uploading can take a while): shown as a sending bubble.
  const [uploading, setUploading] = useState<UploadState | null>(null);
  const [isRequest, setIsRequest] = useState(!!chat.request);
  const [options, setOptions] = useState(false);
  // Choosing several messages (the web's "select messages"): null = off; a Set (even empty) = on.
  const [chosen, setChosen] = useState<Set<number> | null>(null);
  const toggleChosen = (m: Msg) => setChosen(cur => { const n = new Set(cur ?? []); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; });
  // What waits in the outbox for this chat, redrawn whenever the sender moves something.
  const [outboxTick, setOutboxTick] = useState(0);
  const typersOf = useTyping(me.id);
  const lastTypingSent = useRef(0);
  // Hear this chat live even if it was created after the socket opened (the server checks membership).
  useEffect(() => { live.join([chat.id]); const off = live.on(f => { if (f.t === 'open') live.join([chat.id]); }); return off; }, [chat.id]);
  // Android: opening the chat takes its notifications away, and none is shown for it while it is on screen (WhatsApp's way).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    clearChatNotifications(chat.id);
    setActiveChat(chat.id);
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') { clearChatNotifications(chat.id); setActiveChat(chat.id); } else setActiveChat(0);
    });
    return () => { sub.remove(); setActiveChat(0); };
  }, [chat.id]);
  /** The box changed: "typing…" to the others, at most one frame every 2.5 s (the web's rule). */
  const typed = (v: string) => {
    setText(v);
    if (v && Date.now() - lastTypingSent.current > 2500) { lastTypingSent.current = Date.now(); live.send({ t: 'typing', circle: chat.id, on: true, kind: 'text' }); }
  };
  /**
   * A name tapped inside a message (plan §11). It opens the one-to-one chat with that person, as the web does.
   * Yourself does nothing, and the person is reached by their id, which /api/direct accepts for someone you
   * share a group with — which, inside a group, is exactly who can be mentioned.
   */
  const openMentioned = useCallback((userId: number) => {
    if (userId === me.id) return;
    void (async () => {
      try {
        const { id } = await openDirect({ userId });
        const row = (await api<Chat[]>('/circles').catch(() => [])).find(x => x.id === id);
        if (row) onOpenChat?.(row);
      } catch { /* not someone this person may open a chat with */ }
    })();
  }, [me.id, onOpenChat]);
  const notices = useNotices(chat.id, enc);
  const encDraft = useRef<{ body: string; reply: number | null; cid: string } | null>(null);
  // Opened with what the phone already has: this session's copy, else (plain chats) the copy kept on the phone. The server's
  // answer then replaces it quietly. Nothing to show yet only for an encrypted chat not read since the app started.
  // A copy saved before encryption was switched off may hold old encrypted rows: they are left out until the chat has read them.
  // Old encrypted messages already read this session (on opening, or ahead by the chat list) come from encCache; a kept copy
  // that still holds unread encrypted rows shows the loading bubbles, not an empty chat, until they are read.
  const [msgs, setMsgs] = useState<Msg[]>(() => (enc ? encCache.get(chat.id) : encCache.get(chat.id) ?? withoutLocked(pageCache.get(chat.id) ?? savedNow(chat.id))) ?? []);
  const [loaded, setLoaded] = useState(() => {
    if (enc || encCache.has(chat.id)) return encCache.has(chat.id);
    const copy = pageCache.get(chat.id) ?? savedNow(chat.id);
    return !!copy?.length && !copy.some(m => (m as Msg & { encKind?: string }).encKind);
  });
  const draftKey = `tamtim_draft_${me.id}_${chat.id}`;
  const [text, setText] = useState(() => { if (enc) return ''; try { return Storage.getItemSync(draftKey) ?? ''; } catch { return ''; } });
  // Where the caret is, for @mentions; `place` moves it once after a name is picked in.
  const [caret, setCaret] = useState(0);
  const [place, setPlace] = useState<{ start: number; end: number } | undefined>(undefined);
  const [acting, setActing] = useState<Msg | null>(null);   // the message a long press opened
  const [actingAt, setActingAt] = useState<{ y: number; h: number } | null>(null);   // where it is on screen (Android)
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  // Choosing Reply or Edit puts the cursor in the box with the keyboard up, as every messenger does. The short wait
  // lets the menu's sheet finish closing first (Android will not raise the keyboard for a field under a closing modal).
  const prefsNow = usePrefs();
  // The header follows the chosen text size too (QA #39), a little less than the bubbles so a long name still fits.
  const hk = Math.min(textScale(prefsNow.textSize), 1.2);
  const composer = useRef<ComponentRef<typeof TextInput>>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  // Reply and Edit open the keyboard, as in WhatsApp (QA #19): after the menu has gone, so its closing does not take the focus back.
  useEffect(() => {
    if (!replyTo && !editing) return;
    const tm = setTimeout(() => composer.current?.focus(), 320);
    return () => clearTimeout(tm);
  }, [replyTo?.id, editing?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The message menu takes the box's focus away first: Android hands focus back to the last focused field when a sheet
  // closes, and with it the keyboard, so every React / Copy / Pin / Select raised the keyboard by itself. Reply and Edit
  // still bring it up, on purpose, through the effect below.
  // With the keyboard up the chat moves as it goes down, so the place measured is no longer right: the menu centres it instead.
  const openActions = (m: Msg, at?: { y: number; h: number }) => { setActingAt(at && !Keyboard.isVisible() ? at : null); composer.current?.blur(); Keyboard.dismiss(); setActing(m); };
  useEffect(() => {
    if (!replyTo && !editing) return;
    const id = setTimeout(() => composer.current?.focus(), 350);
    return () => clearTimeout(id);
  }, [replyTo, editing]);
  // A draft is kept per chat as it is typed (plain chats only), and cleared when it is sent.
  useEffect(() => {
    if (enc) return;
    const id = setTimeout(() => { try { if (text.trim() && !editing) Storage.setItemSync(draftKey, text); else Storage.removeItemSync(draftKey); } catch { /* no draft, the chat still works */ } }, 400);
    return () => clearTimeout(id);
  }, [text, editing, enc, draftKey]);
  const [sharing, setSharing] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  useEffect(() => { panelPad.value = attachOpen ? (ios ? space.sm : 4) : sharing ? space.sm : 0; }, [attachOpen, sharing, ios]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The panel takes the keyboard's place, and the keyboard takes it back.
  const toggleAttach = () => { if (attachOpen) { setAttachOpen(false); composer.current?.focus(); } else { composer.current?.blur(); Keyboard.dismiss(); setSharing(false); setAttachOpen(true); } };
  const openStickers = () => { if (sharing) { setSharing(false); composer.current?.focus(); return; } composer.current?.blur(); Keyboard.dismiss(); setAttachOpen(false); setSharing(true); };
  const pickFrom = usePick(items => { setAttachOpen(false); setPicked(items); });
  // Photos taken from the chat list's camera, for this chat: straight to the send screen, once the chat has drawn.
  useEffect(() => {
    const brought = takeHandoff<Picked>(chat.id);
    if (!brought?.length) return;
    const tm = setTimeout(() => setPicked(brought), 400);
    return () => clearTimeout(tm);
  }, [chat.id]);
  // Android's back key closes the panel before it leaves the chat.
  useEffect(() => {
    if (!attachOpen && !sharing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setAttachOpen(false); setSharing(false); return true; });
    return () => sub.remove();
  }, [attachOpen, sharing]);
  // Picked photos live in a box the preview listens to, so picking one does not redraw the whole chat (see pickedBox).
  const [picked] = useState(pickedBox);
  const setPicked = picked.set;
  const [polling, setPolling] = useState(false);
  // Chat lock: the gate before locking (or before showing a locked chat that is not open on this phone).
  const { unlocked: unlockedNow } = useChatLock();
  const [gate, setGate] = useState<null | 'lock' | 'open'>(null);
  const lockedHere = !!(detail?.locked ?? chat.locked);
  // The chat locked again while it was on screen (the app went to the background, or came back after a while): Face ID /
  // the PIN is asked straight away, as WhatsApp does; giving up goes back to the list.
  const hidden = lockedHere && !unlockedNow;
  useEffect(() => { if (hidden) { Keyboard.dismiss(); setGate(g => g ?? 'open'); } }, [hidden]);
  async function setLocked(lock: boolean, quiet = false) {
    try { await api(`/circles/${chat.id}/prefs`, { method: 'PATCH', body: { locked: lock } }); await loadDetail(); if (!quiet) toast(lock ? t.priv.lockChat : t.priv.unlockChat); }
    catch { toast(t.failed); }
  }
  // Locking from chat info: what it does, then Face ID / the PIN, then "This chat is locked" (that alert says it, so no toast).
  const lockFlow = useLockFlow<true>(() => setLocked(true, true));
  const [placing, setPlacing] = useState(false);   // the location sheet
  const [carding, setCarding] = useState(false);   // the contact sheet
  // A recording left unsent in this chat comes back, ready to listen to and send or delete (the web's voice drafts).
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft | null>(() => readVoiceDraft(chat.id));
  const [recording, setRecording] = useState(() => !!readVoiceDraft(chat.id));
  // While a voice note is being recorded the others see "recording audio…": a frame every 2.5 s, and "stopped"
  // the moment it ends or is cancelled. The web has always done this (CircleView.tsx); the phone now does too.
  useEffect(() => {
    if (!recording) return;
    const tell = () => live.send({ t: 'typing', circle: chat.id, on: true, kind: 'voice' });
    tell();
    const i = setInterval(tell, 2500);
    return () => { clearInterval(i); live.send({ t: 'typing', circle: chat.id, on: false, kind: 'voice' }); };
  }, [recording, chat.id]);
  // Hold to record (the web's gesture): while the mic is held the recorder only listens; letting go sends, sliding toward the
  // middle cancels, sliding up locks it (then it is the same as a tap). `end` carries the finger's decision to the recorder.
  const [holding, setHolding] = useState(false);
  const [recEnd, setRecEnd] = useState<{ kind: 'send' | 'cancel'; n: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Msg[]>([]);
  // Android, as WhatsApp: searching turns the header into the search box, and the words found are marked in the chat itself
  // (∧ ∨ go from one to the next) instead of a list of results under it. `found` is what was searched for once asked.
  const [found, setFound] = useState('');
  const [hit, setHit] = useState(0);
  const [looking, setLooking] = useState(false);   // a search is on its way: no "nothing matches" yet
  const [failed, setFailed] = useState(false);
  const [pins, setPins] = useState<Msg[]>([]);
  const [pinIdx, setPinIdx] = useState(0);
  const [forwarding, setForwarding] = useState<Msg | Msg[] | null>(null);
  // Opening a chat takes its notifications off the lock screen, as WhatsApp does (the icon is set once it is read).
  useEffect(() => { void clearChatNotifications(chat.id); }, [chat.id]);
  const [starredOnly, setStarredOnly] = useState(false);   // the search panel's "Starred" view
  // Scrolled up into the past: a round "jump to the latest" button, as on the web.
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [page, setPage] = useState<InfoPage>(chat.openInvite ? 'invite' : 'home');
  // Android: scrolled past the big picture on the info page, the bar shows the small one and the name (WhatsApp).
  const [infoPast, setInfoPast] = useState(false);
  const [tab, setTab] = useState<Tab>(chat.openInvite || chat.openInfo ? 'settings' : chat.openArchive ? 'archive' : 'chat');
  useEffect(() => setInfoPast(false), [tab, page]);
  const list = useRef<FlatList<Msg>>(null);
  // A gallery photo's "Event" badge: the memory the archive opens on.
  const [focusMemory, setFocusMemory] = useState<number | null>(null);
  const sending = useRef(false);
  const lastId = useRef(0);
  const tapAt = useRef<{ y: number; at: number } | null>(null);

  /** The pinned messages, newest first, as the web loads them. */
  const loadPins = useCallback(() => api<Msg[]>(`/circles/${chat.id}/pins`).then(l => { setPins(l); setPinIdx(0); }).catch(() => {}), [chat.id]);
  useEffect(() => { void loadPins(); }, [loadPins]);
  // Your stars in this chat, as ids (the web's starredIds): the message list itself carries no star, so the bubbles,
  // the menu's Star/Unstar and the selection bar's Star/Unstar all read this set.
  const [starredIds, setStarredIds] = useState<Set<number>>(new Set());
  const loadStars = useCallback(() => api<Array<{ id: number }>>(`/circles/${chat.id}/starred`).then(r => setStarredIds(new Set(r.map(x => x.id)))).catch(() => {}), [chat.id]);
  useEffect(() => { void loadStars(); }, [loadStars]);
  // Roles and members change without a live event (a transfer, a promotion on another phone):
  // opening Settings always shows the circle as it is now.
  // Back goes to exactly where the person was before: the screen keeps the places it showed (the chat, the info page and
  // each page under it, the archive), and Back returns to the one before, leaving the screen when there is none. Opened
  // from the Family tab on the archive or the info page, Back goes straight back there (it used to land in the chat).
  // Going on to a place already behind (the chat again, from the info page's Search) returns to it rather than piling up.
  const placeOf = (tb: Tab, pg: InfoPage) => (tb === 'settings' ? `settings:${pg}` : tb);
  const trail = useRef<string[]>([]);
  const here = useRef(placeOf(tab, page));
  const stepping = useRef(false);
  useEffect(() => {
    const now = placeOf(tab, page);
    if (now === here.current) return;
    if (stepping.current) stepping.current = false;
    else { const at = trail.current.lastIndexOf(now); if (at >= 0) trail.current = trail.current.slice(0, at); else trail.current.push(here.current); }
    here.current = now;
  }, [tab, page]);   // eslint-disable-line react-hooks/exhaustive-deps
  const backOne = () => {
    const prev = trail.current.pop();
    if (prev === undefined) { onBack(); return; }
    stepping.current = true;
    const [tb, pg] = prev.split(':') as [Tab, InfoPage | undefined];
    if (pg) setPage(pg);
    setTab(tb);
  };
  const openInfo = (to: InfoPage = 'home') => { setOptions(false); setPage(to); setTab('settings'); };
  useEffect(() => { if (tab === 'settings') void loadDetail(); }, [tab]);
  // Android's back button / gesture: one place back, as the arrow at the top does (on the chat with nothing behind it,
  // the system's own back leaves the screen).
  useEffect(() => {
    if (tab === 'chat' && !trail.current.length) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { backOne(); return true; });
    return () => sub.remove();
  }, [tab, page]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Asked every few seconds without the live connection: an answer the same as the last one changes nothing, so the whole
  // screen is not drawn again for it (on the Oppo each needless redraw held everything up for half a second).
  const lastDetail = useRef('');
  const loadDetail = useCallback(() => api<CircleDetail>(`/circles/${chat.id}`).then(d => {
    const sig = JSON.stringify(d);
    if (sig === lastDetail.current) return;
    lastDetail.current = sig;
    detailCache.set(chat.id, d); setDetail(d);
  }).catch(() => {}), [chat.id]);

  /** Everything from the start: a reaction, an edit or a delete changes a message already on screen. */
  const fromServer = useRef(false);   // the chat has had the server's answer once (not only the copy kept on the phone)
  const lastRows = useRef('');
  const reload = useCallback(async () => {
    try {
      const rows = await api<Msg[]>(`/circles/${chat.id}/messages`);
      if (enc && !e2ee) return;   // the engine is still opening: the skeleton stays until it can decrypt
      // An ordinary chat whose messages came back exactly as last time: nothing to draw, save or mark read again (the
      // poll asks every 8 seconds, and redrawing every message each time held the Oppo up for over half a second).
      const sig = enc ? '' : JSON.stringify(rows);
      if (sig && sig === lastRows.current) { setFailed(false); return; }
      // Encryption switched off: the chat is ordinary now, and what was sent while it was encrypted is read from what this phone kept.
      const kept = !enc && (rows as Array<Msg & { encKind?: string }>).some(r => r.encKind || (r.replyTo && !r.replyTo.deleted && !r.replyTo.text)) ? keptReader() : null;
      const read = enc ? (await e2ee!.decryptRows(chat.id, rows as never)) as unknown as Msg[]
        : kept ? ((await kept.decryptRows(chat.id, rows as never, { offline: true })) as unknown as Msg[]).map(m => (m.encrypted && m.poll ? { ...m, poll: { ...m.poll, closed: true } } : m))   // an old encrypted poll can no longer take votes
        : (rows as Array<Msg & { encKind?: string }>).filter(r => !r.encKind || (r.encKind !== 'ctl' && r.encKind !== 'edit')).map(r => (r.encKind ? { ...r, undecryptable: true } as Msg : r));
      // Encryption switched off: old encrypted messages this phone never had are not shown at all.
      const all = enc ? read : hideLocked(read);
      fromServer.current = true;
      lastRows.current = sig;
      setMsgs(all); if (!enc && !kept) { pageCache.set(chat.id, all); void saveChat(chat.id, all); } else encCache.set(chat.id, all);   // read from the sealed store: never copied to plain storage
      lastId.current = all.length ? Math.max(...all.map(m => m.id)) : 0;
      setFailed(false);
      // Read up to the newest message the SERVER sent, not only the shown ones: old encrypted messages this phone cannot
      // read are hidden, and counting only what is shown left the unread badge on such a chat for ever.
      const top = Math.max(0, ...(rows as Msg[]).map(m => m.seq ?? 0), ...all.map(m => m.seq ?? 0));
      if (top) api<{ unread?: number }>(`/circles/${chat.id}/read`, { body: { seq: top } }).then(r => clearChatNotifications(chat.id, r?.unread)).catch(() => {});
    } catch {
      setFailed(true);
      if (!enc) { const saved = withoutLocked((await savedChats()).find(([c]) => c === chat.id)?.[1]); if (saved?.length) setMsgs(m => (m.length ? m : saved)); }
    }
    finally { if (!enc || e2ee) setLoaded(true); }
  }, [chat.id, enc, e2ee]);

  // The engine's view of this chat (paused, waiting for keys, not yet a member), and a reload whenever it learns something about it.
  useEffect(() => {
    if (!enc || !e2ee) return;
    let on = true;
    const look = () => { e2ee.status(chat.id).then(s => { if (on) setEncState(s); }).catch(() => {}); };
    look();
    const off = onChatChange(c => { if (c === chat.id || c === null) { look(); void reload(); } });
    return () => { on = false; off(); };
  }, [enc, e2ee, chat.id, reload]);

  useEffect(() => {
    loadDetail(); reload();
    // Live: a new or changed message, a receipt, or a reconnect brings the screen up to date; the poll is only the safety net.
    const off = live.on(f => {
      if (f.t === 'open') { reload(); return; }
      if (f.circle !== chat.id) return;
      // The group itself changed (name, photo, rules, members) or someone asks to join: its details again, as on the web.
      if (f.t === 'circle' || f.t === 'join_requests') { loadDetail(); return; }
      if (f.t === 'receipt') loadDetail(); else { reload(); void loadPins(); }
    });
    // Without the live connection (tamtim.com's host refuses it) no receipt arrives by itself: the members' "delivered /
    // read up to here" marks are fetched with the messages, or the ticks stayed grey while the chat was open.
    // The marks are small and checked often; the messages (which an encrypted chat decrypts) a little less.
    const id = setInterval(() => { if (!live.connected) reload(); }, 8000);
    const slow = setInterval(() => { if (live.connected) reload(); }, 12000);
    const marks = setInterval(() => { if (!live.connected) loadDetail(); }, 4000);
    // Back in front: whatever happened meanwhile, at once.
    const app = AppState.addEventListener('change', st => { if (st === 'active') { reload(); loadDetail(); } });
    return () => { off(); clearInterval(id); clearInterval(slow); clearInterval(marks); app.remove(); };
  }, [reload, loadDetail, loadPins, chat.id]);

  // Search inside the chat, as the web's search panel does.
  useEffect(() => {
    // An encrypted chat: the starred list comes back as ciphertext and is decrypted here; search runs over this phone's
    // own decrypted copy (the server cannot search what it cannot read), as on the web.
    if (searching && starredOnly) { setLooking(true); api<Msg[]>(`/circles/${chat.id}/starred`).then(r => (enc && e2ee ? e2ee.decryptRows(chat.id, r as never) as unknown as Promise<Msg[]> : r)).then(setResults).catch(() => setResults([])).finally(() => setLooking(false)); return; }
    if (!searching || !query.trim()) { setResults([]); setLooking(false); return; }
    setLooking(true);
    let gone = false;
    const h = setTimeout(() => (enc && e2ee ? e2ee.search(chat.id, query.trim()) as unknown as Promise<Msg[]> : api<Msg[]>(`/circles/${chat.id}/search?q=${encodeURIComponent(query.trim())}`))
      .then(r => { if (!gone) setResults(r); }).catch(() => { if (!gone) setResults([]); })
      .finally(() => { if (!gone) setLooking(false); }), 250);
    return () => { gone = true; clearTimeout(h); };
  }, [query, searching, starredOnly, chat.id, enc, e2ee]);

  useEffect(() => {
    const s = getSending();
    if (!s || enc) return;
    return s.sender.subscribe(e => {
      if (e.circle !== undefined && e.circle !== chat.id) return;
      if (e.type === 'sent') {
        // Sent: its bubble stays, now with a tick, until the reloaded chat holds the real message (no gap: the list never
        // drops it and jumps down, then gets it back and jumps up again).
        const item = e.cid ? outboxSeen.current.get(e.cid) : undefined;
        if (e.cid && item) { sentHold.current.set(e.cid, { ...item, topId: lastId.current, until: Date.now() + 20_000 }); }
        void reload();
      }
      if (e.type === 'failed') toast(t.failed);
      setOutboxTick(n => n + 1);
    });
  }, [enc, chat.id, reload]);
  // An encrypted message waiting for this phone to join the chat: redrawn as it waits, and the chat reloaded once it went.
  useEffect(() => {
    if (!enc) return;
    return onWaiting(c => { if (c !== chat.id) return; setOutboxTick(n => n + 1); void reload(); });
  }, [enc, chat.id, reload]);
  // Once the chat holds the real message, the waiting copy is let go.
  useEffect(() => {
    if (!enc) return;
    for (const w of waitingIn(chat.id)) if (w.sentId && msgs.some(m => m.id === w.sentId)) dropWaiting(w.cid);
  }, [enc, chat.id, msgs]);
  // The real message keeps the list key of its sending bubble, so the list swaps it in place instead of redrawing the row.
  const keyOfSent = useRef(new Map<number, string>());
  const outboxSeen = useRef(new Map<string, { body: string; replyTo: number | null; at: number }>());
  const sentHold = useRef(new Map<string, { body: string; replyTo: number | null; at: number; topId: number; until: number }>());
  const waiting = useMemo<Msg[]>(() => {
    // A sent one stays, as sent, until the chat has its real message; then only the real one is shown (no gap, no double).
    if (enc) return waitingIn(chat.id).filter(w => !(w.sentId && msgs.some(m => m.id === w.sentId))).map((w, n) => ({
      id: -(n + 1), cid: w.cid, userId: me.id, author: me.name, kind: 'text' as const, body: w.body, deleted: 0,
      createdAt: new Date(w.at).toISOString(), replyToId: w.replyTo, pending: !w.failed && !w.sentId, failed: w.failed ? 'send' : undefined,
      ...(w.card ? { card: w.card } : {}),
      ...(w.shown ? { attachments: w.shown.map((f, i) => ({ id: -3000 - n * 10 - i, kind: f.kind, name: f.name, w: f.w ?? null, h: f.h ?? null, thumb: null, localUri: f.uri })) } : {}),
    }) as Msg);
    const s = getSending();
    if (!s) return [];
    const items = s.box.list(chat.id);
    for (const i of items) outboxSeen.current.set(i.cid, { body: i.body, replyTo: i.replyTo, at: i.at });
    // A sent one is let go once the chat has my message with its words, newer than what the chat held when it went; the
    // real message takes over its list key, so the row is updated in place.
    const held: Msg[] = [];
    for (const [cid, h] of sentHold.current) {
      const real = msgs.find(m => m.userId === me.id && m.id > h.topId && m.body === h.body.trim() && !keyOfSent.current.has(m.id));
      if (real) { keyOfSent.current.set(real.id, cid); sentHold.current.delete(cid); outboxSeen.current.delete(cid); continue; }
      if (Date.now() > h.until) { sentHold.current.delete(cid); continue; }
      held.push({ id: -(500 + held.length), cid, userId: me.id, author: me.name, kind: 'text' as const, body: h.body, deleted: 0,
        createdAt: new Date(h.at).toISOString(), replyToId: h.replyTo } as Msg);
    }
    return [...held, ...items.map((i, n) => ({
      id: -(n + 1), cid: i.cid, userId: me.id, author: me.name, kind: 'text' as const, body: i.body, deleted: 0,
      createdAt: new Date(i.at).toISOString(), replyToId: i.replyTo, pending: !i.failed, failed: i.failed,
    }))];
  }, [enc, chat.id, me.id, me.name, outboxTick, msgs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const uploadingMsg = useMemo<Msg | null>(() => uploading && {
    id: -1000, cid: uploading.cid ?? 'uploading', userId: me.id, author: me.name, kind: 'text', body: uploading.caption, deleted: 0, createdAt: new Date().toISOString(),
    pending: !uploading.failed, failed: uploading.failed ? 'upload' : undefined,
    attachments: uploading.items.map((x, i) => ({ id: -1000 - i, kind: x.isFile ? 'file' : x.isVideo ? 'video' : 'image', name: x.name, w: x.w ?? null, h: x.h ?? null, thumb: null, localUri: x.isFile ? undefined : x.uri })),
  }, [uploading, me.id, me.name]);
  // Deleted messages stay in place as a note ("This message was deleted"), as on the web.
  // Photos, videos and files of a plain chat in the resumable outbox (uploads.ts): one sending bubble each, until the server has the message.
  const queued = useUploads(chat.id);
  // Stickers, contacts and places on their way in a plain chat (sendCard): shown at once, let go once the chat has the real one.
  const [cardsOut, setCardsOut] = useState<CardOut[]>([]);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => { if (cardsOut.some(o => o.sentId && msgs.some(m => m.id === o.sentId))) setCardsOut(l => l.filter(o => !(o.sentId && msgs.some(m => m.id === o.sentId)))); }, [msgs, cardsOut]);
  for (const o of cardsOut) if (o.sentId) keyOfSent.current.set(o.sentId, o.cid);
  const cardMsgs = useMemo<Msg[]>(() => cardsOut.filter(o => !(o.sentId && msgs.some(m => m.id === o.sentId))).map((o, k) => ({
    id: -5000 - k, cid: o.cid, userId: me.id, author: me.name, kind: 'text', body: '', deleted: 0, createdAt: new Date(o.at).toISOString(),
    card: o.card, replyToId: o.quote?.id ?? null,
    replyTo: o.quote ? { id: o.quote.id, author: o.quote.author, kind: o.quote.kind, deleted: !!o.quote.deleted, text: o.quote.body ?? '' } : null,
    pending: !o.sentId && !o.failed, failed: o.failed ? 'send' : undefined,
  }) as Msg), [cardsOut, msgs, me.id, me.name]);
  // A sent one is reloaded for, and its bubble stays until the real message is in the chat: no gap, no jump (QA #2).
  useEffect(() => onUploaded(c => { if (c === chat.id) void reload(); }), [chat.id, reload]);
  useEffect(() => { for (const { job } of queued) if (job.sentId && msgs.some(m => m.id === job.sentId)) handOver(job.cid); }, [queued, msgs]);
  for (const { job } of queued) if (job.sentId) keyOfSent.current.set(job.sentId, job.cid);
  // Each sending bubble's numbers come from its own job (not its place in the queue): when the one before it is sent and
  // leaves, the rest keep theirs, so their pictures are not rebuilt and do not flash grey.
  const queuedMsgs = useMemo<Msg[]>(() => queued.filter(({ job }) => !(job.sentId && msgs.some(m => m.id === job.sentId))).map(({ job }) => { const k = jobNumber(job.cid); return ({
    id: -2000 - k * 10, cid: job.cid, userId: me.id, author: me.name, kind: 'text', body: job.caption, deleted: 0, createdAt: new Date(job.at).toISOString(),
    pending: !job.failed && !job.sentId, failed: job.failed ? 'upload' : undefined,
    attachments: job.files.map((f, i) => ({ id: -2000 - k * 10 - i, kind: f.isFile ? 'file' : f.isVideo ? 'video' : 'image', name: f.name, w: f.w, h: f.h, thumb: null, localUri: f.isFile ? undefined : f.path })),
  }) as Msg; }), [queued, msgs, me.id, me.name]);
  const queuedState = (cid?: string) => { const q = cid ? queued.find(x => x.job.cid === cid) : undefined; return q && !q.job.sentId ? { progress: q.progress, waiting: q.waiting, failed: !!q.job.failed, cancel: () => { void discardUpload(q.job.cid); }, retry: () => retryUpload(q.job.cid) } : undefined; };
  // A disappearing message leaves the chat when its time comes (as WhatsApp's): the server wipes it within a minute and
  // marks it expired; until that arrives, one whose time has passed is already left out here.
  const shown = useMemo(() => [...msgs.filter(m => !m.expired && !(m.expiresAt && toDate(m.expiresAt).getTime() <= Date.now())).map(m => withLocalPictures(starredIds.has(m.id) !== !!m.starred ? { ...m, starred: starredIds.has(m.id) } : m)), ...waiting, ...(uploadingMsg && !queuedMsgs.some(q => q.cid === uploadingMsg.cid) ? [uploadingMsg] : []), ...queuedMsgs, ...cardMsgs], [msgs, waiting, uploadingMsg, queuedMsgs, cardMsgs, starredIds]);
  // The "N unread messages" line where the person stopped (the web's unreadMark). Fixed at the count the chat was opened with,
  // so it stays put while they read on; only other people's messages count, and with nothing older loaded there is no line.
  const openedUnread = useRef(chat.unread ?? 0);
  // Placed once, on the first load that holds the unread ones; a message arriving while the chat is open never moves it (QA #15).
  const unreadFixed = useRef<{ id: number; count: number } | null>(null);
  const unreadAt = useMemo(() => {
    if (unreadFixed.current) return unreadFixed.current;
    const n = openedUnread.current;
    if (!n) return { id: 0, count: 0 };
    const others = shown.filter(m => !m.pending && m.kind !== 'system' && m.userId !== me.id);
    const first = others[others.length - Math.min(n, others.length)];
    const at = first && shown.indexOf(first) > 0 ? { id: first.id, count: Math.min(n, others.length) } : { id: 0, count: 0 };
    if (at.id && fromServer.current) unreadFixed.current = at;
    return at;
  }, [shown, me.id]);
  // Newest first for the inverted list: it opens at the latest message with no jump from the top.
  const rev = useMemo(() => [...shown].reverse(), [shown]);
  // A new message slides up into place, as in WhatsApp, instead of appearing all at once: your own the moment you send it,
  // and other people's as they arrive. Not what was already there when the chat opened, not older pages loaded while
  // scrolling up, and not the server's copy that takes the place of your sending bubble (it keeps the bubble's key).
  const seenRows = useRef<Set<string> | null>(null);
  const rowKey = (m: Msg) => m.cid ?? keyOfSent.current.get(m.id) ?? String(m.id);
  if (!seenRows.current && loaded && rev.length) seenRows.current = new Set(rev.map(rowKey));
  // A row that slid in keeps its wrapper from then on: dropping it on the next draw would make React rebuild the whole bubble
  // (a photo flickering, a playing voice note stopping). The entering animation itself only ever plays once, when it mounts.
  const slid = useRef(new Set<string>());
  const slideIn = (m: Msg, index: number, row: React.ReactElement) => {
    const seen = seenRows.current, k = rowKey(m);
    // The room for it opens and the messages above glide up (GrowIn), as in WhatsApp.
    const wrap = () => <GrowIn>{row}</GrowIn>;
    if (slid.current.has(k)) return wrap();
    if (!seen || seen.has(k)) return row;
    seen.add(k);
    if (index > 2 || (!m.pending && m.userId === me.id)) return row;
    // The outbox's bubble taking over from the "preparing" one (Attach → uploads.ts) is the same photo: it does not slide in again.
    if (k.startsWith('u-') && seen.has('uploading')) return row;
    slid.current.add(k);
    return wrap();
  };
  // Each photo send has its own "preparing" bubble: once one has handed over to the outbox, the next one slides in again.
  useEffect(() => { if (!uploading) { seenRows.current?.delete('uploading'); slid.current.delete('uploading'); } }, [uploading]);
  // The order voice notes play on in (one ends, the next voice note right after it starts). A view-once note never plays on.
  useEffect(() => { setVoiceOrder(shown.map(m => ({ id: m.id, voice: m.kind === 'voice' && !m.viewOnce }))); }, [shown]);
  useEffect(() => () => setVoiceOrder([]), []);
  // A pinned message you deleted for yourself is not shown in the banner either.
  // In an encrypted chat the server's copy of a pin is ciphertext: show the message as this phone decrypted it.
  const visiblePins = useMemo(() => {
    const ps = loaded ? pins.filter(x => shown.some(m => m.id === x.id)) : enc ? [] : pins;
    return enc ? ps.map(x => shown.find(m => m.id === x.id) ?? x) : ps;
  }, [pins, shown, loaded, enc]);
  const members = detail?.members ?? [];
  const kind = detail?.kind ?? chat.kind;
  // A one-to-one chat: the other person, and whether you blocked them (the web's Block button).
  const other = kind === 'direct' ? detail?.members.find(m => m.id !== me.id) : undefined;
  // A group call going on in this group or family chat: WhatsApp's green "Join" bar under the header (TAM-09).
  const groupLive = useGroupCallIn(kind !== 'direct' && !isRequest ? chat.id : 0);
  const callGroup = () => { if (groupLive) void joinGroupCall(groupLive.id, chat.id, chat.name); else void startGroupCall(chat.id, chat.name); };
  const [blocked, setBlocked] = useState(false);
  // Online now, or when they were last seen (the server applies their privacy choice and blocks), under the name.
  // Asked again the moment a block ends (the server hides it across a block), not at the next minute's check.
  const presence = usePresence(other && !blocked ? [other.id] : []).get(other?.id ?? -1);
  const presenceLine = !other || blocked || !presence ? '' : presence.online ? t.online : presence.lastSeen ? lastSeenText(presence.lastSeen, new Date(), lang, t) : '';
  useEffect(() => {
    if (!other) return;
    api<Array<{ id: number }>>('/me/blocks').then(l => setBlocked(l.some(x => x.id === other.id))).catch(() => {});
  }, [other?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function setBlock(on: boolean) {
    if (!other) return;
    setBlocked(on);
    try { await api(`/users/${other.id}/block`, { body: { on } }); } catch { setBlocked(!on); }
  }
  const toggleBlock = () => (blocked ? void setBlock(false) : void askConfirm({ title: t.block, body: t.req.blockConfirm.replace('{name}', detail?.name ?? chat.name), ok: t.block, danger: true }).then(yes => { if (yes) void setBlock(true); }));

  // A group where only admins send: members see a notice instead of the message box.
  const adminsOnly = kind !== 'direct' && detail?.sendPolicy === 'admins' && detail.role !== 'owner' && detail.role !== 'admin';
  // A link being written gets its preview from the server (not while editing, and not in an encrypted chat, as on the web).
  const linkPreview = useLinkPreview(editing || enc ? null : firstLink(text), previewsOn(), chat.id);

  async function postCard(o: CardOut) {
    try {
      const r = await api<{ id: number }>(`/circles/${chat.id}/cards`, { body: { ...o.card, client_msg_id: o.cid, reply_to: o.quote?.id ?? null } });
      setCardsOut(l => l.map(x => (x.cid === o.cid ? { ...x, sentId: r.id, failed: false } : x)));
      void reload();
    } catch (e) {
      // No connection: it waits with its clock and tries again (the same id, so it is never stored twice). Refused: Retry.
      if (e instanceof ApiError && e.status === 0) { setTimeout(() => { if (mounted.current) void postCard(o); }, 4000); return; }
      setCardsOut(l => l.map(x => (x.cid === o.cid ? { ...x, failed: true } : x)));
    }
  }

  /** A sticker or a GIF: a card message (the server's /cards; in an encrypted chat, inside the encrypted message). */
  async function sendCard(card: { type: 'sticker'; pack: string; id: string } | { type: 'gif'; id: string } | { type: 'contact'; name: string; phones: string[] }
    | { type: 'location'; lat: number; lng: number; accuracy: number | null; label: string | null }) {
    const quote = replyTo;
    setReplyTo(null); setPlacing(false); setCarding(false);
    try {
      if (enc) {
        if (!e2ee) throw new E2eeError('not_ready');
        // A GIF goes as an encrypted picture: the server never sees who it went to.
        const gif = card.type === 'gif' ? await gifFile(card.id) : null;
        const cid = newCid();
        try {
          if (gif) await e2ee.sendMedia(chat.id, [gif], '', { cid, replyTo: quote?.id ?? null });
          else await e2ee.sendText(chat.id, '', { cid, replyTo: quote?.id ?? null, card: card as never });
        } catch (e) {
          // This phone is still joining the chat: the card or GIF waits with a clock, as a typed message does (encQueue.ts).
          if (!JOINING.has((e as { code?: string })?.code ?? '')) throw e;
          queueEncrypted(gif
            ? { cid, circle: chat.id, body: '', replyTo: quote?.id ?? null, mentions: [], files: [gif], shown: [{ kind: 'image', name: gif.name, w: gif.w, h: gif.h }] }
            : { cid, circle: chat.id, body: '', replyTo: quote?.id ?? null, mentions: [], card: card as Record<string, unknown> });
          setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
          return;
        }
      } else if (card.type !== 'gif') {
        // A sticker, contact or place in a plain chat: in the chat at once with its clock, then the real one in its place,
        // as WhatsApp does, instead of appearing only once the server has answered.
        const o: CardOut = { cid: newCid(), card, quote, at: Date.now() };
        setCardsOut(l => [...l, o]);
        setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
        void postCard(o);
        return;
      } else await api(`/circles/${chat.id}/cards`, { body: { ...card, client_msg_id: newCid(), reply_to: quote?.id ?? null } });
      await reload();
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
    } catch (e) { setReplyTo(quote); toast(enc ? encFail(e) : t.failed); }
  }

  /** Live location (not in encrypted chats): the card is sent, then this phone keeps it moving until it ends. */
  async function sendLive(fix: { lat: number; lng: number; accuracy: number }, minutes: number) {
    setPlacing(false);
    try {
      const r = await api<{ id: number }>(`/circles/${chat.id}/cards`, { body: { type: 'live', lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, minutes, client_msg_id: newCid() } });
      beginShare(r.id, chat.id, Date.now() + minutes * 60_000);
      await reload();
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
    } catch { toast(t.failed); }
  }

  async function send() {
    const body = text.trim();
    if (!body || sending.current) return;
    // An edit that changes nothing just closes: saving it would mark the message "edited" for everyone.
    if (editing && body === (editing.body ?? '').trim()) { setEditing(null); setText(''); return; }
    sending.current = true;
    const wasEditing = editing, wasReply = replyTo;
    setText(''); setEditing(null); setReplyTo(null);
    try {
      if (enc) {
        // Encrypted on this phone, then sent. The same words sent again after a failure keep the same id, so a message
        // the server already holds is never made twice.
        if (!e2ee) throw new E2eeError('not_ready');
        if (wasEditing) await e2ee.edit(chat.id, wasEditing.id, body);
        else {
          const reply = wasReply?.id ?? null;
          const d = encDraft.current && encDraft.current.body === body && encDraft.current.reply === reply ? encDraft.current : { body, reply, cid: newCid() };
          encDraft.current = d;
          const mentions = kind === 'direct' ? [] : mentionedIds(body, members.filter(x => x.id !== me.id));
          try { await e2ee.sendText(chat.id, body, { cid: d.cid, replyTo: reply, mentions }); }
          catch (e) {
            // This phone is not in the chat yet (a new phone, a reinstall): the message waits with a clock and goes by itself
            // once a device already in the chat adds this one (encQueue.ts), instead of coming back with an error.
            if (!JOINING.has((e as { code?: string })?.code ?? '')) throw e;
            queueEncrypted({ cid: d.cid, circle: chat.id, body, replyTo: reply, mentions });
            encDraft.current = null;
            setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
            return;
          }
          encDraft.current = null;
        }
      } else if (wasEditing) await api(`/messages/${wasEditing.id}`, { method: 'PATCH', body: { body } });
      else {
        // Into the outbox (kept on the phone) and on screen at once; the sender takes it from there, now or when the signal returns.
        const s = getSending();
        if (!s) throw new Error('not signed in');
        s.box.add({ cid: newCid(), circle: chat.id, body, replyTo: wasReply?.id ?? null, at: Date.now(), mentions: kind === 'direct' ? [] : mentionedIds(body, members.filter(x => x.id !== me.id)),
          preview: linkPreview.found && body.includes(linkPreview.found.asked) ? linkPreview.found.asked : undefined });
        setOutboxTick(n => n + 1);
        s.sender.kick();
        setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
        return;
      }
      await reload();
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 60);
    } catch (e) { setText(body); setEditing(wasEditing); setReplyTo(wasReply); if (enc) toast(encFail(e)); }
    finally { sending.current = false; }
  }

  // Going to a message (a starred one, a reply, a pin, a reminder): the rows have different heights and those not yet
  // drawn are unmeasured, so the first scroll can land a screen away (#21). On a miss: move near it by the average
  // height, then aim again once those rows are drawn, a few times. The message then glows briefly so the eye finds it.
  const [flash, setFlash] = useState<number | null>(null);
  const aim = useRef({ index: -1, tries: 0, instant: false });
  // Opened on one message (a star, a search hit): the list is placed there unseen and then shown, so it opens AT the
  // message instead of scrolling to it.
  const [aiming, setAiming] = useState(!!focusId);
  useEffect(() => { if (!aiming) return; const tm = setTimeout(() => setAiming(false), 2500); return () => clearTimeout(tm); }, [aiming]);   // never left hidden
  const jumpTo = (id: number, instant = false, keepSearch = false) => {
    if (!keepSearch) { setSearching(false); setQuery(''); setFound(''); }
    const index = rev.findIndex(m => m.id === id);
    if (index < 0) { setAiming(false); return; }
    aim.current = { index, tries: 0, instant };
    setTimeout(() => list.current?.scrollToIndex({ index, animated: !instant, viewPosition: 0.4 }), instant ? 0 : 80);
    if (instant) setTimeout(() => setAiming(false), 260);
    setFlash(id); setTimeout(() => setFlash(f => (f === id ? null : f)), 2000);
  };
  const missed = (e: { index: number; averageItemLength: number }) => {
    list.current?.scrollToOffset({ offset: e.averageItemLength * e.index, animated: false });
    if (aim.current.index !== e.index || aim.current.tries++ >= 5) return;
    setTimeout(() => list.current?.scrollToIndex({ index: e.index, animated: !aim.current.instant, viewPosition: 0.4 }), aim.current.instant ? 60 : 220);
  };  // Opened for one message (a reminder rang): go to it once the messages are there.
  const focused = useRef(false);
  useEffect(() => {
    if (!focusId || focused.current || !loaded || !rev.some(m => m.id === focusId)) return;
    focused.current = true;
    jumpTo(focusId, true);
  }, [focusId, loaded, rev]);   // eslint-disable-line react-hooks/exhaustive-deps


  // Who an "@…" being typed could be: other members whose name contains what was typed after the "@".
  const asking = kind !== 'direct' && !editing ? mentionQuery(text, caret) : null;
  const candidates = asking ? members.filter(m => m.id !== me.id && m.name.toLowerCase().includes(asking.query.toLowerCase())).slice(0, 5) : [];
  const pick = (name: string) => {
    if (!asking) return;
    const r = pickMention(text, caret, asking.start, name);
    setText(r.text); setCaret(r.caret); setPlace({ start: r.caret, end: r.caret });
  };
  // The chosen messages, and what may be done to all of them at once.
  const chosenMsgs = chosen ? shown.filter(x => chosen.has(x.id)) : [];
  const allStarred = chosenMsgs.length > 0 && chosenMsgs.every(x => x.starred);
  const manager = detail?.role === 'owner' || detail?.role === 'admin';
  const canDeleteAll = (x: Msg) => {
    const age = Date.now() - toDate(x.createdAt).getTime();
    return manager && kind !== 'direct' ? age < 7 * 24 * 3600_000 : x.userId === me.id && age < 48 * 3600_000;
  };
  const bulk = async (fn: (x: Msg) => Promise<unknown>) => {
    try { for (const x of chosenMsgs) await fn(x); } catch { toast(t.failed); }
    setChosen(null); void reload(); void loadPins(); void loadStars();
  };
  // Every photo in the chat, oldest first, for the viewer's swiping.
  // An encrypted chat's photos and videos for its info screen's media grid (the server's list cannot show them).
  const encMedia = useMemo<ViewerItem[]>(() => shown.flatMap(m => (m.attachments ?? []).filter(a => (a.kind === 'image' || a.kind === 'video') && !!a.enc && !a.localUri && a.id > 0 && !m.viewOnce)
    .map(att => ({ att, author: m.author, createdAt: m.createdAt, msgId: m.id }))).reverse(), [shown]);
  const photos = useMemo<ViewerItem[]>(() => shown.flatMap(m => (m.attachments ?? []).filter(a => a.kind === 'image' && !a.localUri && a.id > 0).map(att => ({ att, author: m.author, createdAt: m.createdAt, msgId: m.id }))), [shown]);
  // What the bubbles are handed keeps its identity from one draw to the next, so a bubble that has not changed is not drawn
  // again (Bubble is memoised). Made afresh each time, every key typed in the message box redrew every bubble on screen:
  // half a second per key in a group on the Oppo.
  const bubbleLongPress = useSteady(openActions);
  const bubbleSwipeReply = useSteady((x: Msg) => { setEditing(null); setReplyTo(x); });
  const bubbleJump = useSteady((id: number) => jumpTo(id));
  const bubbleToggle = useSteady(toggleChosen);
  const bubbleOpenPhoto = useSteady((a: { id: number }) => setViewing(photos.findIndex(x => x.att.id === a.id)));
  const bubbleChanged = useSteady(() => { void reload(); });
  const bubbleMention = useSteady((userId: number) => openMentioned(userId));
  const bubbleRetry = useSteady((x: Msg) => { const co = cardsOut.find(o => o.cid === x.cid); if (co) { setCardsOut(l => l.map(o => (o.cid === co.cid ? { ...o, failed: false } : o))); void postCard(co); } else if (x.cid === 'uploading') uploading?.retry(); else if (x.cid?.startsWith('u-')) retryUpload(x.cid); else if (x.cid && enc) retryWaiting(x.cid); else if (x.cid) { getSending()?.sender.retry(x.cid); setOutboxTick(n => n + 1); } });
  const bubbleArchive = useSteady(() => setTab('archive'));
  const typingNow = typingLabel(typersOf(chat.id), t, kind !== 'direct');
  // A group says who is in it, by the names as saved, the way WhatsApp does (first names alone ran together: "QA, QA, You"); until that is loaded, how many.
  const subtitle = kind === 'direct' ? '' : members.length > 1 ? [...members.filter(m => m.id !== me.id).map(m => iso(m.name.trim())), t.you].join(isRtl ? '، ' : ', ')
    : (members.length || chat.members || 1) === 1 ? t.oneMember : countText(chat.members ?? 1, t.membersN);
  const sameBlock = (a?: Msg, b?: Msg) =>
    !!a && !!b && a.kind !== 'system' && b.kind !== 'system' && a.userId === b.userId &&
    Math.abs(toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime()) < 5 * 60_000;
  // Android's search, as WhatsApp's: the newest match first, ∧ to older ones and ∨ back; the back key ends it.
  const finding = !ios && searching && !starredOnly && tab === 'chat';
  const hits = useMemo(() => (found ? results.filter(r => rev.some(m => m.id === r.id)) : []), [found, results, rev]);
  const closeFind = () => { setSearching(false); setQuery(''); setFound(''); setHit(0); };
  const stepFind = (by: number) => { if (hits.length) setHit(i => Math.max(0, Math.min(hits.length - 1, i + by))); };
  useEffect(() => {
    if (!finding || !found || looking) return;
    const h = hits[hit];
    if (h) jumpTo(h.id, false, true); else if (!hits.length) toast(t.chatNoMatch);
  }, [finding, found, hit, looking, hits.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!finding) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeFind(); return true; });
    return () => sub.remove();
  }, [finding]);   // eslint-disable-line react-hooks/exhaustive-deps
  const dayKey = (m?: Msg) => (m ? toDate(m.createdAt).toDateString() : '');

  return (
    <KeyboardAvoidingView style={s.wrap} behavior="padding">
      {/* Header: back, who this is, and what you can do here. While choosing messages: what to do with them. */}
      <View style={[s.head, { paddingTop: inset.top + (ios ? 4 : 0) }]}>
        {chosen ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: space.sm, minHeight: 56 }}>
            <IconButton name="x" label={t.pick.cancel} onPress={() => setChosen(null)} />
            <Txt weight="medium" style={{ flex: 1 }} accessibilityLiveRegion="polite">{chosen.size ? t.pick.count.replace('{n}', String(chosen.size)) : t.pick.none}</Txt>
            <IconButton name="forward" label={t.pick.forward} onPress={() => {
              // Every chosen message that can be passed on (text, photos, files, voice; not polls, view-once or deleted ones).
              const f = chosenMsgs.filter(x => forwardable(x, enc));
              if (f.length) { setForwarding(f); setChosen(null); } else toast(t.failed);
            }} />
            <IconButton name={allStarred ? 'star-fill' : 'star'} label={allStarred ? t.pick.unstar : t.pick.star} onPress={() => bulk(x => api(`/messages/${x.id}/star`, { body: { on: !allStarred } }))} />
            <IconButton name="hide" label={t.pick.delMe} onPress={() => bulk(x => api(`/messages/${x.id}/hide`, { body: {} }))} />
            {chosenMsgs.length > 0 && chosenMsgs.every(canDeleteAll) && (
              <IconButton name="trash" label={t.pick.delAll} onPress={async () => {
                if (await askConfirm({ title: t.pick.delAll, body: '', ok: t.pick.delAll, danger: true })) await bulk(x => (enc ? getE2ee()!.remove(chat.id, x.id) : api(`/messages/${x.id}`, { method: 'DELETE' })));
              }} />
            )}
          </View>
        ) : finding ? (
          <View style={{ minHeight: 56, justifyContent: 'center', paddingHorizontal: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', height: 48, borderRadius: 24, backgroundColor: p.fill, paddingHorizontal: 4 }}>
              <IconButton size={40} name="arrow-back" label={t.back} onPress={closeFind} />
              <TextInput autoFocus value={query} onChangeText={v => { setQuery(v); setFound(''); }} placeholder={t.findPh} placeholderTextColor={p.muted}
                returnKeyType="search" onSubmitEditing={() => { const q = query.trim(); if (q) { setFound(q); setHit(0); Keyboard.dismiss(); } }}
                style={{ flex: 1, fontSize: 17, ...font.regular, color: p.ink, paddingVertical: 0, textAlign: isRtl ? 'right' : 'left' }} />
              <IconButton size={40} name="chevron-up" label={t.olderMatch} onPress={() => stepFind(1)} />
              <IconButton size={40} name="chevron-down" label={t.newerMatch} onPress={() => stepFind(-1)} />
            </View>
          </View>
        ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, minHeight: 56 }}>
          <Pressable onPress={backOne} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10} style={{ width: ios ? 30 : 34, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            {ios ? <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={30} color={p.ink} strokeWidth={2} /></View> : <Icon name="arrow-back" size={24} color={p.ink} />}
          </Pressable>
          {/* Tapping the photo or name opens the group's info and settings (as in WhatsApp); back returns to the chat. */}
          {!ios && tab === 'settings' && page === 'home' && infoPast ? (
            <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={detail?.name ?? chat.name} kind={kind} round size={40} photo={other ? avatarSource(other.id, other.avatarAt) : (detail?.photo ?? chat.photo) ? mediaSource(`/api/media/${detail?.photo ?? chat.photo}`) : undefined} />
              <Txt accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 20, ...font.medium }}>{detail?.name ?? chat.name}</Txt>
            </View>
          ) : tab !== 'chat' ? (
            <Txt accessibilityRole="header" size="bodyLg" weight="heavy" numberOfLines={1} style={{ flex: 1 }}>
              {/* Android: WhatsApp's contact and group info has no title on top, only the picture and name below it. */}
              {tab === 'archive' ? t.archiveTab : !ios && page === 'home' ? '' : infoTitle(page, kind)}
            </Txt>
          ) : (
          <Pressable onPress={() => openInfo()} accessibilityRole="button" accessibilityLabel={other ? detail?.name ?? chat.name : `${detail?.name ?? chat.name} · ${t.settingsTab}`}
            style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: ios ? space.sm : 12, opacity: pressed ? 0.6 : 1 })}>
          <Avatar name={detail?.name ?? chat.name} kind={kind} round size={ios ? 38 : 40} photo={other ? avatarSource(other.id, other.avatarAt) : (detail?.photo ?? chat.photo) ? mediaSource(`/api/media/${detail?.photo ?? chat.photo}`) : undefined} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Txt weight="bold" numberOfLines={1} style={{ flexShrink: 1, fontSize: Math.round(17 * hk), lineHeight: Math.round(22 * hk) }}>{detail?.name ?? chat.name}</Txt>
              {/* The memory keeper is on in this family chat: one small gold spark, so the name keeps its room. */}
              {kind === 'circle' && !!detail?.agentActive && <Icon name="sparkle" size={14} color={p.gold} label={t.agentDocumenting} />}
            </View>
            {failed ? (
              // No connection: said quietly under the name, as WhatsApp's "Connecting…" (QA #11), not over the messages.
              <Txt color="muted" numberOfLines={1} accessibilityLiveRegion="polite" style={{ alignSelf: 'stretch', fontSize: Math.round(12.5 * hk * 2) / 2, lineHeight: Math.round(16 * hk) }}>{t.connecting}</Txt>
            ) : typingNow ? (
              <Txt color="green" numberOfLines={1} accessibilityLiveRegion="polite" style={{ fontSize: Math.round(12.5 * hk * 2) / 2, lineHeight: Math.round(16 * hk) }}>{typingNow}</Txt>
            ) : other ? (!!presenceLine && (
              // The column's full width, not the text's measured one: Android measures mixed Arabic and digits ("2:49 م") a
              // little short and cut the line although the space was there.
              <Txt color="muted" numberOfLines={1} style={{ alignSelf: 'stretch', fontSize: Math.round(12.5 * hk * 2) / 2, lineHeight: Math.round(16 * hk) }}>{presenceLine}</Txt>))
              : !!subtitle && <Txt color="muted" numberOfLines={1} style={{ alignSelf: 'stretch', fontSize: Math.round(12.5 * hk * 2) / 2, lineHeight: Math.round(16 * hk) }}>{subtitle}</Txt>}
            {/* Disappearing messages are not said under the name (as WhatsApp): the line is last seen only. The timer shows in
                chat info and in the notice in the chat. */}
          </View>
          </Pressable>
          )}
          {tab === 'chat' && (searching
            ? <IconButton size={40} name="x" label={t.clearSearch} onPress={() => { setSearching(false); setQuery(''); setStarredOnly(false); }} />
            : !isRequest && (
              <>
              {/* A voice call, as WhatsApp's phone icon in a one-to-one chat's header (TAM-08); only in an app build that has calls. */}
              {kind === 'direct' && !!other && callsAvailable() && (
                <Pressable onPress={() => { void startVoiceCall(chat.id, { id: other.id, name: chat.name || other.name, avatarAt: other.avatarAt ?? null }); }}
                  accessibilityRole="button" accessibilityLabel={t.clCall} hitSlop={6} style={{ width: ios ? 34 : 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="call" size={23} color={p.ink} strokeWidth={1.8} />
                </Pressable>
              )}
              {/* A group voice call from a group or family chat's header (TAM-09). */}
              {kind !== 'direct' && callsAvailable() && (
                <Pressable onPress={callGroup} accessibilityRole="button" accessibilityLabel={t.clGroupTitle} hitSlop={6} style={{ width: ios ? 34 : 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="call" size={23} color={p.ink} strokeWidth={1.8} />
                </Pressable>
              )}
              <Pressable onPress={() => { if (!detail) void loadDetail(); setOptions(true); }} accessibilityRole="button" accessibilityLabel={t.priv.chatOptions} hitSlop={6} style={{ width: ios ? 34 : 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={ios ? 'more' : 'more-v'} size={24} color={p.ink} />
              </Pressable>
              </>
            ))}
        </View>
        )}
      </View>

      {tab === 'chat' && !!groupLive && (
        // WhatsApp's bar while a group call goes on in this chat: who is in it, and Join.
        <Pressable onPress={callGroup} accessibilityRole="button" accessibilityLabel={`${t.clInProgress}, ${t.clJoin}`}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: pressed ? '#1f8f43' : '#25b04f' })}>
          <Icon name="call-fill" size={18} color="#fff" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ ...font.medium, fontSize: 15, color: '#fff' }}>{t.clInProgress}</Text>
            <Text numberOfLines={1} style={{ ...font.regular, fontSize: 13, color: '#ffffffd9' }}>{t.clPeopleIn.replace('{n}', String(groupLive.count))}</Text>
          </View>
          <View style={{ paddingHorizontal: 16, height: 32, borderRadius: 16, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...font.bold, fontSize: 14, color: '#1f8f43' }}>{t.clJoin}</Text>
          </View>
        </Pressable>
      )}
      {tab === 'settings' ? (
        <ChatInfo chat={chat} detail={detail} me={me} page={page} setPage={setPage} onPast={ios ? undefined : setInfoPast} reload={() => { void loadDetail(); }} presenceLine={presenceLine} blocked={blocked} onBlock={other ? toggleBlock : undefined}
          onLock={lock => { if (!lock) void setLocked(false); else lockFlow.start(true); }} onChat={() => setTab('chat')} onSearch={() => { setTab('chat'); setSearching(true); }}
          onSecurity={() => setSecurity(true)} onStarred={() => { setTab('chat'); setStarredOnly(true); setSearching(true); }} onCleared={() => { setTab('chat'); void reload(); toast(t.priv.clearHistory); }}
          onLeft={onBack} onOpenArchive={() => setTab('archive')} onOpenMemory={id => { setFocusMemory(id); setTab('archive'); }} onSealed={onSealed ? () => onSealed(chat.id) : undefined} encMedia={chat.encrypted ? encMedia : undefined} msgs={msgs} />
      ) : tab === 'archive' ? (
        <Archive chat={chat} detail={detail} focus={focusMemory} onFocusDone={() => setFocusMemory(null)} />
      ) : (
        <>
          {searching && !finding && (
            <View style={{ backgroundColor: p.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line, padding: space.md, gap: space.sm, maxHeight: 280 }}>
              <View style={s.searchBox}>
                <Icon name="search" size={18} color={p.muted} />
                <TextInput autoFocus={!starredOnly} value={query} onChangeText={v => { setQuery(v); if (v) setStarredOnly(false); }} placeholder={t.searchInChat} placeholderTextColor={p.muted}
                  style={[{ flex: 1, fontSize: 15, ...font.regular, color: p.ink, paddingVertical: 8 }, alignStart()]} returnKeyType="search" />
              </View>
              {/* The web's "Starred" view: every message you starred in this chat. */}
              <Pressable onPress={() => { setStarredOnly(v => !v); setQuery(''); }} accessibilityRole="button" accessibilityState={{ selected: starredOnly }}
                style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 16,
                  backgroundColor: starredOnly ? p.brand : p.greenSoft }}>
                <Icon name={starredOnly ? 'star-fill' : 'star'} size={14} color={starredOnly ? p.onBrand : p.green} />
                <Txt size="small" weight="medium" style={{ color: starredOnly ? p.onBrand : p.green }}>{t.starred}</Txt>
              </Pressable>
              <FlatList data={results} keyExtractor={m => `r${m.id}`} keyboardShouldPersistTaps="handled"
                ListEmptyComponent={looking ? <ActivityIndicator color={p.green} style={{ padding: space.sm }} /> : starredOnly ? <Muted style={{ textAlign: 'center', padding: space.sm }}>{t.starredNone}</Muted>
                  : query.trim() ? <Muted style={{ textAlign: 'center', padding: space.sm }}>{t.chatNoMatch}</Muted> : undefined}
                renderItem={({ item: m }) => (
                  <Pressable onPress={() => jumpTo(m.id)} style={({ pressed }) => [{ padding: space.sm, borderRadius: radius.md }, pressed && { backgroundColor: p.pressed }]}>
                    <Muted>{m.author} · {ltr(toDate(m.createdAt).toLocaleDateString(locale()))}</Muted>
                    <Txt size="small" numberOfLines={2}>{m.body ? plainText(m.body) : m.transcript}</Txt>
                  </Pressable>
                )} />
            </View>
          )}

          {kind === 'circle' && <TodayBanner circleId={chat.id} onOpenArchive={() => setTab('archive')} />}
          {/* The pinned message on top, as the web shows it: tap to go to it, and to the next one. */}
          {visiblePins.length > 0 && (() => {
            const pm = visiblePins[Math.min(pinIdx, visiblePins.length - 1)];
            return (
              <Pressable onPress={() => { jumpTo(pm.id); setPinIdx(i => (i + 1) % visiblePins.length); }} accessibilityRole="button" accessibilityLabel={t.pinnedLabel}
                style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm,
                  backgroundColor: p.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }, pressed && { backgroundColor: p.pressed }]}>
                <View style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: p.brand }} />
                <Icon name="pin" size={16} color={p.green} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt size="caption" weight="heavy" style={{ color: p.green }}>{t.pinnedLabel}{visiblePins.length > 1 ? ` ${Math.min(pinIdx, visiblePins.length - 1) + 1}/${visiblePins.length}` : ''}</Txt>
                  <Txt size="small" numberOfLines={1}>{pm.waiting ? t.encWaiting : pm.undecryptable ? t.encCantRead : pm.kind === 'voice' ? t.voice : pm.body || pm.transcript || cardWord(pm.card?.type) || '📎'}</Txt>
                </View>
              </Pressable>
            );
          })()}

          {enc && (!e2ee || encState !== 'ok') && (
            // The encryption's state as a strip at the top, under the header like the pinned bar (it used to sit above the
            // box and push it and the messages up): setting up, paused, not yet a member, or this phone was removed.
            <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm,
              backgroundColor: encState === 'stuck' || removed ? p.dangerSoft : p.greenSoft, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
              <Icon name="lock" size={15} color={encState === 'stuck' || removed ? p.danger : p.green} />
              <Txt size="caption" numberOfLines={removed ? 4 : 2} color={encState === 'stuck' || removed ? 'danger' : 'ink'} style={{ flex: 1, lineHeight: 17 }}>
                {!e2ee ? (removed ? t.e2ee.thisRemoved : t.encSetup) : encState === 'stuck' ? t.e2ee.stuck : encState === 'not_member' ? t.e2ee.notMember : t.e2ee.waiting}
              </Txt>
              {/* Removed from the account (on another device): the way back is on My devices, not a wait. */}
              {!e2ee && removed && <Button label={t.e2ee.devicesTitle} kind="soft" onPress={() => router.push('/devices')} style={{ minHeight: 32, paddingHorizontal: space.sm }} />}
            </View>
          )}

          {/* A touch on the conversation puts the + panel and the sticker panel away, as the keyboard goes (QA #33). */}
          <View style={{ flex: 1, backgroundColor: p.wall }}
            onTouchStart={e => { tapAt.current = { y: e.nativeEvent.pageY, at: Date.now() }; if (attachOpen || sharing) { setAttachOpen(false); setSharing(false); } }}
            // A tap on the messages puts the keyboard away, as in WhatsApp; a scroll does not (it is dragged down instead).
            onTouchEnd={e => { const t0 = tapAt.current; if (t0 && Math.abs(e.nativeEvent.pageY - t0.y) < 8 && Date.now() - t0.at < 350 && Keyboard.isVisible()) Keyboard.dismiss(); }}>
            <Wallpaper value={detail?.wallpaper} mine={me.wallpaper} />
            <MessageBanner current={chat.id} onOpen={onOpenChat} />
            {/* Not loaded and nothing kept: the plain wall for the moment it takes (no placeholder bars), never "no messages". */}
            {!loaded && shown.length === 0 ? <View style={{ flex: 1 }} /> : (
              <FlatList
                ref={list} data={rev} keyExtractor={rowKey} inverted style={aiming ? { opacity: 0 } : undefined}
                onScroll={e => { const away = e.nativeEvent.contentOffset.y > 250; if (away !== awayFromLatest) setAwayFromLatest(away); }} scrollEventThrottle={100}
                onScrollToIndexFailed={missed} extraData={flash}
                contentContainerStyle={{ padding: space.md, paddingTop: space.lg, flexGrow: 1 }}
                keyboardDismissMode="interactive"
                // A message held or tapped with the keyboard up reaches the message (its menu, the photo), as in WhatsApp;
                // a tap on the empty wall still puts the keyboard away.
                keyboardShouldPersistTaps="handled"
                // The phone's own notices for this chat (keys changed, a device waiting), at the newest end where they are seen.
                ListHeaderComponent={notices.length ? (
                  <View>{notices.slice(-3).map(n => <NoticeLine key={n.id} n={n} me={me.id} circle={chat.id} names={new Map(members.map(x => [x.id, x.name]))} onCompare={() => setSecurity(true)} />)}</View>
                ) : undefined}
                // The oldest end: that nobody else can read this, in WhatsApp's yellow note. It opens the safety number.
                ListFooterComponent={enc && shown.length > 0 ? (
                  <Pressable onPress={() => setSecurity(true)} accessibilityRole="button" accessibilityHint={t.e2ee.headerMore}
                    style={{ alignSelf: 'center', maxWidth: '88%', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, backgroundColor: p.note, marginBottom: space.sm }}>
                    <Text style={{ fontSize: 12.5, lineHeight: 17, ...font.regular, color: p.noteInk, textAlign: 'center' }}>{other ? t.e2ee.headerDirect : t.e2ee.headerGroup}</Text>
                  </Pressable>
                ) : undefined}
                ListEmptyComponent={
                  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.xl, paddingVertical: 80 }}>
                    <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="chats" size={28} color={p.green} /></View>
                    {/* Not loaded (no connection, nothing kept on the phone) is not the same as an empty chat. */}
                    <Txt weight="medium" color="green">{failed ? t.chatLoadFailTitle : t.chatEmptyTitle}</Txt>
                    <Muted style={{ textAlign: 'center' }}>{failed ? t.chatLoadFailBody : t.chatEmptyBody}</Muted>
                    {kind === 'circle' && !failed && <Muted style={{ textAlign: 'center', fontSize: 12 }}>{t.chatEmptyCircle}</Muted>}
                  </View>
                }
                renderItem={({ item: m, index }) => slideIn(m, index, (() => {
                  // The list is newest-first: the message before this one in time is the next item.
                  const prev = rev[index + 1], next = rev[index - 1];
                  const newDay = dayKey(prev) !== dayKey(m);
                  if (m.kind === 'system') return <View>{newDay && <DayDivider iso={m.createdAt} p={p} />}{m.id === unreadAt.id && <UnreadLine count={unreadAt.count} p={p} />}{/* A notice this version has no words for is left out rather than drawn as an empty bubble. */}{callNotice(m.body) ? <CallNote notice={callNotice(m.body)!} meId={me.id} at={m.createdAt} onCall={kind === 'direct' && other && callsAvailable() ? () => { void startVoiceCall(chat.id, { id: other.id, name: chat.name || other.name, avatarAt: other.avatarAt ?? null }); } : kind !== 'direct' && callsAvailable() ? callGroup : undefined} /> : !!systemText(m.body, me.id) && <SystemNote text={systemText(m.body, me.id)} p={p} />}</View>;
                  if (m.deleted) {
                    const mineDel = m.userId === me.id;
                    return (
                      <View>
                        {newDay && <DayDivider iso={m.createdAt} p={p} />}{m.id === unreadAt.id && <UnreadLine count={unreadAt.count} p={p} />}
                        <View style={{ alignSelf: mineDel ? 'flex-end' : 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: space.sm,
                          paddingHorizontal: 10, paddingVertical: 7, borderRadius: ios ? 16 : 12, maxWidth: '80%', backgroundColor: mineDel ? p.mine : p.other }}>
                          <Icon name="ban" size={15} color={mineDel ? p.mineMuted : p.muted} />
                                                    <Txt numberOfLines={1} style={{ fontSize: 15, color: mineDel ? p.mineMuted : p.muted, flexShrink: 1, fontStyle: 'italic' }}>{m.deletedBy === m.userId ? (mineDel ? t.deletedByYou : t.deletedMsg) : t.deletedByManager}</Txt>
                          {/* Its time stays, as in WhatsApp (QA #34). */}
                          <Txt style={{ fontSize: 11, color: mineDel ? p.mineMuted : p.muted, marginStart: 4, alignSelf: 'flex-end' }}>{hhmm(m.createdAt)}</Txt>
                        </View>
                      </View>
                    );
                  }
                  // One View per row: the inverted list reverses loose siblings, which put each
                  // day's label under its first message instead of above it.
                  return (
                    <View>
                      {newDay && <DayDivider iso={m.createdAt} p={p} />}{m.id === unreadAt.id && <UnreadLine count={unreadAt.count} p={p} />}
                      {/* The glow of a message jumped to sits on the message only, not on the day label above it. */}
                      {/* In a group, other people's messages have their picture beside the last of each run, as WhatsApp on the iPhone (QA #38). */}
                      <View style={kind !== 'direct' && m.userId !== me.id ? { flexDirection: 'row', alignItems: 'flex-end' } : undefined}>
                      {kind !== 'direct' && m.userId !== me.id && (
                        <View style={{ width: 30, marginEnd: 6, marginBottom: space.sm }}>
                          {(!sameBlock(m, next) || dayKey(next) !== dayKey(m)) && (() => { const who = members.find(x => x.id === m.userId); return <Avatar name={m.author ?? ''} size={30} photo={who ? avatarSource(who.id, who.avatarAt) : undefined} />; })()}
                        </View>
                      )}
                      <View style={kind !== 'direct' && m.userId !== me.id ? { flex: 1 } : undefined}>
                      <Bubble glow={m.id === flash} mark={finding && found ? found : undefined}
                        msg={m} mine={m.userId === me.id} dark={dark} p={p} meId={me.id} members={members}
                        showAuthor={newDay || !sameBlock(prev, m)} lastOfBlock={!sameBlock(m, next) || dayKey(next) !== dayKey(m)}
                        isGroup={kind !== 'direct'} onLongPress={bubbleLongPress}
                        onSwipeReply={bubbleSwipeReply} onJump={bubbleJump}
                        selecting={!!chosen} selected={!!chosen?.has(m.id)} onToggle={bubbleToggle}
                        onOpenPhoto={bubbleOpenPhoto} onOpenVideo={setPlaying} onChanged={bubbleChanged} circleId={chat.id}
                        onMention={bubbleMention}
                        onRetry={bubbleRetry}
                        upload={m.cid === 'uploading' ? uploading ?? undefined : queuedState(m.cid)}
                        onOpenArchive={kind === 'circle' ? bubbleArchive : undefined}
                      />
                      </View>
                      </View>
                    </View>
                  );
                })())}
              />
            )}
            {awayFromLatest && (
              <Pressable onPress={() => { list.current?.scrollToOffset({ offset: 0, animated: true }); setAwayFromLatest(false); }} accessibilityRole="button" accessibilityLabel={t.jumpToLatest} hitSlop={6}
                style={[{ position: 'absolute', bottom: space.md, end: space.md, width: 42, height: 42, borderRadius: 21, backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }, elevation(p, 2)]}>
                <Icon name="down" size={20} color={p.green} />
              </Pressable>
            )}
          </View>

          {/* @mentions: while a name is being typed after "@", the members it could be, above the box (the web's picker). */}
          {candidates.length > 0 && (
            <View accessibilityRole="menu" style={[s.context, { flexDirection: 'column', alignItems: 'stretch', gap: 0, paddingVertical: 4 }]}>
              {candidates.map(m => (
                <Pressable key={m.id} accessibilityRole="menuitem" onPress={() => pick(m.name)}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.sm, borderRadius: radius.md }, pressed && { backgroundColor: p.pressed }]}>
                  <Avatar name={m.name} size={32} photo={avatarSource(m.id, m.avatarAt)} />
                  <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{m.name}</Txt>
                </Pressable>
              ))}
            </View>
          )}
          {/* What you are answering, or the message you are fixing, sits above the box. */}
          {(replyTo || editing) && (
            <View style={s.context}>
              <View style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: p.green }} />
              <Icon name={editing ? 'pen' : 'reply'} size={18} color={p.green} />
              <View style={{ flex: 1 }}>
                <Txt size="caption" weight="heavy" color="green">{editing ? t.edit : replyTo && replyTo.userId === me.id ? t.replyingToMine : `${t.replyingTo} ${replyTo?.author ?? ''}`}</Txt>
                <Muted numberOfLines={1} style={alignOwn((editing ?? replyTo)?.body)}>{(editing ?? replyTo)?.body || t.photo}</Muted>
              </View>
              <IconButton name="x" label={t.cancel} size={36} onPress={() => { setReplyTo(null); setEditing(null); if (editing) setText(''); }} />
            </View>
          )}

          {finding ? <View style={{ height: inset.bottom + 6 }} /> : isRequest ? (
            // A message request: the answers stand in for the box (they do not see you read it until you accept).
            <View style={{ paddingBottom: inset.bottom }}>
              <RequestBar circleId={chat.id} encrypted={enc}
                name={(kind === 'direct' ? other?.name : detail?.requestFrom) ?? chat.name}
                chatName={kind === 'direct' ? undefined : (detail?.name ?? chat.name)}
                lastText={[...shown].reverse().find(x => x.userId !== me.id && !!x.body)?.body ?? ''}
                onAccepted={() => setIsRequest(false)} onGone={onBack} />
            </View>
          ) : blocked && kind === 'direct' ? (
            // Blocked: neither side can send, so the note and the way back stand in for the box (the web's blocked bar).
            <View accessibilityRole="text" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md,
              paddingBottom: Math.max(inset.bottom, space.md), backgroundColor: p.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
              <Icon name="ban" size={16} color={p.muted} />
              <Txt size="small" color="muted" style={{ flexShrink: 1 }}>{t.blockedNote}</Txt>
              <Pressable onPress={() => { void setBlock(false); }} accessibilityRole="button" hitSlop={8} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: space.sm }}>
                <Txt size="small" weight="heavy" color="green">{t.unblock}</Txt>
              </Pressable>
            </View>
          ) : adminsOnly ? (
            // Only admins send here (the group's rule): a calm notice in place of the box, as on the web.
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md,
              paddingBottom: Math.max(inset.bottom, space.md), backgroundColor: p.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
              <Icon name="lock" size={16} color={p.muted} />
              <Txt size="small" color="muted" style={{ textAlign: 'center' }}>{t.adminsOnlySend}</Txt>
            </View>
        ) : (
          <View>
          {/* The preview of the link being written, above the box (✕ sends the message without it). */}
          {!recording && linkPreview.found && (
            <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, backgroundColor: p.card }}>
              <LinkCard url={linkPreview.found.url} title={linkPreview.found.title} description={linkPreview.found.description} site={linkPreview.found.site}
                image={linkPreview.found.image ? `/api/link-preview/image/${linkPreview.found.image}` : null} p={p} onRemove={linkPreview.dismiss} />
            </View>
          )}
          <Reanimated.View style={[s.bar, barPad]}>
            {recording ? (
              <Recorder enc={enc} circleId={chat.id} draft={voiceDraft} holding={holding} end={recEnd}
                onSent={() => { setRecording(false); setHolding(false); setRecEnd(null); setVoiceDraft(null); void reload(); }} onCancel={() => { setRecording(false); setHolding(false); setRecEnd(null); setVoiceDraft(null); }} />
            ) : (
              <>
                {/* iPhone: + · the box with stickers · camera · microphone. Android: one pill holding them, the round microphone beside it. */}
                {ios && (
                  <Pressable onPress={() => toggleAttach()} accessibilityRole="button" accessibilityLabel={t.attach} accessibilityState={{ expanded: attachOpen }} hitSlop={6} style={s.tool}>
                    <View style={{ transform: [{ rotate: attachOpen ? '45deg' : '0deg' }] }}><Icon name="plus" size={30} color={p.ink} /></View>
                  </Pressable>
                )}
                <View style={s.pill}>
                  {/* While the emoji panel is open the button shows the keyboard, and brings it back (WhatsApp for Android). */}
                  {!ios && <IconButton name={sharing ? 'keyboard' : 'smile'} label={sharing ? t.keyboardWord : t.stickersAndGifs} size={44} onPress={openStickers} />}
                  <TextInput ref={composer} style={[s.input, { fontSize: Math.round((ios ? 17 : 16) * textScale(prefsNow.textSize)), lineHeight: Math.round(22 * textScale(prefsNow.textSize)) },
                      // Emptied (sent): back to one line at once. A multi-line box kept its old height after the text was cleared (QA #13).
                      !text && { height: (ios ? 18 : 22) + Math.round(22 * textScale(prefsNow.textSize)) }]} value={text} onChangeText={typed}
                    placeholder={ios ? '' : t.messageHint} accessibilityLabel={t.write} placeholderTextColor={p.muted} selectionColor={p.brand} multiline maxLength={4000} onFocus={() => { setAttachOpen(false); setSharing(false); }}
                    selection={place} onSelectionChange={e => { setCaret(e.nativeEvent.selection.end); if (place) setPlace(undefined); }} />
                  {ios ? (
                    <Pressable onPress={openStickers} accessibilityRole="button" accessibilityLabel={t.stickersAndGifs} hitSlop={6} style={{ width: 40, height: 42, alignItems: 'center', justifyContent: 'center' }}><Icon name="sticker" size={25} color={p.ink} /></Pressable>
                  ) : <>
                    <IconButton name="attach" label={t.attach} size={44} onPress={() => toggleAttach()} />
                    {!text.trim() && <IconButton name="camera" label={t.attachCamera} size={44} onPress={() => { void pickFrom('camera'); }} />}
                  </>}
                </View>
                {ios && !text.trim() && (
                  <Pressable onPress={() => { void pickFrom('camera'); }} accessibilityRole="button" accessibilityLabel={t.attachCamera} hitSlop={4} style={s.tool}><Icon name="camera" size={28} color={p.ink} /></Pressable>
                )}
              </>
            )}
            {/* Outside the switch on purpose: the held mic must stay the same view while the recorder takes the bar, or the gesture is lost. */}
            {(!recording || holding) && (
              <SendButton flat={ios && !holding} active={!recording && !!text.trim()} onPress={() => { if (text.trim()) send(); else { setRecEnd(null); setRecording(true); } }}
                onHoldStart={() => { setRecEnd(null); setHolding(true); setRecording(true); }}
                onHoldEnd={kind => { if (kind === 'lock') setHolding(false); else setRecEnd(e => ({ kind, n: (e?.n ?? 0) + 1 })); }} />
            )}
          </Reanimated.View>
          {sharing && !recording && (
            <SharePanel height={restPad + 300} bottom={ios ? 0 : restPad} enc={enc} onSticker={(pack, id) => { void sendCard({ type: 'sticker', pack, id }); }} onGif={id => { void sendCard({ type: 'gif', id }); }} onEmoji={e => setText(v => v + e)} />
          )}
          {/* Android (current WhatsApp): a sheet under the box, in the keyboard's place, as on the iPhone. */}
          {!ios && attachOpen && !recording && (
            <AttachPanel floating height={inset.bottom + 20} onChoose={k => { setAttachOpen(false); void pickFrom(k); }} onPoll={kind !== 'direct' ? () => { setAttachOpen(false); setPolling(true); } : undefined}
              onLocation={() => { setAttachOpen(false); setPlacing(true); }} onContact={() => { setAttachOpen(false); setCarding(true); }} />
          )}
          {ios && attachOpen && !recording && (
            <AttachPanel height={restPad + 226} onChoose={k => { void pickFrom(k); }} onPoll={kind !== 'direct' ? () => { setAttachOpen(false); setPolling(true); } : undefined}
              onLocation={() => { setAttachOpen(false); setPlacing(true); }} onContact={() => { setAttachOpen(false); setCarding(true); }} />
          )}
          </View>
          )}
        </>
      )}

      <LocationSheet open={placing} onClose={() => setPlacing(false)}
        onSend={(fix, label) => { void sendCard({ type: 'location', lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, label: label || null }); }}
        onSendLive={enc ? undefined : (fix, minutes) => { void sendLive(fix, minutes); }} />
      <ContactSheet open={carding} onClose={() => setCarding(false)} onSend={(name, phones) => { void sendCard({ type: 'contact', name, phones }); }} />
      <PollComposer open={polling} circleId={chat.id} enc={enc} onClose={() => setPolling(false)} onSent={() => { void reload(); }} />
      <PickedTray onUploading={setUploading} enc={enc} circleId={chat.id} box={picked} replyTo={replyTo?.id} chatName={detail?.name ?? chat.name}
        onAdd={more => setPicked(cur => [...cur, ...more].slice(0, 10))}
        onRemove={i => setPicked(cur => cur.filter((_, j) => j !== i))}
        onClose={() => setPicked([])} onSent={() => { setPicked([]); setReplyTo(null); void reload(); }} />
      <MessageActions at={actingAt} onSelect={x => setChosen(new Set([x.id]))} circleId={chat.id} chatName={detail?.name ?? chat.name} enc={enc} manager={detail?.role === 'owner' || detail?.role === 'admin'} agentOn={!!detail?.agentActive} onInfo={setInfoFor}
        msg={acting} mine={acting?.userId === me.id} meId={me.id} kind={kind} pinned={!!acting && pins.some(x => x.id === acting.id)}
        onClose={() => setActing(null)} onReply={setReplyTo} onEdit={m => { setEditing(m); setText(m.body); }} onChanged={() => { void reload(); void loadStars(); }}
        onForward={setForwarding} onPinsChanged={() => { void loadPins(); }}>
        {acting && <Bubble msg={acting} mine={acting.userId === me.id} dark={dark} p={p} meId={me.id} members={members} showAuthor={kind !== 'direct'} lastOfBlock isGroup={kind !== 'direct'} circleId={chat.id} onLongPress={() => {}} />}
      </MessageActions>
      <ForwardSheet msg={forwarding} enc={enc} onClose={() => setForwarding(null)} />
      <InfoSheet msg={infoFor} onClose={() => setInfoFor(null)} />
      <ChatSecuritySheet open={security} onClose={() => setSecurity(false)} circle={detail} meId={me.id} encrypted={enc} />
      {/* ⋯: the few things wanted often, each a shortcut into the info pages. */}
      {/* WhatsApp for Android's ⋮: the often-wanted first, the rest under More ▸ (media, report, block, clear, export). */}
      {Platform.OS === 'android' && <DropMenu open={options} onClose={() => setOptions(false)} items={[
        { label: kind === 'direct' ? t.viewContact : infoTitle('home', kind), onPress: () => openInfo() },
        { label: t.searchInChat, onPress: () => setSearching(true) },
        ...(kind === 'circle' ? [{ label: t.archiveTab, onPress: () => setTab('archive') }] : []),
        { label: t.muteNotifications, onPress: () => openInfo('notify') },
        ...(kind !== 'circle' ? [{ label: t.priv.disappearing, onPress: () => openInfo('timer') }] : []),
        { label: t.priv.wallpaper, onPress: () => openInfo('wallpaper') },
        { label: t.moreActions, more: [
          { label: t.mediaLinksDocs, onPress: () => openInfo('media') },
          { label: t.priv.reportHead, onPress: () => openInfo('report') },
          ...(other ? [{ label: blocked ? t.unblock : t.block, onPress: toggleBlock }] : []),
          { label: t.clearChat, onPress: () => { void clearChatAsk(chat.id, () => { void reload(); toast(t.priv.clearHistory); }); } },
          { label: t.priv.exportHead, onPress: () => { void exportChatNow(chat.id, detail?.name ?? chat.name, me.id); } },
        ] },
      ]} />}
      <Sheet open={options && Platform.OS !== 'android'} onClose={() => setOptions(false)}>
        <View style={{ paddingBottom: space.sm }}>
          <SheetRow icon="you" label={infoTitle('home', kind)} onPress={() => openInfo()} />
          <SheetRow icon="search" label={t.searchInChat} onPress={() => { setOptions(false); setTimeout(() => setSearching(true), 420); }} />
          {kind === 'circle' && <SheetRow icon="archive" label={t.archiveTab} onPress={() => { setOptions(false); setTab('archive'); }} />}
          <SheetRow icon="image" label={t.infoMedia} onPress={() => openInfo('media')} />
          <SheetRow icon="bell" label={t.infoNotifications} onPress={() => openInfo('notify')} />
          {kind !== 'circle' && <SheetRow icon="clock" label={t.priv.disappearing} onPress={() => openInfo('timer')} />}
          <SheetRow icon="palette" label={t.priv.wallpaper} onPress={() => openInfo('wallpaper')} />
        </View>
      </Sheet>
      {lockFlow.ui}
      <LockGate open={gate !== null} onClose={() => { if (gate === 'open') onBack(); setGate(null); }}
        onDone={() => { const g = gate; setGate(null); if (g === 'lock') void setLocked(true); }} />
      {/* A locked chat that is not unlocked on this phone (opened from a link or a notification): nothing shows until Face ID / the PIN. */}
      {hidden && (
        // Over everything, the header too: nothing of the chat (its name, last seen, call or menu) shows or can be pressed.
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, elevation: 50, backgroundColor: p.paper, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={28} color={p.onBrand} /></View>
          <Txt size="title" weight="medium">{t.priv.lockedChats}</Txt>
          <Button label={t.priv.pinOpen} onPress={() => setGate('open')} style={{ alignSelf: 'stretch' }} />
          <Button label={t.back} kind="ghost" onPress={onBack} style={{ alignSelf: 'stretch' }} />
        </View>
      )}
      {viewing >= 0 && <Viewer items={photos} start={viewing} onClose={() => setViewing(-1)} onShowInChat={id => { setTimeout(() => jumpTo(id), 300); }}
        onReply={id => { const m = msgs.find(x => x.id === id); if (m) { setEditing(null); setReplyTo(m); } }} starred={starredIds}
        onStar={(id, on) => { void api(`/messages/${id}/star`, { body: { on } }).then(loadStars).catch(() => toast(t.failed)); }} />}
      <VideoPlayer att={playing} from={playing ? msgs.find(m => m.attachments?.some(a => a.id === playing.id)) : undefined} onClose={() => setPlaying(null)} />
    </KeyboardAvoidingView>
  );
}

/** Round send button that fills with the brand colour once there is something to send. */
function SendButton({ active, flat, onPress, onHoldStart, onHoldEnd }: { active: boolean; /** The iPhone's: a plain microphone, which turns into the green arrow once there is something to send. */ flat?: boolean; onPress: () => void; onHoldStart?: () => void; onHoldEnd?: (kind: 'send' | 'cancel' | 'lock') => void }) {
  const p = usePalette();
  const v = useRef(new Animated.Value(active ? 1 : 0)).current;
  // When the send arrow has just turned back into the mic (the message went), a second tap meant for "send" must not
  // start a recording: the mic ignores taps and holds for a moment after the switch.
  const switched = useRef(0), was = useRef(active);
  useEffect(() => { if (was.current && !active) switched.current = Date.now(); was.current = active; Animated.timing(v, { toValue: active ? 1 : 0, duration: dur.quick, useNativeDriver: NATIVE_DRIVER }).start(); }, [active, v]);
  const justSent = () => !latest.current.active && Date.now() - switched.current < 1200;
  // The mic (not the send arrow): a short tap records hands-free; held for a moment it records while held.
  const held = useRef<'idle' | 'waiting' | 'holding' | 'locking' | 'ignored'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ active, onPress, onHoldStart, onHoldEnd });
  latest.current = { active, onPress, onHoldStart, onHoldEnd };
  const [pressed, setPressed] = useState(false);
  const finish = (kind: 'send' | 'cancel' | 'lock') => { held.current = 'idle'; setPressed(false); latest.current.onHoldEnd?.(kind); };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => held.current !== 'holding' && held.current !== 'locking',
    onPanResponderGrant: () => {
      setPressed(true);
      if (justSent()) { held.current = 'ignored'; return; }
      if (latest.current.active || !latest.current.onHoldStart) { held.current = 'idle'; return; }
      held.current = 'waiting';
      timer.current = setTimeout(() => { held.current = 'holding'; Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); latest.current.onHoldStart?.(); }, 250);
    },
    onPanResponderMove: (_e, g) => {
      if (held.current !== 'holding' && held.current !== 'locking') return;
      const towardMiddle = I18nManager.isRTL ? g.dx : -g.dx;
      if (towardMiddle > 90) finish('cancel');
      // Locked when the finger lifts, not now: taking the held mic off the screen mid-gesture would swallow the next tap.
      else if (-g.dy > 70) { held.current = 'locking'; Haptics.selectionAsync().catch(() => {}); }
    },
    onPanResponderRelease: () => {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      if (held.current === 'holding') finish('send');
      else if (held.current === 'locking') finish('lock');
      else if (held.current === 'ignored') { held.current = 'idle'; setPressed(false); }
      else { held.current = 'idle'; setPressed(false); latest.current.onPress(); }
    },
    // Something else took the touch (a scroll, a system gesture): keep what was recorded, as a locked recording.
    onPanResponderTerminate: () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } if (held.current === 'holding' || held.current === 'locking') finish('lock'); else { held.current = 'idle'; setPressed(false); } },
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View {...pan.panHandlers} accessible accessibilityRole="button" accessibilityLabel={active ? t.send : t.voice} accessibilityHint={active ? undefined : t.holdToRecord}
      onAccessibilityTap={onPress}
      style={[flat ? { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? p.brand : 'transparent' }
        : { width: 48, height: 48, borderRadius: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }, pressed && { transform: [{ scale: held.current === 'holding' ? 1.15 : 0.94 }] }]}>
      <Animated.View style={{ transform: [{ scale: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.7, 1] }) }] }}>
        <Icon name={active ? 'send' : 'mic'} size={flat ? (active ? 20 : 28) : 22} color={flat && !active ? p.ink : p.onBrand} />
      </Animated.View>
    </View>
  );
}

const ios = Platform.OS !== 'android';   // the header, the box and the bubbles follow WhatsApp on each phone
const styles = (p: Palette) => StyleSheet.create({
  wrap: { flex: 1, backgroundColor: p.card },
  // Android: WhatsApp's bar has no line under it, the wallpaper starts right below.
  head: { backgroundColor: ios ? p.tray : p.card, zIndex: 2, borderBottomWidth: ios ? StyleSheet.hairlineWidth : 0, borderBottomColor: p.line },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.fill },
  context: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: p.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line },
  // iPhone: a thin outlined box on a quiet strip. Android: a pill floating on the conversation's own wall.
  // iPhone sizes from WhatsApp's own bar: a 42pt box, 28–30pt tools, the same 42pt row for every button so they line up with the box.
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: ios ? 6 : 6, paddingHorizontal: ios ? 8 : 8, paddingTop: ios ? 8 : 6, backgroundColor: ios ? p.tray : p.wall },
  tool: { width: ios ? 42 : 36, height: ios ? 42 : 36, alignItems: 'center', justifyContent: 'center' },
  pill: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', minHeight: ios ? 42 : 48, borderRadius: ios ? 21 : 24, backgroundColor: p.composer, paddingStart: ios ? 10 : 2, paddingEnd: 2, paddingVertical: ios ? 0 : 2,
    ...(ios ? { borderWidth: StyleSheet.hairlineWidth, borderColor: p.line } : {}) },
  // outlineStyle: the web build's browser focus ring; phones draw none.
  // A fixed line height and the same space above and below: without them the first line (and the placeholder) sat high,
  // most of all in Arabic, whose letters reach far above and below the Latin ones.
  input: { flex: 1, maxHeight: 120, minHeight: ios ? 41 : 44, ...({ outlineStyle: 'none' } as object), paddingHorizontal: 6, paddingTop: ios ? 9 : 11, paddingBottom: ios ? 9 : 11,
    fontSize: 16, lineHeight: 22, textAlignVertical: 'center', ...font.regular, color: p.ink },
});


/** The line above the first message the person has not read (the web's UnreadLine). */
function UnreadLine({ count, p }: { count: number; p: Palette }) {
  const label = count === 1 ? t.unread1 : t.unread.replace('{n}', String(count));
  return (
    <View accessibilityRole="text" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginVertical: space.md }}>
      <View style={{ height: StyleSheet.hairlineWidth * 2, flex: 1, backgroundColor: `${p.green}66` }} />
      <View style={{ backgroundColor: p.greenSoft, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 4 }}>
        <Txt size="caption" color="green">{label}</Txt>
      </View>
      <View style={{ height: StyleSheet.hairlineWidth * 2, flex: 1, backgroundColor: `${p.green}66` }} />
    </View>
  );
}

/** A sticker, contact or place on its way in a plain chat. */
/** A steady number for an upload job, from its id: 1 to 9,999,999 (the bubble's ids are made from it). */
/** A message this phone has just sent with photos: each picture gets the phone's own copy to show while the server's loads. */
function withLocalPictures(m: Msg): Msg {
  const local = m.attachments?.length ? sentPictures(m.id) : undefined;
  return local ? { ...m, attachments: m.attachments!.map((a, i) => (local[i] ? { ...a, localPreview: local[i] } : a)) } : m;
}
function jobNumber(cid: string): number {
  let h = 0;
  for (let i = 0; i < cid.length; i++) h = (h * 31 + cid.charCodeAt(i)) % 9_999_991;
  return h + 1;
}

interface CardOut { cid: string; card: Record<string, unknown> & { type: string }; quote: Msg | null; at: number; sentId?: number; failed?: boolean }
