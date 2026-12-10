// The phone's address book inside Tamtim, the two ways the client asked for:
//  - Contacts: the people you already know who are on Tamtim, with their own name and picture. One tap opens
//    the chat with them (or starts it), so starting a chat no longer means typing a phone number.
//  - "Add members": WhatsApp's multi-select for a group. Whoever is on Tamtim is added (or invited, when they do
//    not share a chat with you yet); the rest get an invite link by SMS or WhatsApp.
//
// The address book never leaves the phone: see src/addressBook.ts for what is sent and what is not.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, avatarSource, type Chat, type CircleDetail } from './api';
import { API_URL } from './config';
import { contactsAllowed, findOnTamtim, readDeviceContacts, type Known, type Unknown } from './addressBook';
import { openDirect } from './e2ee';
import { toast } from './feedback';
import { iso, t } from './i18n';
import { Icon } from './icons';
import { openChat } from './nav';
import { Avatar, Button, Card, EmptyState, Field, IconButton, ListSkeleton, Muted, Press, SectionLabel, Sheet, SheetRow, Txt } from './ui';
import { NATIVE_DRIVER, font, radius, space, usePalette } from './theme';
import { motionOn } from './prefs';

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
  const started = useRef(false);

  const run = useCallback(async (ask: boolean) => {
    setPhase('asking');
    if (!(await contactsAllowed(ask))) { setPhase('denied'); return; }
    setPhase('reading');
    try {
      const book = await readDeviceContacts();
      const found = await findOnTamtim(book);
      setHere(found.here); setAway(found.away);
      setPhase('ready');
    } catch (e) { fail(e); setPhase('failed'); }
  }, []);

  // The permission question is only worth opening once the screen is actually on show.
  useEffect(() => { if (active && !started.current) { started.current = true; void run(true); } }, [active, run]);
  return { phase, here, away, retry: () => run(true), reload: () => run(false) };
}

/** Does this row answer what was typed? Matched on both names and the number, so a half-typed number works too. */
const matches = (q: string, ...fields: Array<string | undefined>) =>
  !q || fields.some(f => (f ?? '').toLowerCase().includes(q));

/** The card that stands in for the list while there is nothing to show: the permission question, or the waiting. */
function Gate({ phase, onRetry }: { phase: Phase; onRetry: () => void }) {
  const p = usePalette();
  const waiting = phase === 'reading' || phase === 'asking';
  // A soft ring that keeps widening around the icon while the address book is read: alive, without a spinner.
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!waiting || !motionOn()) return;
    const l = Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER }));
    l.start();
    return () => { l.stop(); ring.setValue(0); };
  }, [waiting, ring]);
  return (
    <View style={{ gap: space.xl }}>
      <Card style={{ alignItems: 'center', paddingVertical: space.xl + 4, paddingHorizontal: space.xl, gap: space.md }}>
        <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
          {waiting && (
            <Animated.View style={{ position: 'absolute', width: 96, height: 96, borderRadius: 48, borderWidth: 2, borderColor: p.gold,
              opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1.15] }) }] }} />
          )}
          <View style={{ width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}>
            <Icon name={waiting ? 'group' : 'lock'} size={32} color={p.onBrand} />
          </View>
        </View>
        <Txt weight="heavy" style={{ fontSize: 20, lineHeight: 27, textAlign: 'center' }}>{waiting ? t.contacts.reading : t.contacts.allow}</Txt>
        <Muted style={{ textAlign: 'center', lineHeight: 21, fontSize: 14.5 }}>{t.contacts.why}</Muted>
        {phase === 'denied' && <Muted style={{ textAlign: 'center', lineHeight: 21, fontSize: 14.5 }}>{t.contacts.denied}</Muted>}
        {!waiting && (
          <View style={{ alignSelf: 'stretch', gap: space.sm, marginTop: space.sm }}>
            <Button label={t.contacts.allow} onPress={onRetry} />
            {phase === 'denied' && <Button label={t.contacts.openSettings} kind="ghost" onPress={() => { void Linking.openSettings(); }} />}
          </View>
        )}
      </Card>
      {/* Where the people will appear, faintly. */}
      {waiting && <View style={{ opacity: 0.5 }}><ListSkeleton rows={4} /></View>}
    </View>
  );
}

/** A person on Tamtim: their own name and picture, with one line under it saying how you know them. */
function KnownRow({ person, second, right, onPress }: { person: { id: number; name: string; avatarAt: string | null }; second: string; right?: React.ReactNode; onPress?: () => void }) {
  const p = usePalette();
  return (
    <Press onPress={onPress} label={person.name}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}>
      <Avatar name={person.name} size={48} photo={avatarSource(person.id, person.avatarAt)} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt numberOfLines={1} style={{ fontSize: 16.5, ...font.bold }}>{person.name}</Txt>
        <Muted numberOfLines={1} style={{ fontSize: 13.5 }}>{iso(second)}</Muted>
      </View>
      {right ?? (
        <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}>
          <Icon name="chats" size={18} color={p.onBrand} />
        </View>
      )}
    </Press>
  );
}

/** A number with no account: one Invite button, then SMS or WhatsApp (the only thing we can offer them is the link). */
function InviteRow({ person, text }: { person: Unknown; text: string }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const digits = person.e164.replace(/[^\d+]/g, '');
  const wa = digits.replace(/^\+/, '');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}>
      <Avatar name={person.name} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt numberOfLines={1} style={{ fontSize: 16, ...font.medium }}>{person.name}</Txt>
        <Muted numberOfLines={1} style={{ fontSize: 13.5, writingDirection: 'ltr' }}>{iso(person.raw)}</Muted>
      </View>
      <Press label={`${t.contacts.invite} ${person.name}`} onPress={() => setOpen(true)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1.2, borderColor: p.gold }}>
        <Icon name="plus" size={14} color={p.goldDark} />
        <Txt size="small" weight="heavy" style={{ color: p.goldDark }}>{t.contacts.invite}</Txt>
      </Press>
      <Sheet open={open} onClose={() => setOpen(false)} title={`${t.contacts.invite} ${person.name}`}>
        <SheetRow icon="envelope" label="SMS" chevron onPress={() => { setOpen(false); void Linking.openURL(`sms:${digits}${Platform.OS === 'ios' ? '&' : '?'}body=${encodeURIComponent(text)}`); }} />
        <SheetRow icon="chats" label="WhatsApp" chevron onPress={() => { setOpen(false); void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`); }} />
      </Sheet>
    </View>
  );
}

const divider = (p: { line: string }) => ({ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line });

/** Contacts: the people you know who are on Tamtim, and below them the ones still to invite. */
export function Contacts({ onBack }: { onBack: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { phase, here, away, retry } = useContacts(true);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  // The people Tamtim already knows you know: everyone in your circles and groups, and everyone you have a private
  // chat with. That last part is what keeps someone you started a chat with by number in this list even when their
  // number was never in your address book.
  const [known, setKnown] = useState<Person[]>([]);
  useEffect(() => { api<Person[]>('/people').then(setKnown).catch(() => {}); }, []);
  const q = query.trim().toLowerCase();
  const rows = useMemo(() => {
    const fromBook = here.map(x => ({ id: x.id, name: x.name, avatarAt: x.avatarAt, e164: x.e164, chatId: null as number | null,
      second: x.contactName && x.contactName !== x.name ? x.contactName : x.e164 }));
    const seen = new Set(fromBook.map(x => x.id));
    const fromTamtim = known.filter(x => !seen.has(x.id))
      .map(x => ({ id: x.id, name: x.name, avatarAt: x.avatarAt ?? null, e164: undefined, chatId: x.chatId, second: x.via || t.contacts.viaChat }));
    return [...fromBook, ...fromTamtim].sort((a, b) => a.name.localeCompare(b.name));
  }, [here, known]);
  const mine = useMemo(() => rows.filter(x => matches(q, x.name, x.second)), [rows, q]);
  const rest = useMemo(() => away.filter(x => matches(q, x.name, x.raw, x.e164)), [away, q]);
  const inviteText = t.contacts.inviteText.replace('{link}', API_URL);

  async function open(person: { id: number; name: string; e164?: string; chatId?: number | null }) {
    setBusy(person.id);
    try {
      // Three ways in, in the order of what is known about this row: the chat we already have; the number from the
      // address book, as "New chat" does; or their id, which the server accepts only for someone you share a group
      // with. The chat may be brand new, so its row is fetched from the chat list the way the home screen does.
      const id = person.chatId ?? (await openDirect(person.e164 ? { phone: person.e164 } : { userId: person.id })).id;
      const row = (await api<Chat[]>('/circles').catch(() => [])).find(c => c.id === id);
      if (row) openChat(row); else toast(t.failed);
    } catch (e) { fail(e); } finally { setBusy(null); }
  }

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <View style={{ paddingTop: inset.top + 4, paddingHorizontal: space.sm }}>
        <IconButton name="arrow-back" label={t.back} onPress={onBack} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, paddingTop: 0, gap: space.lg, paddingBottom: space.xxl * 2 }}>
        <View style={{ gap: 4 }}>
          <Txt weight="heavy" accessibilityRole="header" style={{ fontSize: 32, lineHeight: 40, letterSpacing: -0.4 }}>{t.contacts.title}</Txt>
          <Muted style={{ fontSize: 15 }}>{t.contacts.sub}</Muted>
        </View>
        {phase !== 'ready' ? <Gate phase={phase} onRetry={retry} /> : (
          <>
            {rows.length + away.length > 8 && <Field value={query} onChange={setQuery} icon="search" placeholder={t.contacts.searchPh} autoCapitalize="none" />}
            {rows.length === 0 && away.length === 0 ? <Muted>{t.contacts.emptyBook}</Muted> : null}
            {rows.length === 0 && away.length > 0 && (
              <EmptyState icon="group" title={t.contacts.noneTitle} body={t.contacts.noneBody} />
            )}
            {mine.length > 0 && (
              <View style={{ gap: space.sm }}>
                <SectionLabel>{`${t.contacts.onTamtim} · ${mine.length}`}</SectionLabel>
                <Card padded={false}>
                  {mine.map((x, i) => (
                    <View key={x.id} style={i > 0 ? divider(p) : undefined}>
                      <KnownRow person={x} second={x.second} onPress={() => { void open(x); }}
                        right={busy === x.id ? <ActivityIndicator size="small" color={p.green} /> : undefined} />
                    </View>
                  ))}
                </Card>
              </View>
            )}
            {rest.length > 0 && (
              <View style={{ gap: space.sm }}>
                <SectionLabel>{`${t.contacts.others} · ${rest.length}`}</SectionLabel>
                <Card padded={false}>
                  {rest.map((x, i) => (
                    <View key={x.e164} style={i > 0 ? divider(p) : undefined}><InviteRow person={x} text={inviteText} /></View>
                  ))}
                </Card>
              </View>
            )}
            {!!q && mine.length === 0 && rest.length === 0 && <Muted>{t.contacts.searchNone}</Muted>}
            <Muted style={{ fontSize: 12, lineHeight: 17 }}>{t.contacts.privacy}</Muted>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * "Add members": the contacts who are on Tamtim with a tick beside each, and the rest with an invite button.
 * Ticking is only half the story — the server decides whether each person joins at once or is invited to (see
 * POST /api/circles/:id/members), and what it did is said back here in plain words.
 */
export function AddMembers({ chat, detail, reload }: { chat: Chat; detail: CircleDetail; reload: () => void }) {
  const p = usePalette();
  // Group info opens on Members, so nothing here may read the address book until it is asked for: otherwise the
  // phone's contacts question would appear the moment anyone looked at a group. One tap, then the permission.
  const [open, setOpen] = useState(false);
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

  return (
    <View style={{ gap: space.md }}>
      <View style={{ gap: 4 }}>
        <Txt weight="medium">{t.contacts.addHead}</Txt>
        <Muted style={{ lineHeight: 19, fontSize: 13 }}>{t.contacts.addNote}</Muted>
      </View>
      {!open ? (
        <Button label={t.contacts.open} kind="soft" icon="group" onPress={() => setOpen(true)} />
      ) : phase !== 'ready' ? <Gate phase={phase} onRetry={retry} /> : (
        <>
          {here.length + away.length > 8 && <Field value={query} onChange={setQuery} icon="search" placeholder={t.contacts.searchPh} autoCapitalize="none" />}
          {!!said && <Txt size="small" color="green" accessibilityRole="alert">{said}</Txt>}
          {mine.length > 0 && (
            <Card padded={false}>
              {mine.map((x, i) => (
                <View key={x.id} style={i > 0 ? divider(p) : undefined}>
                  <KnownRow person={x} second={x.contactName && x.contactName !== x.name ? x.contactName : x.e164} onPress={() => toggle(x.id)}
                    right={
                      <View style={{ width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center',
                        borderWidth: 1.5, borderColor: chosen.has(x.id) ? p.brand : p.line, backgroundColor: chosen.has(x.id) ? p.brand : 'transparent' }}>
                        {chosen.has(x.id) && <Icon name="check" size={15} color={p.onBrand} />}
                      </View>
                    } />
                </View>
              ))}
            </Card>
          )}
          {mine.length === 0 && <Muted>{q ? t.contacts.searchNone : here.length > 0 ? t.contacts.allHere : t.contacts.noneTitle}</Muted>}
          <Button label={t.contacts.addBtn.replace('{n}', String(chosen.size))} icon="plus" busy={busy} disabled={chosen.size === 0} onPress={() => { void add(); }} />
          {rest.length > 0 && (
            <View style={{ gap: space.sm }}>
              <SectionLabel>{`${t.contacts.others} · ${rest.length}`}</SectionLabel>
              <Card padded={false}>
                {rest.slice(0, 50).map((x, i) => (
                  <View key={x.e164} style={i > 0 ? divider(p) : undefined}><InviteRow person={x} text={inviteText} /></View>
                ))}
              </Card>
            </View>
          )}
          <Muted style={{ fontSize: 12, lineHeight: 17 }}>{t.contacts.privacy}</Muted>
        </>
      )}
    </View>
  );
}
