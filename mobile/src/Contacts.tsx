// The phone's address book inside Tamtim, the ways the client asked for:
//  - New chat, one page as in WhatsApp: the ways to start something on top, then everyone you know who is on Tamtim, A to
//    Z, with their own name and picture (one tap opens the chat), then those still to invite.
//  - New group and new family circle: the people first, then the name and picture.
//  - "Add members": WhatsApp's multi-select for a group. Whoever is on Tamtim is added (or invited, when they do
//    not share a chat with you yet); the rest get an invite link by SMS or WhatsApp.
//
// The address book never leaves the phone: see src/addressBook.ts for what is sent and what is not.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, AppState, BackHandler, Image, Linking, Platform, Pressable, ScrollView, SectionList, Share, StyleSheet, View } from 'react-native';
import { TextInput } from './Text';
import * as ImagePicker from 'expo-image-picker';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { callingCode, flagEmoji } from '../../core/phone.ts';
import { api, ApiError, avatarSource, setGroupPhoto, type Chat, type CircleDetail } from './api';
import { API_URL } from './config';
import { deviceCountry, withCountry } from './country';
import { addMoreContacts, contactsAccess, contactsAllowed, findOnTamtim, readDeviceContacts, type Access, type Known, type Unknown } from './addressBook';
import { BroadcastLists } from './Broadcast';
import { e2eeEnabled, getE2ee, openDirect } from './e2ee';
import { toast } from './feedback';
import { iso, isRtl, locale, t } from './i18n';
import { Icon, type IconName } from './icons';
import { preparePhoto } from './media';
import { openChat } from './nav';
import { rememberBook, rememberTyped } from './contactNames';
import { Contact as PhoneContact } from 'expo-contacts';
import { Avatar, Button, Field, Group, Muted, PageBar, Row, Sheet, SheetRow, Txt } from './ui';
import { cardEdge, font, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
/** How many people the server takes in one "add members" call (server/routes/contacts.ts). */
const MAX_ADD = 50;

type Phase = 'asking' | 'denied' | 'reading' | 'ready' | 'failed';
/** A person the server already counts as someone you know (GET /api/people): a circle, a group, or a private chat. */
interface Person { id: number; name: string; via: string; avatarAt?: string | null; chatId: number | null }

/**
 * Reads the address book once and asks the server which of those people are here. Shared by the
 * Contacts screen and the Add-members sheet, so the permission and the waiting look the same in both.
 */
function useContacts(active: boolean) {
  const [phase, setPhase] = useState<Phase>('asking');
  const [here, setHere] = useState<Known[]>([]);
  const [away, setAway] = useState<Unknown[]>([]);
  const [access, setAccess] = useState<Access>('all');
  const started = useRef(false);

  const run = useCallback(async (ask: boolean, quiet = false) => {
    if (!quiet) setPhase('asking');
    if (!(await contactsAllowed(ask))) { setPhase('denied'); setAccess('none'); return; }
    setAccess(await contactsAccess());
    if (!quiet) setPhase('reading');
    try {
      const book = await readDeviceContacts();
      const found = await findOnTamtim(book);
      rememberBook(found.here);
      setHere(found.here); setAway(found.away);
      setPhase('ready');
    } catch (e) { fail(e); setPhase('failed'); }
  }, []);

  // The permission question is only worth opening once the screen is actually on show.
  useEffect(() => { if (active && !started.current) { started.current = true; void run(true); } }, [active, run]);
  // Back from the phone's Settings (access allowed, or widened from "Select Contacts" to all): read the book again.
  useEffect(() => {
    if (!active) return;
    const sub = AppState.addEventListener('change', st => { if (st === 'active' && started.current) void run(false, true); });
    return () => sub.remove();
  }, [active, run]);
  return { phase, here, away, access, retry: () => run(true), reload: () => run(false),
    /** iOS's picker to let Tamtim see more people, then the book read again. */
    addMore: async () => { await addMoreContacts(); await run(false, true); } };
}

/** Does this row answer what was typed? Matched on both names and the number, so a half-typed number works too. */
const matches = (q: string, ...fields: Array<string | undefined>) =>
  !q || fields.some(f => (f ?? '').toLowerCase().includes(q));

/** What stands in for the address book while it is being read, or when the phone has not allowed it. */
function Gate({ phase, onRetry }: { phase: Phase; onRetry: () => void }) {
  const p = usePalette();
  if (phase === 'reading' || phase === 'asking') {
    return <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg }}><ActivityIndicator size="small" color={p.muted} /><Muted>{t.contacts.reading}</Muted></View>;
  }
  // The phone could not hand over its contacts just now. Access IS allowed, so this never asks for it again.
  if (phase === 'failed') {
    return (
      <View style={{ alignItems: 'center', gap: space.md, padding: space.xl }}>
        <Muted style={{ textAlign: 'center', lineHeight: 20 }}>{t.contacts.readFailed}</Muted>
        <Button label={t.tryAgain} kind="soft" onPress={onRetry} style={{ alignSelf: 'stretch', minHeight: 48, borderRadius: 24 }} />
      </View>
    );
  }
  return (
    <View style={{ alignItems: 'center', gap: space.md, padding: space.xl }}>
      <Txt weight="medium" style={{ fontSize: 17, textAlign: 'center' }}>{t.contacts.allow}</Txt>
      <Muted style={{ textAlign: 'center', lineHeight: 20 }}>{phase === 'denied' ? t.contacts.denied : t.contacts.why}</Muted>
      <Button label={phase === 'denied' ? t.contacts.openSettings : t.contacts.allow} onPress={phase === 'denied' ? () => { void Linking.openSettings(); } : onRetry} style={{ alignSelf: 'stretch', minHeight: 48, borderRadius: 24 }} />
    </View>
  );
}

/**
 * iOS 18's "Select Contacts": only the people picked are visible, which is why a list can look nearly empty. Says so,
 * with the system's picker to add more and the way to Settings to allow them all (as WhatsApp does).
 */
export function LimitedNote({ onAddMore }: { onAddMore: () => void }) {
  const p = usePalette();
  return (
    <View style={{ marginHorizontal: space.lg, marginTop: space.md, padding: space.md, borderRadius: 14, backgroundColor: p.fill, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name="you" size={18} color={p.muted} />
        <Txt style={{ flex: 1, fontSize: 14.5, lineHeight: 20 }}>{t.contactsLimited}</Txt>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
        <Pressable onPress={onAddMore} accessibilityRole="button" hitSlop={6} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
          <Txt weight="bold" color="green" style={{ fontSize: 15 }}>{t.contactsAddMore}</Txt>
        </Pressable>
        <Pressable onPress={() => { void Linking.openSettings(); }} accessibilityRole="button" hitSlop={6} style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.5 : 1 })}>
          <Txt numberOfLines={1} color="green" style={{ fontSize: 15 }}>{t.contactsAllowAll}</Txt>
        </Pressable>
      </View>
    </View>
  );
}

/** The round tick of a list where several may be chosen. */
export function Tick({ on }: { on: boolean }) {
  const p = usePalette();
  return (
    <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: on ? p.brand : p.muted + '80', backgroundColor: on ? p.brand : 'transparent' }}>
      {on && <Icon name="check" size={15} color={p.onBrand} strokeWidth={2.4} />}
    </View>
  );
}

/** A person on Tamtim: their own name and picture, with one line under it saying how you know them. */
function KnownRow({ person, second, right, onPress }: { person: { id: number; name: string; avatarAt: string | null }; second: string; right?: React.ReactNode; onPress?: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={person.name}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }, pressed && { backgroundColor: p.pressed }]}>
      <Avatar name={person.name} size={44} photo={avatarSource(person.id, person.avatarAt)} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingEnd: space.lg, borderBottomWidth: Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt numberOfLines={1} style={{ fontSize: 17, lineHeight: 22 }}>{person.name}</Txt>
          {!!second && <Muted numberOfLines={1} style={{ fontSize: 14 }}>{iso(second)}</Muted>}
        </View>
        {right}
      </View>
    </Pressable>
  );
}

/** A number with no account: Invite, then SMS or WhatsApp (the only thing we can offer them is the link). */
/** The invite lists show everyone: drawn a batch at a time as the list is scrolled, so a big address book opens at once. */
export const INVITE_STEP = 150;

/**
 * As WhatsApp: Invite opens a text to this person with the invitation already written. A phone that cannot send
 * texts (no SIM, an iPad, the simulator) offers the share menu instead.
 */
export async function inviteByText(e164: string, text: string) {
  const digits = e164.replace(/[^\d+]/g, '');
  // The system's message composer over the app (as WhatsApp), when this build has it and the phone can text.
  if (requireOptionalNativeModule('ExpoSMS')) {
    try {
      const SMS = await import('expo-sms');
      if (await SMS.isAvailableAsync()) { await SMS.sendSMSAsync([digits], text); return; }
    } catch { /* fall back below */ }
  }
  const sms = `sms:${digits}${Platform.OS === 'ios' ? '&' : '?'}body=${encodeURIComponent(text)}`;
  try { await Linking.openURL(sms); return; } catch { /* no way to text from here: the share menu */ }
  await Share.share({ message: text }).catch(() => {});
}

export function InviteRow({ person, text }: { person: Unknown; text: string }) {
  const p = usePalette();
  const invite = () => inviteByText(person.e164, text);
  return (
    <Pressable onPress={() => { void invite(); }} accessibilityRole="button" accessibilityLabel={`${t.contacts.invite} ${person.name}`}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }, pressed && { backgroundColor: p.pressed }]}>
      <Avatar name={person.name} size={44} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingEnd: space.lg, borderBottomWidth: Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt numberOfLines={1} style={{ fontSize: 17, lineHeight: 22 }}>{person.name}</Txt>
          <Muted numberOfLines={1} style={{ fontSize: 14, writingDirection: 'ltr' }}>{iso(person.raw)}</Muted>
        </View>
        <Txt weight="medium" color="green" style={{ fontSize: 16 }}>{t.contacts.invite}</Txt>
      </View>
    </Pressable>
  );
}

/** The search box of these lists. */
function Find({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, height: ios ? 40 : 48, marginHorizontal: space.lg, marginVertical: space.sm, paddingHorizontal: space.md, borderRadius: ios ? 12 : 24, backgroundColor: p.fill }}>
      <Icon name="search" size={18} color={p.muted} />
      <TextInput value={value} onChangeText={onChange} placeholder={t.contacts.searchPh} placeholderTextColor={p.muted} accessibilityLabel={t.contacts.searchPh} autoCapitalize="none" autoCorrect={false} returnKeyType="search"
        style={{ flex: 1, height: '100%', paddingVertical: 0, fontSize: 16.5, color: p.ink, ...font.regular, textAlign: isRtl ? 'right' : 'left' }} />
      {!!value && <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={t.clearSearch} hitSlop={10}><Icon name="x" size={17} color={p.muted} /></Pressable>}
    </View>
  );
}

const ios = Platform.OS !== 'android';
type Someone = { id: number; name: string; avatarAt: string | null; e164?: string; chatId: number | null; second: string };
type Entry = Someone | Unknown;
type Section = { title: string; data: Entry[]; invite?: boolean };
const isSomeone = (x: Entry): x is Someone => 'chatId' in x;
/** Where the page may be opened: on the list, or straight on one of the ways to start something. */
/** The A–Z strip at the side of an iPhone contact list. Touching it, or sliding along it, picks a letter. */
function LetterIndex({ letters, onPick }: { letters: string[]; onPick: (i: number) => void }) {
  const p = usePalette();
  const box = useRef({ y: 0, h: 1 });
  const strip = useRef<ComponentRef<typeof View>>(null);
  const last = useRef(-1);
  const at = (pageY: number) => {
    const i = Math.max(0, Math.min(letters.length - 1, Math.floor(((pageY - box.current.y) / box.current.h) * letters.length)));
    if (i !== last.current) { last.current = i; onPick(i); }
  };
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, bottom: 0, end: 0, justifyContent: 'center' }}>
      <View ref={strip} onLayout={() => strip.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => { box.current = { y, h: Math.max(1, h) }; })}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
        onResponderGrant={e => { last.current = -1; at(e.nativeEvent.pageY); }} onResponderMove={e => at(e.nativeEvent.pageY)}
        accessibilityRole="adjustable" accessibilityLabel={t.contacts.onTamtim}
        style={{ paddingHorizontal: 3, paddingVertical: 4 }}>
        {letters.map(l => <Txt key={l} weight="medium" style={{ fontSize: 11.5, lineHeight: 15, color: p.green, textAlign: 'center' }}>{l}</Txt>)}
      </View>
    </View>
  );
}

export type StartAt = 'list' | 'group' | 'circle' | 'number' | 'join' | 'broadcast';
type View_ = 'list' | 'people' | 'name' | 'number' | 'join';
const letterOf = (name: string) => { const c = (name.trim()[0] ?? '#').toLocaleUpperCase(locale()); return /\p{L}/u.test(c) ? c : '#'; };

export function NewChat({ start = 'list', onBack }: { start?: StartAt; onBack: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { phase, here, away, retry, access, addMore, reload: again } = useContacts(true);
  const [view, setView] = useState<View_>(start === 'group' || start === 'circle' ? 'people' : start === 'number' || start === 'join' ? start : 'list');
  const [kind, setKind] = useState<'group' | 'circle'>(start === 'circle' ? 'circle' : 'group');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Someone[]>([]);
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<{ uri: string; type: string; w: number; h: number } | null>(null);
  const [field, setField] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [broadcast, setBroadcast] = useState(start === 'broadcast');
  // The people Tamtim already knows you know: everyone in your circles and groups, and everyone you have a private
  // chat with. That last part is what keeps someone you started a chat with by number in this list even when their
  // number was never in your address book.
  const [known, setKnown] = useState<Person[]>([]);
  useEffect(() => { api<Person[]>('/people').then(setKnown).catch(() => {}); }, []);
  const q = query.trim().toLowerCase();
  const rows = useMemo<Someone[]>(() => {
    const fromBook = here.map(x => ({ id: x.id, name: x.name, avatarAt: x.avatarAt, e164: x.e164, chatId: null as number | null,
      second: x.contactName && x.contactName !== x.name ? x.contactName : x.e164 }));
    const seen = new Set(fromBook.map(x => x.id));
    const fromTamtim = known.filter(x => !seen.has(x.id))
      .map(x => ({ id: x.id, name: x.name, avatarAt: x.avatarAt ?? null, e164: undefined, chatId: x.chatId, second: x.via || '' }));   // no "Private chat" line under a name (WhatsApp shows none)
    return [...fromBook, ...fromTamtim].sort((a, b) => a.name.localeCompare(b.name, locale()));
  }, [here, known]);
  const mine = useMemo(() => rows.filter(x => matches(q, x.name, x.second)), [rows, q]);
  const rest = useMemo(() => away.filter(x => matches(q, x.name, x.raw, x.e164)), [away, q]);
  const inviteText = t.contacts.inviteText.replace('{link}', API_URL);
  // A whole number typed into the search, belonging to nobody in the list: it can be written to as it is.
  const typed = /^[+\d][\d\s()-]{6,}$/.test(query.trim()) && mine.length === 0 ? query.trim() : '';

  const step = (to: View_) => { setError(''); setQuery(''); setView(to); };
  const back = () => {
    if (view === 'name') { step('people'); return; }
    if (view === 'list' || start !== 'list') { onBack(); return; }
    setChosen([]); setField(''); step('list');
  };
  useEffect(() => {
    if (view === 'list') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [view]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Open a chat that may be brand new: its row is fetched from the chat list, the way the home screen does. */
  async function go(id: number) {
    const row = (await api<Chat[]>('/circles').catch(() => [])).find(c => c.id === id);
    if (!row) { toast(t.failed); return; }
    onBack(); setTimeout(() => openChat(row), ios ? 350 : 50);   // this page goes first, so back from the chat is the list
  }
  async function open(x: Someone) {
    if (busy) return;
    setBusy(true);
    // Three ways in, in the order of what is known about this row: the chat we already have; the number from the address
    // book; or their id, which the server accepts only for someone you share a group with.
    try { await go(x.chatId ?? (await openDirect(x.e164 ? { phone: x.e164 } : { userId: x.id })).id); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  // A typed number with no account: offered an invitation by text, as WhatsApp does.
  const [notHere, setNotHere] = useState<string | null>(null);
  async function submit(what: 'number' | 'join', value: string) {
    if (!value.trim() || busy) return;
    setBusy(true); setError(''); setNotHere(null);
    try {
      // A number typed without "+" or "00" is read in this phone's country, as at sign-in (#19).
      const r = what === 'number' ? await openDirect({ phone: withCountry(value.trim()) }) : await api<{ id: number }>('/circles/join', { body: { code: value.trim() } });
      // Started by typing a number: the chat goes by that number until it is saved in the contacts (WhatsApp).
      if (what === 'number') { const e164 = withCountry(value.trim()); if (e164.startsWith('+')) rememberTyped(r.id, e164); }
      await go(r.id);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      if (code === 'user_not_found' && what === 'number') setNotHere(withCountry(value.trim()));
      const words = code === 'user_not_found' ? `${t.errUserNotFound}. ${t.notRegisteredHint}` : code === 'invalid_invite' ? t.errInvalidInvite : code === 'offline' ? t.offline : t.failed;
      if (view === 'list') toast(words); else setError(words);
    } finally { setBusy(false); }
  }
  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true); setError('');
    try {
      // As on the web: with encryption on, a group is encrypted; a family circle stays readable by the server (the memory
      // features need it). Chosen here, once, never changed.
      const enc = e2eeEnabled() && kind === 'group';
      const { id } = await api<{ id: number }>('/circles', { body: { name: name.trim(), kind, ...(enc ? { encrypted: true } : {}) } });
      // It exists from here on: a member or a picture that fails is said, and never loses the group.
      if (chosen.length) {
        await api(`/circles/${id}/members`, { body: { phones: chosen.filter(x => x.e164).map(x => x.e164), userIds: chosen.filter(x => !x.e164).map(x => x.id) } }).catch(fail);
      }
      if (enc) getE2ee()?.startChat(id).catch(() => undefined);
      if (photo) {
        await preparePhoto({ uri: photo.uri, name: 'group.jpg', type: photo.type, isVideo: false, w: photo.w, h: photo.h }, 'standard').then(x => setGroupPhoto(id, x)).catch(fail);
      }
      await go(id);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function pickPhoto() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, allowsEditing: true, aspect: [1, 1],
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible }).catch(() => null);
    const a = r && !r.canceled ? r.assets[0] : null;
    if (a) setPhoto({ uri: a.uri, type: a.mimeType ?? 'image/jpeg', w: a.width, h: a.height });
  }
  const toggle = (x: Someone) => setChosen(c => (c.some(y => y.id === x.id) ? c.filter(y => y.id !== x.id) : c.length < MAX_ADD ? [...c, x] : c));

  const ways: Array<[IconName, string, () => void]> = [
    ['group', t.newGroup, () => { setKind('group'); step('people'); }],
    ['home', t.newFamilyCircle, () => { setKind('circle'); step('people'); }],
    ['phone', t.contactPhone, () => step('number')],
    // WhatsApp's "New contact": the phone's own form; once saved, the book is read again and the person is in the list.
    ['you', t.newContact, () => { void PhoneContact.presentCreateForm({}).then(made => { if (made) void again(); }).catch(e => { console.warn('[contact] new', (e as Error)?.message); toast(t.failed); }); }],
    ['megaphone', t.priv.broadcast, () => setBroadcast(true)],
  ];
  const letters = useMemo(() => {
    const out: Array<{ title: string; data: Someone[] }> = [];
    for (const x of mine) { const l = letterOf(x.name); if (out.length && out[out.length - 1].title === l) out[out.length - 1].data.push(x); else out.push({ title: l, data: [x] }); }
    return out;
  }, [mine]);
  // The people not on Tamtim are the list's last section, drawn like the rest as they scroll in (QA #93). They were drawn
  // all at once under the list, 150 more each time its end came near, and a quick scroll through a big address book held
  // the Oppo for ten seconds until Android closed the app.
  const sections = useMemo<Section[]>(() => (view === 'list' && rest.length ? [...letters, { title: t.contacts.others, data: rest, invite: true }] : letters), [letters, rest, view]);
  const listRef = useRef<SectionList<Entry, Section>>(null);
  const picking = view === 'people';
  const title = view === 'list' ? t.newChatTitle : view === 'number' ? t.newChat : view === 'join' ? t.joinWithInvite : kind === 'group' ? t.newGroup : t.newFamilyCircle;
  const pill = { minHeight: 50, borderRadius: 25 };

  return (
    <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}><PageBar title={title} onBack={back} /></View>
        {(picking || view === 'name') && (
          // Next, then Create, in the corner of the bar, as WhatsApp has them.
          <Pressable onPress={() => { if (picking) step('name'); else if (name.trim() && !busy) void create(); }} accessibilityRole="button" accessibilityState={{ disabled: view === 'name' && (!name.trim() || busy) }} hitSlop={8}
            style={{ position: 'absolute', end: space.lg, height: 44, justifyContent: 'center' }}>
            {view === 'name' && busy ? <ActivityIndicator color={p.green} />
              : <Txt weight="medium" style={{ fontSize: 17, color: view === 'name' && !name.trim() ? p.muted : p.green }}>{picking ? t.next : t.create}</Txt>}
          </Pressable>
        )}
      </View>

      {(view === 'list' || picking) && (
        <>
          <Find value={query} onChange={setQuery} />
          {picking && chosen.length > 0 && (
            // Who is in so far; a tap takes them out again.
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm }}>
              {chosen.map(x => (
                <Pressable key={x.id} onPress={() => toggle(x)} accessibilityRole="button" accessibilityLabel={`${t.removeMember}: ${x.name}`} style={{ width: 62, alignItems: 'center', gap: 4 }}>
                  <View>
                    <Avatar name={x.name} size={54} photo={avatarSource(x.id, x.avatarAt)} />
                    <View style={{ position: 'absolute', end: -2, bottom: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: p.mutedFill, borderWidth: 2, borderColor: p.paper, alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={10} color="#fff" strokeWidth={3} /></View>
                  </View>
                  <Txt numberOfLines={1} style={{ fontSize: 12.5 }}>{x.name.trim().split(/\s+/)[0]}</Txt>
                </Pressable>
              ))}
            </ScrollView>
          )}
          <View style={{ flex: 1 }}>
          <SectionList ref={listRef}
            onScrollToIndexFailed={e => listRef.current?.getScrollResponder()?.scrollTo({ y: e.averageItemLength * e.index, animated: false })}
            sections={sections} keyExtractor={x => (isSomeone(x) ? String(x.id) : `+${x.e164}`)} stickySectionHeadersEnabled={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            contentContainerStyle={{ paddingBottom: inset.bottom + space.xl }}
            ListHeaderComponent={
              <>
                {view === 'list' && !q && ways.map(([icon, label, press]) => (
                  <Pressable key={label} onPress={press} accessibilityRole="button" accessibilityLabel={label}
                    style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }, pressed && { backgroundColor: p.pressed }]}>
                    <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: ios ? p.greenSoft : p.brand }}><Icon name={icon} size={22} color={ios ? p.onSoft : p.onBrand} /></View>
                    <View style={{ flex: 1, minHeight: 58, justifyContent: 'center', borderBottomWidth: Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}><Txt style={{ fontSize: 17 }}>{label}</Txt></View>
                  </Pressable>
                ))}
                {!!typed && <Row icon="phone" action label={typed} sub={t.startChat} onPress={() => { void submit('number', typed); }} />}
                {view === 'list' && !q && access === 'limited' && <LimitedNote onAddMore={() => { void addMore(); }} />}
                {mine.length > 0 && !q && <Txt weight="medium" style={{ fontSize: 14, color: p.muted, paddingHorizontal: space.lg, paddingTop: space.lg }}>{t.contacts.onTamtim}</Txt>}
              </>
            }
            renderSectionHeader={({ section }) => section.invite
              ? <Txt weight="medium" style={{ fontSize: 14, color: p.muted, paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: 2 }}>{section.title}</Txt>
              : <Txt weight="medium" style={{ fontSize: 13.5, color: p.muted, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: 2 }}>{section.title}</Txt>}
            renderItem={({ item }) => !isSomeone(item) ? <InviteRow person={item} text={inviteText} />
              : picking
              ? <KnownRow person={item} second={item.second} onPress={() => toggle(item)} right={<Tick on={chosen.some(x => x.id === item.id)} />} />
              : <KnownRow person={item} second={item.second} onPress={() => { void open(item); }} />}
            ListFooterComponent={
              <>
                {phase !== 'ready' && <Gate phase={phase} onRetry={retry} />}
                {phase === 'ready' && !q && rows.length === 0 && <Muted style={{ textAlign: 'center', padding: space.xl, lineHeight: 20 }}>{t.contacts.noneTitle}</Muted>}
                {!!q && mine.length === 0 && (picking || rest.length === 0) && !typed && <Muted style={{ textAlign: 'center', padding: space.xl }}>{t.contacts.searchNone}</Muted>}
                {phase === 'ready' && view === 'list' && <Muted style={{ fontSize: 12.5, lineHeight: 17, padding: space.lg }}>{t.contacts.privacy}</Muted>}
              </>
            } />
          {/* The letters down the side, as on iPhone: a touch or a slide jumps to that letter. */}
          {ios && !q && letters.length > 2 && <LetterIndex letters={letters.map(l => l.title)}
            onPick={i => listRef.current?.scrollToLocation({ sectionIndex: i, itemIndex: 0, viewOffset: 0, animated: false })} />}
          </View>
        </>
      )}

      {view === 'name' && (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: p.inset }} contentContainerStyle={{ flexGrow: 1, padding: space.lg, gap: space.xl, paddingBottom: Math.max(inset.bottom, space.lg) }}>
            {/* WhatsApp's: the photo and the name together in one white card, no underline. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 14, backgroundColor: p.card, ...cardEdge(p) }}>
              <Pressable onPress={() => { void pickPhoto(); }} accessibilityRole="button" accessibilityLabel={t.changePhoto} style={{ width: 56, height: 56, borderRadius: 28, overflow: 'hidden', backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}>
                {photo ? <Image source={{ uri: photo.uri }} style={{ width: 56, height: 56 }} /> : <Icon name="camera" size={24} color={p.muted} />}
              </Pressable>
              <View style={{ flex: 1 }}>
                <TextInput value={name} onChangeText={setName} autoFocus maxLength={60} placeholder={kind === 'group' ? t.groupNameHint : t.circleName} accessibilityLabel={kind === 'group' ? t.groupNameHint : t.circleName}
                  placeholderTextColor={p.muted} selectionColor={p.brand} returnKeyType="done" onSubmitEditing={() => { void create(); }}
                  style={{ height: 48, fontSize: 18, ...font.regular, color: p.ink, textAlign: isRtl ? 'right' : 'left' }} />
              </View>
            </View>
            {kind === 'circle' && <Muted style={{ lineHeight: 19 }}>{t.kindCircle}</Muted>}
            {chosen.length > 0 && (
              <Group title={`${t.infoMembers}: ${chosen.length}`} note={t.contacts.addNote}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md, padding: space.lg }}>
                  {chosen.map(x => (
                    <View key={x.id} style={{ width: 62, alignItems: 'center', gap: 4 }}>
                      <Avatar name={x.name} size={54} photo={avatarSource(x.id, x.avatarAt)} />
                      <Txt numberOfLines={1} style={{ fontSize: 12.5 }}>{x.name.trim().split(/\s+/)[0]}</Txt>
                    </View>
                  ))}
                </View>
              </Group>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {(view === 'number' || view === 'join') && (
        <View style={{ padding: space.lg, gap: space.lg }}>
          <Field value={field} onChange={v => { setField(v); setError(''); setNotHere(null); }} autoFocus invalid={!!error} maxLength={60} returnKeyType="done" onSubmitEditing={() => { void submit(view, field); }}
            placeholder={view === 'number' ? `${flagEmoji(deviceCountry())} +${callingCode(deviceCountry())} …` : t.inviteCode} keyboardType={view === 'number' ? 'phone-pad' : 'default'} autoCapitalize="none" />
          {view === 'number' && <Muted>{t.phoneCountryHint.replace('{code}', `+${callingCode(deviceCountry())}`)}</Muted>}
          {view === 'join' && <Muted>{t.joinExplain}</Muted>}
          {!!error && <Txt size="small" color="danger" accessibilityRole="alert">{error}</Txt>}
          {view === 'number' && !!notHere && <Button label={t.firstInvite} icon="send" kind="ghost" onPress={() => { void inviteByText(notHere, t.contacts.inviteText.replace('{link}', API_URL)); }} style={pill} />}
          <Button label={view === 'number' ? t.startChat : t.join} onPress={() => { void submit(view, field); }} busy={busy} disabled={!field.trim()} style={pill} />
        </View>
      )}
      <BroadcastLists open={broadcast} onClose={() => { setBroadcast(false); if (start === 'broadcast') onBack(); }} />
    </View>
  );
}

/**
 * "Add members": the contacts who are on Tamtim with a tick beside each, and the rest with an invite button.
 * Ticking is only half the story — the server decides whether each person joins at once or is invited to (see
 * POST /api/circles/:id/members), and what it did is said back here in plain words.
 */
export function AddMembers({ chat, detail, reload, startOpen }: { /** On its own page, where coming here was the asking. */ startOpen?: boolean; chat: Chat; detail: CircleDetail; reload: () => void }) {
  const p = usePalette();
  // Group info opens on Members, so nothing here may read the address book until it is asked for: otherwise the
  // phone's contacts question would appear the moment anyone looked at a group. One tap, then the permission.
  const [open, setOpen] = useState(!!startOpen);
  const { phase, here, away, retry, reload: again } = useContacts(open);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const q = query.trim().toLowerCase();
  const inMembers = useMemo(() => new Set(detail.members.map(m => m.id)), [detail.members]);
  const mine = useMemo(() => here.filter(x => !inMembers.has(x.id) && matches(q, x.name, x.contactName, x.e164)), [here, inMembers, q]);
  const rest = useMemo(() => away.filter(x => matches(q, x.name, x.raw, x.e164)), [away, q]);
  const inviteText = detail.inviteCode
    ? t.inviteText.replace('{name}', detail.name).replace('{link}', `${API_URL}/#/join/${detail.inviteCode}`)
    : t.contacts.inviteText.replace('{link}', API_URL);

  const toggle = (id: number) => setChosen(s => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else if (n.size < MAX_ADD) n.add(id);
    return n;
  });

  const [inviteN, setInviteN] = useState(INVITE_STEP);
  async function add() {
    setBusy(true); setSaid('');
    try {
      const r = await api<{ added: unknown[]; invited: unknown[]; already: unknown[]; full: unknown[] }>(
        // By the numbers in the address book: an id alone is only accepted for someone you already share a chat with, so
        // anyone else (the people who should get an invitation) would be refused without a word.
        `/circles/${chat.id}/members`, { body: { phones: here.filter(x => chosen.has(x.id)).map(x => x.e164) } });
      const lines: string[] = [];
      if (r.added.length) lines.push(t.contacts.resAdded.replace('{n}', String(r.added.length)));
      if (r.invited.length) lines.push(t.contacts.resInvited.replace('{n}', String(r.invited.length)));
      if (r.already.length) lines.push(t.contacts.resAlready.replace('{n}', String(r.already.length)));
      if (r.full.length) lines.push(t.contacts.resFull.replace('{n}', String(r.full.length)));
      setSaid(lines.join(' · '));
      setChosen(new Set());
      reload();
      void again();   // the people just added leave the list, without asking for the permission a second time
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  const edge = { marginHorizontal: -space.lg };   // the rows run to the edges of the page
  return (
    <View style={{ gap: space.md }}>
      <Muted style={{ lineHeight: 19, fontSize: 13.5 }}>{t.contacts.addNote}</Muted>
      {!open ? (
        <Button label={t.contacts.open} kind="soft" icon="group" onPress={() => setOpen(true)} />
      ) : phase !== 'ready' ? <Gate phase={phase} onRetry={retry} /> : (
        <>
          {here.length + away.length > 8 && <View style={edge}><Find value={query} onChange={setQuery} /></View>}
          {!!said && <Txt size="small" color="green" accessibilityRole="alert">{said}</Txt>}
          <View style={edge}>
            {mine.map(x => <KnownRow key={x.id} person={x} second={x.contactName && x.contactName !== x.name ? x.contactName : x.e164} onPress={() => toggle(x.id)} right={<Tick on={chosen.has(x.id)} />} />)}
          </View>
          {mine.length === 0 && <Muted>{q ? t.contacts.searchNone : here.length > 0 ? t.contacts.allHere : t.contacts.noneTitle}</Muted>}
          {here.length > 0 && <Button label={t.contacts.addBtn.replace('{n}', String(chosen.size))} busy={busy} disabled={chosen.size === 0} onPress={() => { void add(); }} style={{ minHeight: 50, borderRadius: 25 }} />}
          {rest.length > 0 && (
            <View style={edge}>
              <Txt weight="medium" style={{ fontSize: 14, color: p.muted, paddingHorizontal: space.lg, paddingVertical: space.xs }}>{t.contacts.others}</Txt>
              {rest.slice(0, inviteN).map(x => <InviteRow key={x.e164} person={x} text={inviteText} />)}
              {rest.length > inviteN && (
                <Pressable onPress={() => setInviteN(n => n + INVITE_STEP)} accessibilityRole="button" style={({ pressed }) => ({ paddingHorizontal: space.lg, paddingVertical: space.md, opacity: pressed ? 0.6 : 1 })}>
                  <Txt weight="medium" color="green" style={{ fontSize: 16 }}>{t.seeAll} ({rest.length - inviteN})</Txt>
                </Pressable>
              )}
            </View>
          )}
          <Muted style={{ fontSize: 12.5, lineHeight: 17 }}>{t.contacts.privacy}</Muted>
        </>
      )}
    </View>
  );
}
