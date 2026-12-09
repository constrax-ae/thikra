// The phone's address book inside Tamtim, the two ways the client asked for:
//  - Contacts: the people you already know who are on Tamtim, with their own name and picture. One tap opens
//    the chat with them (or starts it), so starting a chat no longer means typing a phone number.
//  - "Add members": WhatsApp's multi-select for a group. Whoever is on Tamtim is added (or invited, when they do
//    not share a chat with you yet); the rest get an invite link by SMS or WhatsApp.
//
// The address book never leaves the phone: see src/contacts.ts for what is sent and what is not.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, avatarSource, type Chat, type CircleDetail } from './api';
import { API_URL } from './config';
import { contactsAllowed, findOnTamtim, readDeviceContacts, type Known, type Unknown } from './addressBook';
import { openDirect } from './e2ee';
import { toast } from './feedback';
import { iso, t } from './i18n';
import { Icon } from './icons';
import { openChat } from './nav';
import { Avatar, Button, Card, EmptyState, Field, IconButton, ListSkeleton, Muted, Press, SectionLabel, Txt } from './ui';
import { radius, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
/** How many people the server takes in one "add members" call (server/routes/contacts.ts). */
const MAX_ADD = 50;

type Phase = 'asking' | 'denied' | 'reading' | 'ready' | 'failed';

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
  if (phase === 'reading' || phase === 'asking') {
    return (
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <ActivityIndicator size="small" color={p.green} /><Muted>{t.contacts.reading}</Muted>
        </View>
        <ListSkeleton rows={5} />
      </View>
    );
  }
  return (
    <Card>
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Icon name="lock" size={17} color={p.green} />
          <Txt weight="medium" style={{ flex: 1 }}>{t.contacts.allow}</Txt>
        </View>
        <Muted style={{ lineHeight: 20 }}>{t.contacts.why}</Muted>
        {phase === 'denied' && <Muted style={{ lineHeight: 20 }}>{t.contacts.denied}</Muted>}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label={t.contacts.allow} onPress={onRetry} style={{ flex: 1 }} />
          {phase === 'denied' && <Button label={t.contacts.openSettings} kind="ghost" onPress={() => { void Linking.openSettings(); }} style={{ flex: 1 }} />}
        </View>
      </View>
    </Card>
  );
}

/** One contact who is on Tamtim: their Tamtim name and picture, and the name you keep for them when it differs. */
function KnownRow({ person, right, onPress }: { person: Known; right?: React.ReactNode; onPress?: () => void }) {
  const p = usePalette();
  const second = person.contactName && person.contactName !== person.name ? person.contactName : person.e164;
  return (
    <Press onPress={onPress} label={person.name}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}>
      <Avatar name={person.name} size={46} photo={avatarSource(person.id, person.avatarAt)} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt weight="medium" numberOfLines={1}>{person.name}</Txt>
        <Muted numberOfLines={1} style={{ fontSize: 13 }}>{iso(second)}</Muted>
      </View>
      {right ?? <Icon name="chats" size={19} color={p.muted} />}
    </Press>
  );
}

/** The SMS and WhatsApp buttons for a number with no account: the only thing we can offer them is the link. */
function InviteRow({ person, text }: { person: Unknown; text: string }) {
  const p = usePalette();
  const digits = person.e164.replace(/[^\d+]/g, '');
  const wa = digits.replace(/^\+/, '');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}>
      <Avatar name={person.name} size={40} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt weight="medium" numberOfLines={1}>{person.name}</Txt>
        <Muted numberOfLines={1} style={{ fontSize: 13 }}>{iso(person.raw)}</Muted>
      </View>
      <Press label={`${t.contacts.invite} SMS`} onPress={() => { void Linking.openURL(`sms:${digits}${Platform.OS === 'ios' ? '&' : '?'}body=${encodeURIComponent(text)}`); }}
        style={{ paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: p.greenSoft }}>
        <Txt size="small" weight="medium" color="green">SMS</Txt>
      </Press>
      <Press label={`${t.contacts.invite} WhatsApp`} onPress={() => { void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`); }}
        style={{ paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: p.greenSoft }}>
        <Txt size="small" weight="medium" color="green">WhatsApp</Txt>
      </Press>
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
  const q = query.trim().toLowerCase();
  const mine = useMemo(() => here.filter(x => matches(q, x.name, x.contactName, x.e164)), [here, q]);
  const rest = useMemo(() => away.filter(x => matches(q, x.name, x.raw, x.e164)), [away, q]);
  const inviteText = t.contacts.inviteText.replace('{link}', API_URL);

  async function open(person: Known) {
    setBusy(person.id);
    try {
      // The chat may be brand new, so the row for it is fetched from the chat list the same way the home screen does.
      // By the number in the address book, as "New chat" does: the user-id route is only for people who share a group with you.
      const { id } = await openDirect({ phone: person.e164 });
      const row = (await api<Chat[]>('/circles').catch(() => [])).find(c => c.id === id);
      if (row) openChat(row); else toast(t.failed);
    } catch (e) { fail(e); } finally { setBusy(null); }
  }

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: inset.top + 4, paddingHorizontal: space.sm, minHeight: 56 + inset.top }}>
        <IconButton name="arrow-back" label={t.back} onPress={onBack} />
        <Txt size="bodyLg" weight="medium" style={{ flex: 1 }} numberOfLines={1}>{t.contacts.title}</Txt>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, paddingTop: space.sm, gap: space.lg, paddingBottom: space.xxl * 2 }}>
        <Muted>{t.contacts.sub}</Muted>
        {phase !== 'ready' ? <Gate phase={phase} onRetry={retry} /> : (
          <>
            {here.length + away.length > 8 && <Field value={query} onChange={setQuery} icon="search" placeholder={t.contacts.searchPh} autoCapitalize="none" />}
            {here.length === 0 && away.length === 0 ? <Muted>{t.contacts.emptyBook}</Muted> : null}
            {here.length === 0 && away.length > 0 && (
              <EmptyState icon="group" title={t.contacts.noneTitle} body={t.contacts.noneBody} />
            )}
            {mine.length > 0 && (
              <View style={{ gap: space.sm }}>
                <SectionLabel>{`${t.contacts.onTamtim} · ${mine.length}`}</SectionLabel>
                <Card padded={false}>
                  {mine.map((x, i) => (
                    <View key={x.id} style={i > 0 ? divider(p) : undefined}>
                      <KnownRow person={x} onPress={() => { void open(x); }}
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
                  <KnownRow person={x} onPress={() => toggle(x.id)}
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
