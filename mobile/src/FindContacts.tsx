// The first run after signing in, as WhatsApp does it on the iPhone: straight to the phone's own questions, with no page
// of ours in front of them. Once per person on this phone, a beat after the chat list shows:
//   1. contacts: iOS's question (its text is the app's NSContactsUsageDescription). If the person allows it and some of
//      their contacts are already on Tamtim, "Find your family on Tamtim" lists them (chat) and the rest (invite);
//   2. notifications: iOS's question, only if the phone has never been asked.
// Neither comes back on this phone, and nothing is asked when the phone has already answered (allowed, or refused for
// good): the Contacts screen and Settings > Notifications keep their own ways in. The web's FindContacts, same words.

import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, Modal, Platform, Pressable, Share, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Storage } from 'expo-sqlite/kv-store';
import { getPermissionsAsync as contactsPermission } from 'expo-contacts';
import * as Notifications from 'expo-notifications';
import { api, avatarSource, type Chat } from './api';
import { addMoreContacts, contactsAccess, contactsAllowed, findOnTamtim, readDeviceContacts, type Known, type Unknown } from './addressBook';
import { InviteRow, LimitedNote } from './Contacts';
import { API_URL } from './config';
import { openDirect } from './e2ee';
import { toast } from './feedback';
import { t } from './i18n';
import { openChat } from './nav';
import { enablePush } from './push';
import { Avatar, Field, Muted, Txt } from './ui';
import { Icon } from './icons';
import { cardEdge, font, space, usePalette } from './theme';
import { rememberBook } from './contactNames';

const contactsKey = (userId: number) => `findContacts.${userId}`;
const notifyKey = (userId: number) => `firstRun.notify.${userId}`;

/** Whether the phone has never been asked for notifications (so asking now brings up its question). */
async function notifyAskable(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const perm = await Notifications.getPermissionsAsync().catch(() => null);
  return !!perm && !perm.granted && perm.canAskAgain && perm.status === 'undetermined';
}

/** Runs the first-run questions over the chat list; draws only the "found" list, and only when someone was found. */
export function FindContacts({ userId }: { userId: number | undefined }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [found, setFound] = useState(false);
  const [here, setHere] = useState<Known[]>([]);
  const [away, setAway] = useState<Unknown[]>([]);
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!userId) return;
    let live = true;
    // A beat after the list shows, so the first thing seen is the app, not a question.
    const h = setTimeout(() => { void (async () => {
      try {
        if (await askContacts(userId)) { if (live) setFound(true); return; }   // notifications follow when the list closes
        await askNotify(userId);
      } catch { /* nothing to offer on this device */ }
    })(); }, 1200);
    return () => { live = false; clearTimeout(h); };
  }, [userId]);

  /** iOS's contacts question, once. True when the list of people found should show. */
  async function askContacts(id: number): Promise<boolean> {
    if (await Storage.getItem(contactsKey(id))) return false;
    await Storage.setItem(contactsKey(id), '1');   // asked (or answered already): never again on this phone
    const now = await contactsPermission().catch(() => null);
    if (!now || now.granted || !now.canAskAgain) return false;
    if (!(await contactsAllowed(true).catch(() => false))) return false;
    // "Select Contacts" (iOS 18): the page opens even with nobody found, to say why and offer to add more.
    const part = (await contactsAccess()) === 'limited';
    setLimited(part);
    const r = await findOnTamtim(await readDeviceContacts()).catch(() => null);
    if (r) rememberBook(r.here);
    if (!r || (r.here.length === 0 && !part)) return false;   // nobody here yet: nothing worth a page
    setHere(r.here); setAway(r.away);
    return true;
  }
  /** iOS's notifications question, once, and only if the phone has never been asked. */
  async function askNotify(id: number) {
    if (await Storage.getItem(notifyKey(id))) return;
    await Storage.setItem(notifyKey(id), '1');
    if (await notifyAskable()) await enablePush().catch(() => null);
  }
  /** iOS's picker to let Tamtim see more people, then the lists again. */
  async function addMore() {
    // iOS shows its picker only with this sheet out of the way (with both up, the picker took the sheet down with it),
    // so the sheet steps aside, the picker comes up, and the sheet comes back with the lists read again.
    setFound(false);
    await new Promise(r => setTimeout(r, Platform.OS === 'ios' ? 550 : 0));
    await addMoreContacts();
    setLimited((await contactsAccess()) === 'limited');
    const r = await findOnTamtim(await readDeviceContacts()).catch(() => null);
    if (r) rememberBook(r.here);
    if (r) { setHere(r.here); setAway(r.away); }
    setFound(true);
  }
  function closeFound() {
    setFound(false);
    // iOS presents its question only once the sheet has fully gone.
    if (userId) setTimeout(() => { void askNotify(userId); }, Platform.OS === 'ios' ? 600 : 100);
  }

  /** The private chat with someone found, opened the way the rest of the app opens one. */
  async function chat(k: Known) {
    if (busy) return;
    setBusy(true);
    try {
      // One chat per person, as in WhatsApp: the one already there is opened; a new one is started only when there is none.
      const before = await api<Chat[]>('/circles').catch(() => [] as Chat[]);
      const had = before.find(c => c.kind === 'direct' && c.peerId === k.id && !c.request);
      const id = had?.id ?? (await openDirect({ phone: k.e164 })).id;
      const row = had ?? (await api<Chat[]>('/circles').catch(() => [] as Chat[])).find(c => c.id === id);
      closeFound();
      if (row) setTimeout(() => openChat(row), Platform.OS === 'ios' ? 350 : 50); else toast(t.failed);
    } catch { toast(t.failed); } finally { setBusy(false); }
  }

  if (!found) return null;
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  const hit = (name: string, number: string) => !needle || name.toLowerCase().includes(needle) || (!!digits && number.replace(/\D/g, '').includes(digits));
  const shownHere = here.filter(k => hit(`${k.contactName} ${k.name}`, k.e164));
  const shownAway = away.filter(x => hit(x.name, x.raw));
  const edge = Platform.OS === 'android' ? StyleSheet.hairlineWidth : 0;   // cardEdge, row by row
  const inviteText = t.contacts.inviteText.replace('{link}', API_URL);
  return (
    <Modal visible animationType="slide" presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'} onRequestClose={closeFound} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: Platform.OS === 'ios' ? 0 : inset.top, paddingBottom: Math.max(inset.bottom, space.lg) }}>

          <>
            {Platform.OS === 'android' ? (
              // WhatsApp for Android: a full page with a back arrow and the title (and how many) in its top bar.
              <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.xs, gap: space.xs }}>
                <Pressable onPress={closeFound} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={4}
                  style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <Icon name="arrow-back" size={23} color={p.ink} />
                </Pressable>
                <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, ...font.medium, fontSize: 20, color: p.ink }}>{t.findCt.title}</Text>
              </View>
            ) : (
              <>
              {/* The sheet's bar: the title in the middle, Done in the corner. */}
              <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.lg }}>
                <View style={{ flex: 1 }} />
                <Text accessibilityRole="header" numberOfLines={1} style={{ ...font.bold, fontSize: 17, color: p.ink }}>{t.findCt.title}</Text>
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                  <Pressable onPress={closeFound} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
                    <Text style={{ ...font.bold, fontSize: 17, color: p.green }}>{t.findCt.done}</Text>
                  </Pressable>
                </View>
              </View>
              </>
            )}
            {/* As WhatsApp's contacts sheet: the search first, then one action row, then the people. */}
            <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
              <Field icon="search" value={q} onChange={setQ} placeholder={t.contacts.searchPh} clearable onCard />
            </View>
            {/* Everyone in the address book, the people not on Tamtim drawn as they scroll in (QA #93): drawn all at once, a big
                book held the phone long enough for Android to close the app. They still read as one card, as before. */}
            <FlatList data={away.length ? shownAway : []} keyExtractor={x => x.e164} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
              contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl }}
              ListHeaderComponent={
                <View style={{ gap: space.lg, paddingBottom: away.length ? 7 : 0 }}>
                {limited && <View style={{ marginHorizontal: -space.lg }}><LimitedNote onAddMore={() => { void addMore(); }} /></View>}
                {!needle && (
                  <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden', ...cardEdge(p) }}>
                    <Pressable onPress={() => { void Share.share({ message: inviteText }); }} accessibilityRole="button"
                      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg, minHeight: 58, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="link" size={19} color={p.onSoft} />
                      </View>
                      <Txt style={{ flex: 1, fontSize: 17 }}>{t.ffShareLink}</Txt>
                    </Pressable>
                  </View>
                )}

                <Section title={t.contacts.onTamtim}>
                  {here.length === 0
                    ? <Muted style={{ padding: space.lg, fontSize: 15, lineHeight: 21 }}>{t.firstNoneHere}</Muted>
                    : shownHere.length === 0 ? <Muted style={{ padding: space.lg, fontSize: 15 }}>{t.contacts.searchNone}</Muted>
                    : shownHere.map((k, i) => (
                      // A tap on the person opens the chat, as in WhatsApp's list: no button needed.
                      <Pressable key={k.id} onPress={() => { void chat(k); }} accessibilityRole="button" accessibilityLabel={`${t.findCt.chat} ${k.contactName}`}
                        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                        <Avatar name={k.name} size={44} photo={avatarSource(k.id, k.avatarAt)} />
                        <View style={{ flex: 1, minWidth: 0, minHeight: 62, justifyContent: 'center', paddingEnd: space.lg,
                          borderBottomWidth: i < shownHere.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: p.line }}>
                          <Txt weight="medium" numberOfLines={1} style={{ fontSize: 17 }}>{k.contactName}</Txt>
                          <Muted numberOfLines={1} style={{ fontSize: 14, writingDirection: 'ltr' }}>{k.name !== k.contactName ? k.name : k.e164}</Muted>
                        </View>
                      </Pressable>
                    ))}
                </Section>
                {away.length > 0 && <Muted style={{ fontSize: 13, letterSpacing: 0.4, textTransform: 'uppercase', paddingHorizontal: space.lg, ...font.medium }}>{t.firstInvite}</Muted>}
                </View>
              }
              renderItem={({ item, index }) => (
                <View style={[{ backgroundColor: p.card, overflow: 'hidden', borderColor: p.line, borderLeftWidth: edge, borderRightWidth: edge },
                  index === 0 && { borderTopLeftRadius: 14, borderTopRightRadius: 14, borderTopWidth: edge },
                  index === shownAway.length - 1 && { borderBottomLeftRadius: 14, borderBottomRightRadius: 14, borderBottomWidth: edge }]}>
                  <InviteRow person={item} text={inviteText} />
                </View>
              )}
              ListFooterComponent={away.length > 0 && shownAway.length === 0
                ? <View style={{ backgroundColor: p.card, borderRadius: 14, ...cardEdge(p) }}><Muted style={{ padding: space.lg, fontSize: 15 }}>{t.contacts.searchNone}</Muted></View>
                : undefined} />
          </>
      </View>
    </Modal>
  );
}

/** A titled white block of rows, as WhatsApp's grouped lists. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ gap: 7 }}>
      <Muted style={{ fontSize: 13, letterSpacing: 0.4, textTransform: 'uppercase', paddingHorizontal: space.lg, ...font.medium }}>{title}</Muted>
      <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden', ...cardEdge(p) }}>{children}</View>
    </View>
  );
}
