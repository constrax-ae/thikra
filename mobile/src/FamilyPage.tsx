// One family's own page, from the Family tab (Nabeel, 22 Dec): the tab lists the families; a family opens here, on its
// face and name, then everything it holds: its chat, its sealed letters, its archive and its people. Laid out as
// WhatsApp's community page: a big picture and name, a row of quick actions, then grouped rows.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, api, avatarSource, mediaSource, setGroupPhoto, type Chat, type CircleDetail } from './api';
import { toast } from './feedback';
import { preparePhoto } from './media';
import { cachedChat, loadChat } from './chatCache';
import { live } from './live';
import { goBack, openChat, openSealed } from './nav';
import { useMe } from './session';
import { t } from './i18n';
import { FORWARD, Icon, type IconName } from './icons';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Image as ExpoImage } from 'expo-image';
import { FamilyRow, lastLine, whenShort } from './familyBits';
import { Avatar, EmptyState, Muted, PageBar, Txt } from './ui';
import { space, usePalette } from './theme';

const droid = Platform.OS === 'android';

/** Choose a picture for the family from the phone's photos (cut square), and set it. Tells `done` once it is saved. */
function useFamilyPhoto(circleId: number, done: () => void) {
  const [busy, setBusy] = useState(false);
  async function pick() {
    if (busy) return;
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, allowsEditing: true, aspect: [1, 1],
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setBusy(true);
    try {
      // Shrunk and re-drawn on the phone like any photo sent (no location inside).
      const ready = await preparePhoto({ uri: a.uri, name: 'family.jpg', type: a.mimeType ?? 'image/jpeg', isVideo: false, w: a.width, h: a.height }, 'standard');
      await setGroupPhoto(circleId, ready);
      done();
    } catch (e) { toast(e instanceof ApiError && e.code === 'forbidden' ? t.managersOnly : t.failed); }
    finally { setBusy(false); }
  }
  return { busy, pick };
}

/** The small camera on a family's picture: change the picture (or add the first one) right there. */
function PhotoBadge({ size, ring, busy, onPress }: { size: number; ring: string; busy: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={t.changePhoto} hitSlop={10}
      style={({ pressed }) => ({ position: 'absolute', bottom: -2, end: -2, width: size, height: size, borderRadius: size / 2, backgroundColor: p.brand, borderWidth: 2.5, borderColor: ring,
        alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
      {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon name="camera" size={Math.round(size * 0.48)} color="#fff" />}
    </Pressable>
  );
}

export function FamilyPage({ id }: { id: number }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const me = useMe();
  const [chat, setChat] = useState<Chat | null | undefined>(() => cachedChat(id));
  const [detail, setDetail] = useState<CircleDetail | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!id) { setChat(null); return; }
    const [c, d] = await Promise.all([
      loadChat(id).catch(() => undefined),
      api<CircleDetail>(`/circles/${id}`).catch(() => null),
    ]);
    if (c !== undefined) setChat(prev => c ?? prev ?? null);
    if (d) setDetail(d);
  }, [id]);
  // Up to date each time it is looked at (back from the chat, the unread count and last message have changed).
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // A new message in this family while the page is open: its row follows.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const off = live.on(f => {
      if (f.t !== 'msg' && f.t !== 'changed' && f.t !== 'circle') return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { void load(); }, 800);
    });
    return () => { off(); if (timer.current) clearTimeout(timer.current); };
  }, [load]);

  if (chat === null) {
    return (
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
        <PageBar title="" onBack={goBack} />
        <EmptyState icon="home" title={t.famNotFound} />
      </View>
    );
  }
  const c = chat;
  const name = detail?.name ?? c?.name ?? '';
  const photoId = detail?.photo ?? c?.photo;
  const members = detail?.members ?? [];
  const count = detail ? members.length : c?.members ?? 0;
  const manager = detail?.role === 'owner' || detail?.role === 'admin';
  // Who may change the picture: the same people as in the chat's info (managers, or everyone when the family allows it).
  const canPhoto = !!detail && (manager || detail.editPolicy === 'all');
  const face = useFamilyPhoto(id, () => { void load(); });
  const canInvite = !!detail && (manager || detail.invitePolicy === 'members');
  const agentOn = !!(detail ? detail.agentActive : c?.agentActive);
  // People: me first, then the owner and admins, then everyone else by name (WhatsApp's group info order).
  const rank = (role: string) => (role === 'owner' ? 0 : role === 'admin' ? 1 : 2);
  const people = [...members].sort((a, b) => (a.id === me?.id ? -1 : b.id === me?.id ? 1 : rank(a.role) - rank(b.role) || a.name.localeCompare(b.name)));
  const shown = people.slice(0, 5);

  const go = (extra: Partial<Chat> = {}) => { if (c) openChat({ ...c, ...extra }); };
  // A grouped block of rows: a rounded card on the iPhone, a full-width white block on Android (WhatsApp on each).
  const block = [{ backgroundColor: p.card, paddingStart: space.md, paddingEnd: space.md },
    droid ? { marginHorizontal: -space.lg } : { borderRadius: 14, overflow: 'hidden' as const }];

  return (
    <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
      <PageBar title="" onBack={goBack} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: inset.bottom + space.xxl, gap: space.lg }}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>

        {/* The family's face and name. */}
        <View style={{ alignItems: 'center', gap: 4, paddingTop: space.sm }}>
          <View>
            <Avatar name={name || '·'} kind="circle" size={104} photo={photoId ? mediaSource(`/api/media/${photoId}`) : undefined} />
            {canPhoto && <PhotoBadge size={34} ring={p.inset} busy={face.busy} onPress={() => { void face.pick(); }} />}
          </View>
          <Txt weight="heavy" accessibilityRole="header" numberOfLines={2} style={{ fontSize: 26, lineHeight: 32, textAlign: 'center', marginTop: space.sm }}>{name}</Txt>
          <Muted style={{ fontSize: 15 }}>{`${t.tabFamily} · ${count === 1 ? t.oneMember : t.famMembers.replace('{n}', String(count))}`}</Muted>
        </View>

        {/* Quick actions, as the buttons under a name on WhatsApp's info pages. */}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Action icon="message" label={t.chatTab} onPress={() => go()} />
          {canInvite && <Action icon="person-add" label={t.infoInvite} onPress={() => go({ openInvite: true })} />}
          <Action icon="info" label={t.famInfo} onPress={() => go({ openInfo: true })} />
        </View>

        {/* The family chat. */}
        {!!c && (
          <View style={block}>
            <FamilyRow face={<Avatar name={name} kind="circle" size={50} photo={photoId ? mediaSource(`/api/media/${photoId}`) : undefined} />}
              title={t.famChat} line={lastLine(c)} time={c.lastAt ? whenShort(c.lastAt) : ''} unread={c.unread || 0} muted={!!c.muted} onPress={() => go()} last />
          </View>
        )}

        {/* What the family keeps. */}
        <View style={{ gap: space.sm }}>
          <Section title={t.famInThis} />
          {/* Two cards side by side, each in its own colour: the letters in green, the archive in Tamtim's gold. */}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Feature icon="envelope" accent={p.green} title={t.sealedTitle} line={t.familySealedLine}
              chip={t.famWrite} onPress={() => openSealed(id)} />
            <Feature icon="archive" accent={p.gold} title={t.archiveTab} line={t.famArchiveLine}
              chip={agentOn ? t.memAgentOnShort : t.memoryAgentOff} live={agentOn} onPress={() => go({ openArchive: true })} />
          </View>
        </View>

        {/* Its people: the first few, and all of them on the info page. */}
        {shown.length > 0 && (
          <View style={{ gap: space.sm }}>
            <Section title={`${t.famPeople} · ${count}`} />
            <View style={block}>
              {shown.map((m, i) => (
                <Pressable key={m.id} onPress={() => go({ openInfo: true })} accessibilityRole="button" accessibilityLabel={m.name}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: pressed ? p.pressed : undefined })}>
                  <Avatar name={m.name} size={40} photo={avatarSource(m.id, m.avatarAt)} />
                  <View style={{ flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm,
                    borderBottomWidth: i === shown.length - 1 && people.length <= shown.length ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
                    <Txt numberOfLines={1} style={{ flex: 1, fontSize: 16 }}>{m.id === me?.id ? t.you : m.name}</Txt>
                    {(m.role === 'owner' || m.role === 'admin') && <Muted style={{ fontSize: 13 }}>{m.role === 'owner' ? t.owner : t.admin}</Muted>}
                  </View>
                </Pressable>
              ))}
              {people.length > shown.length && (
                <Pressable onPress={() => go({ openInfo: true })} accessibilityRole="button"
                  style={({ pressed }) => ({ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: pressed ? p.pressed : undefined })}>
                  <Txt weight="medium" color="green" style={{ flex: 1, fontSize: 16 }}>{t.seeAll}</Txt>
                  <Muted style={{ fontSize: 15 }}>{String(people.length - shown.length)}</Muted>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ flex: 1, height: 68, borderRadius: 14, alignItems: 'center', justifyContent: 'center', gap: 5,
        backgroundColor: pressed ? p.pressed : p.card })}>
      <Icon name={icon} size={23} color={p.green} />
      <Txt weight="medium" numberOfLines={1} style={{ fontSize: 13 }}>{label}</Txt>
    </Pressable>
  );
}

/** One of the family's own places: a card with a soft glow of its colour, its mark, what it is, and a chip at the foot. */
function Feature({ icon, accent, title, line, chip, live: on, onPress }: { icon: IconName; accent: string; title: string; line: string; chip: string; live?: boolean; onPress: () => void }) {
  const p = usePalette();
  const gid = `glow-${icon}`;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${chip}`}
      style={({ pressed }) => ({ flex: 1, minHeight: 178, borderRadius: 22, padding: 16, overflow: 'hidden', backgroundColor: p.card,
        borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      {/* The glow: the card's colour, fading out from its top corner. */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <RadialGradient id={gid} cx="100%" cy="0%" r="85%">
            <Stop offset="0" stopColor={accent} stopOpacity={0.32} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gid})`} />
      </Svg>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View style={{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: `${accent}2e` }}>
          <Icon name={icon} size={24} color={accent} />
        </View>
        <View style={{ transform: [{ rotate: `${FORWARD}deg` }], opacity: 0.6 }}><Icon name="chevron" size={20} color={p.muted} /></View>
      </View>
      <Txt weight="bold" numberOfLines={1} style={{ fontSize: 17, marginTop: 14 }}>{title}</Txt>
      <Muted numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, marginTop: 3, flex: 1 }}>{line}</Muted>
      <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingHorizontal: 10, height: 26, borderRadius: 13, backgroundColor: `${accent}24` }}>
        {on !== undefined && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: on ? p.green : p.muted }} />}
        <Txt weight="medium" numberOfLines={1} style={{ fontSize: 12, color: on === false ? p.muted : accent }}>{chip}</Txt>
      </View>
    </Pressable>
  );
}

function Section({ title }: { title: string }) {
  return <Muted style={{ fontSize: 14, paddingHorizontal: droid ? 0 : space.md, textTransform: droid ? undefined : 'uppercase', letterSpacing: droid ? 0 : 0.3 }}>{title}</Muted>;
}

// ---- the Family tab's cards -------------------------------------------------------------------------------------------------

/** The people of each family, kept between visits so the faces show at once. */
const peopleSeen = new Map<number, Array<{ id: number; name: string; avatarAt?: string | null }>>();

/**
 * One family on the Family tab: a banner from its own picture (blurred, darkened), its face over the banner's edge, its
 * name with the first faces of its people, the last message, and the three ways in (the chat, the letters, the archive).
 * A tap anywhere else opens the family's page.
 */
export function FamilyCard({ c, onOpen }: { c: Chat; onOpen: () => void }) {
  const p = usePalette();
  const me = useMe();
  const [people, setPeople] = useState(() => peopleSeen.get(c.id) ?? []);
  // From the family's own record: whether I may change its picture, and the picture once I have (the list brings it later).
  const [canPhoto, setCanPhoto] = useState(c.role === 'owner' || c.role === 'admin');
  const [newPhoto, setNewPhoto] = useState<number | null>(null);
  const face = useFamilyPhoto(c.id, () => { api<CircleDetail>(`/circles/${c.id}`).then(d => { if (d.photo) setNewPhoto(d.photo); }).catch(() => {}); });
  useEffect(() => {
    let on = true;
    api<CircleDetail>(`/circles/${c.id}`).then(d => {
      const list = [...d.members].sort((a, b) => (a.id === me?.id ? 1 : b.id === me?.id ? -1 : 0));
      peopleSeen.set(c.id, list);
      if (on) { setPeople(list); setCanPhoto(d.role === 'owner' || d.role === 'admin' || d.editPolicy === 'all'); }
    }).catch(() => {});
    return () => { on = false; };
  }, [c.id, c.lastAt, me?.id]);
  const photoId = newPhoto ?? c.photo;
  const photo = photoId ? mediaSource(`/api/media/${photoId}`) : undefined;
  const count = people.length || c.members || 0;
  const faces = people.slice(0, 4);
  const unread = c.unread || 0;
  const gid = `fam-${c.id}`;
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${c.name}, ${lastLine(c)}`}
      style={({ pressed }) => ({ borderRadius: 22, overflow: 'hidden', backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line,
        transform: [{ scale: pressed ? 0.985 : 1 }], shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 })}>
      {/* The banner: the family's picture, blurred, under a soft shade; with no picture, Tamtim's deep green. */}
      <View style={{ height: 92, backgroundColor: '#1f4d3f' }}>
        {photo && <ExpoImage source={photo} blurRadius={28} contentFit="cover" style={StyleSheet.absoluteFill} />}
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000" stopOpacity={0.05} />
              <Stop offset="1" stopColor="#000" stopOpacity={0.35} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gid})`} />
        </Svg>
        {unread > 0 && (
          <View style={{ position: 'absolute', top: 12, end: 12, minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: c.muted ? '#ffffff55' : p.green }}>
            <Txt weight="bold" style={{ fontSize: 13, color: '#fff' }}>{unread > 99 ? '99+' : unread}</Txt>
          </View>
        )}
      </View>
      {/* The face, over the banner's edge, ringed in the card's colour. */}
      <View style={{ position: 'absolute', top: 54, start: 16, borderRadius: 40, borderWidth: 4, borderColor: p.card, backgroundColor: p.card }}>
        <Avatar name={c.name} kind="circle" size={68} photo={photo} />
        {canPhoto && <PhotoBadge size={28} ring={p.card} busy={face.busy} onPress={() => { void face.pick(); }} />}
      </View>
      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 10 }}>
        {/* Name and time, beside the face; the faces of its people on the right. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 32, paddingStart: 84 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt weight="bold" numberOfLines={1} style={{ fontSize: 19 }}>{c.name}</Txt>
            <Muted numberOfLines={1} style={{ fontSize: 13 }}>{count === 1 ? t.oneMember : t.famMembers.replace('{n}', String(count))}</Muted>
          </View>
          <View style={{ flexDirection: 'row' }}>
            {faces.map((m, i) => (
              <View key={m.id} style={{ marginStart: i ? -10 : 0, borderRadius: 16, borderWidth: 2, borderColor: p.card, zIndex: faces.length - i }}>
                <Avatar name={m.name} size={28} photo={avatarSource(m.id, m.avatarAt)} />
              </View>
            ))}
            {count > faces.length && faces.length > 0 && (
              <View style={{ marginStart: -10, width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: p.card, backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Txt weight="medium" style={{ fontSize: 11 }}>{`+${count - faces.length}`}</Txt>
              </View>
            )}
          </View>
        </View>
        {/* The last word in the family chat. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, backgroundColor: p.inset }}>
          <Icon name="chats" size={16} color={p.muted} />
          <Txt numberOfLines={1} style={{ flex: 1, fontSize: 14, color: unread && !c.muted ? p.ink : p.muted }}>{lastLine(c)}</Txt>
          {!!c.lastAt && <Txt style={{ fontSize: 12, color: unread && !c.muted ? p.green : p.muted }}>{whenShort(c.lastAt)}</Txt>}
        </View>
        {/* The ways in. */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Way icon="message" label={t.chatTab} accent={p.green} onPress={() => openChat(c)} />
          <Way icon="envelope" label={t.famSealedShort} accent={p.green} onPress={() => openSealed(c.id)} />
          <Way icon="archive" label={t.archiveTab} accent={p.gold} dot={!!c.agentActive} onPress={() => openChat({ ...c, openArchive: true })} />
        </View>
      </View>
    </Pressable>
  );
}

function Way({ icon, label, accent, dot, onPress }: { icon: IconName; label: string; accent: string; dot?: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => ({ flex: 1, height: 40, borderRadius: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        backgroundColor: pressed ? `${accent}40` : `${accent}1f` })}>
      <Icon name={icon} size={17} color={accent} />
      <Txt weight="medium" numberOfLines={1} style={{ fontSize: 13, color: accent }}>{label}</Txt>
      {dot !== undefined && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot ? p.green : p.muted }} />}
    </Pressable>
  );
}

/** The dashed card under the families: start another one. */
export function NewFamilyCard({ onPress }: { onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t.newFamilyCircle}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 22, borderWidth: 1.5, borderStyle: 'dashed',
        borderColor: p.line, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
        <Icon name="plus" size={24} color={p.onSoft} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight="bold" style={{ fontSize: 16 }}>{t.newFamilyCircle}</Txt>
        <Muted numberOfLines={2} style={{ fontSize: 13 }}>{t.famNewLine}</Muted>
      </View>
    </Pressable>
  );
}
