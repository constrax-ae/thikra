// Status, as WhatsApp's "Updates" tab: my status at the top, then the people who shared one, unseen first, each with a
// ring around their picture broken into one arc per status (green unseen, grey seen). A filter shows everyone, family
// or friends. Posting is a photo, a short video or words on a colour, for 24 hours, to family, friends or both.
// The viewer is full screen: bars along the top, tap right for the next, left for the one before, hold to pause,
// pull down to close. My own statuses show who saw them. Server: server/routes/status.ts.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Animated, BackHandler, Easing, Image, Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Storage } from 'expo-sqlite/kv-store';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { api, apiForm, avatarSource, sessionHeaders, type Chat } from './api';
import { getE2ee, openDirect } from './e2ee';
import { openChat } from './nav';
import { savedChats } from './chatCache';
import { noteFeed } from './statusDot';
import { API_URL } from './config';
import { live } from './live';
import { toast } from './feedback';
import { canTrim, trimVideo } from './videoTrim';
import { alignStart, iso, isRtl, locale, t } from './i18n';
import { fmtDate } from './fmt';
import { Icon, type IconName } from './icons';
import { useSession } from './session';
import { hasCamera } from './Attach';
import { Avatar, Chip, DropMenu, Muted, Sheet, SheetRow, Txt } from './ui';
import { MuteSheet, OwnStatusPanel, PeoplePicker, StatusPrivacy, VoiceStatusRecorder, type PrivPerson, VoiceStatusView, useScreenInsets } from './StatusExtras';
import { NATIVE_DRIVER, elevation, font, space, usePalette } from './theme';

const droid = Platform.OS === 'android';

/** The composer's window. Its caption bar rises with the keyboard by its bottom margin, set every frame on the native side. */
function Shell({ style, children }: { style: React.ComponentProps<typeof View>['style']; children: React.ReactNode }) {
  return <View style={style}>{children}</View>;
}
import { TAB_SPACE } from './Tabs';

export type Audience = 'family' | 'friends' | 'all';
export interface StatusItem {
  id: number; kind: 'text' | 'image' | 'video' | 'voice'; body: string | null; bg: string | null; width: number | null; height: number | null;
  durationMs: number | null; createdAt: string; expiresAt: string; audience: Audience; viewed?: boolean; views?: number;
  /** Mine: how many liked it. Someone else's: whether I did. */ likes?: number; liked?: boolean;
  /** The people it @mentions (TAM-10): each was told by a notification. */ mentions?: number[];
}
export interface StatusPerson { user: { id: number; name: string; avatarAt: string | null }; family: boolean; friend: boolean; /** Their updates are muted ("Muted updates"). */ muted?: boolean; items: StatusItem[]; unseen: number; lastAt: string }
interface Feed { mine: StatusItem[]; feed: StatusPerson[] }
type Filter = 'all' | 'family' | 'friends';

/** The colours a text status sits on (the server keeps the key). */
import { BACKGROUNDS } from './statusColors';
export { BACKGROUNDS };

/** A photo status as a small picture for a reply's quote (a few kilobytes, carried in the message). */
async function statusThumb(id: number): Promise<string | null> {
  try {
    const { File, Paths } = await import('expo-file-system');
    const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
    const file = new File(Paths.cache, `status-${id}.jpg`);
    if (!file.exists) await File.downloadFileAsync(`${API_URL}/api/status/${id}/media`, file, { headers: sessionHeaders() ?? {} });
    const img = await ImageManipulator.manipulate(file.uri).resize({ width: 140 }).renderAsync();
    const out = await img.saveAsync({ compress: 0.5, format: SaveFormat.JPEG, base64: true });
    return out.base64 && out.base64.length <= 38_000 ? `data:image/jpeg;base64,${out.base64}` : null;
  } catch { return null; }
}
const BG_KEYS = Object.keys(BACKGROUNDS);
const KEY = 'tamtim.status';
const AUD_KEY = 'tamtim.status.audience';
const sqlTime = (s: string) => new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

/** "5 minutes ago", "3 hours ago", in the person's language (a status is never older than a day). */
function ago(s: string): string {
  const mins = Math.round((Date.now() - sqlTime(s).getTime()) / 60000);
  try {
    if (typeof Intl.RelativeTimeFormat === 'function') {
      const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'long' });
      return mins < 60 ? rtf.format(-Math.max(0, mins), 'minute') : rtf.format(-Math.round(mins / 60), 'hour');
    }
  } catch { /* no relative format on this phone: the time it was posted */ }
  return fmtDate(sqlTime(s), { hour: 'numeric', minute: '2-digit' });
}
const savedFeed = (user?: number): Feed | null => {
  if (!user) return null;
  try { const s = JSON.parse(Storage.getItemSync(KEY) ?? 'null'); return s?.user === user ? s.feed as Feed : null; } catch { return null; }
};

/** The ring around a picture: one arc per status, green while unseen, grey once seen. */
export function StatusRing({ size, seen, children }: { size: number; seen: boolean[]; children: React.ReactNode }) {
  const p = usePalette();
  const stroke = 2.6, pad = 3.5;
  const box = size + (stroke + pad) * 2;
  const r = (box - stroke) / 2;
  const C = 2 * Math.PI * r;
  const n = Math.max(1, seen.length);
  const gap = n > 1 ? Math.min(7, C / n / 3) : 0;
  const seg = C / n - gap;
  return (
    <View style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={box} height={box} style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}>
        {Array.from({ length: n }, (_, i) => (
          <Circle key={i} cx={box / 2} cy={box / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
            stroke={seen[i] ? p.muted + '70' : p.brand} strokeDasharray={`${Math.max(0.1, seg)} ${C}`} strokeDashoffset={-(i * C) / n - gap / 2} />
        ))}
      </Svg>
      {children}
    </View>
  );
}

/** The Updates tab. */
export function Updates() {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { me } = useSession();
  const [feed, setFeed] = useState<Feed | null>(() => savedFeed(me?.id));
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [compose, setCompose] = useState<null | { kind: 'text' } | { kind: 'media'; media: Media; more?: Media[] }>(null);
  const [privacy, setPrivacy] = useState(false);
  const [muteFor, setMuteFor] = useState<StatusPerson | null>(null);
  const [mutedOpen, setMutedOpen] = useState(false);
  const [iosMenu, setIosMenu] = useState(false);
  const [watching, setWatching] = useState<null | { people: StatusPerson[]; at: number; mine?: boolean }>(null);
  const [menu, setMenu] = useState(false);
  // Android: the 🔍 in the top bar, as WhatsApp's: the bar turns into a box that narrows the list by name.
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!searching) return;
    const h = BackHandler.addEventListener('hardwareBackPress', () => { setSearching(false); setQuery(''); return true; });
    return () => h.remove();
  }, [searching]);

  const load = useCallback(async () => {
    try {
      const f = await api<Feed>('/status');
      setFeed(f); noteFeed(f);
      if (me?.id) Storage.setItem(KEY, JSON.stringify({ user: me.id, feed: f })).catch(() => {});
    } catch { setFeed(f => f ?? { mine: [], feed: [] }); }
  }, [me?.id]);
  useEffect(() => { void load(); }, [load]);
  useFocusEffect(useCallback(() => { const h = setTimeout(() => { void load(); }, 350); return () => clearTimeout(h); }, [load]));
  useEffect(() => live.on(f => { if ((f as { t?: string }).t === 'status' || (f as { t?: string }).t === 'status_view') void load(); }), [load]);

  const q = query.trim().toLocaleLowerCase();
  const shown = useMemo(() => (feed?.feed ?? []).filter(x => (filter === 'all' || (filter === 'family' ? x.family : x.friend)) && (!q || x.user.name.toLocaleLowerCase().includes(q))), [feed, filter, q]);
  // Muted people stay out of Recent and Viewed: their updates wait under "Muted updates", folded, as in WhatsApp.
  const recent = shown.filter(x => x.unseen > 0 && !x.muted);
  const viewed = shown.filter(x => x.unseen === 0 && !x.muted);
  const muted = shown.filter(x => x.muted);
  const mine = feed?.mine ?? [];

  const after = useRef<null | (() => void)>(null);
  async function pick(from: 'camera' | 'library', fromMenu = false) {
    if (!fromMenu) await new Promise(r => setTimeout(r, 50));
    // From the library several at once (as WhatsApp's), each with its own caption; from the camera one.
    const list = from === 'library' ? await pickMany() : await pickMedia(from).then(m => (m ? [m] : []));
    if (list.length) setCompose({ kind: 'media', media: list[0], more: list.slice(1) });
  }
  const meAsPerson: StatusPerson | null = me && mine.length
    ? { user: { id: me.id, name: me.name, avatarAt: me.avatar_at ?? null }, family: false, friend: false, items: mine, unseen: 0, lastAt: mine[mine.length - 1].createdAt }
    : null;

  const row = (x: StatusPerson, i: number, list: StatusPerson[]) => (
    <Pressable key={x.user.id} onPress={() => setWatching({ people: list, at: i })} onLongPress={() => setMuteFor(x)} accessibilityRole="button" accessibilityLabel={`${x.user.name}, ${ago(x.lastAt)}`}
      accessibilityHint={x.muted ? t.stUnmute : t.stMute}
      // Android: WhatsApp's 76 dp row, the ringed picture 56 dp from 12 in, the name at 80.
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: droid ? 10 : 7, paddingStart: droid ? 12 : space.lg, paddingEnd: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <StatusRing size={droid ? 44 : 52} seen={x.items.map(it => !!it.viewed)}>
        <Avatar name={x.user.name} size={droid ? 44 : 52} photo={avatarSource(x.user.id, x.user.avatarAt)} />
      </StatusRing>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt weight="medium" numberOfLines={1} style={{ fontSize: 17 }}>{x.user.name}</Txt>
        <Muted style={{ fontSize: 14 }}>{ago(x.lastAt)}</Muted>
      </View>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      {droid ? (
        // WhatsApp for Android: a plain top bar with 🔍 and ⋮; "Status" with the lock for who sees mine; my row ("Add status"),
        // then the people, one row each with their ring, under "Recent updates" and "Viewed updates"; and two round
        // buttons in the corner: a small pencil for words above the green camera.
        <>
          {/* The same 56 dp bar under the status bar as the other tabs' (Chats, Family). */}
          <View style={{ paddingTop: inset.top, paddingStart: searching ? space.xs : space.lg, paddingEnd: space.xs, flexDirection: 'row', alignItems: 'center', minHeight: 56 + inset.top }}>
            {searching ? (
              <>
                <Pressable onPress={() => { setSearching(false); setQuery(''); Keyboard.dismiss(); }} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={6}
                  style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <Icon name="arrow-back" size={23} color={p.ink} />
                </Pressable>
                <TextInput autoFocus value={query} onChangeText={setQuery} placeholder={t.stSearch} placeholderTextColor={p.muted} returnKeyType="search"
                  accessibilityLabel={t.stSearch} style={[{ flex: 1, fontSize: 18, color: p.ink, paddingVertical: 8, marginStart: space.xs }, alignStart()]} />
                {!!query && (
                  <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel={t.clearSearch} hitSlop={6}
                    style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="x" size={21} color={p.muted} />
                  </Pressable>
                )}
              </>
            ) : (
              <>
                <Txt weight="regular" accessibilityRole="header" style={{ flex: 1, fontSize: 22, lineHeight: 30 }}>{t.tabUpdates}</Txt>
                <Pressable onPress={() => setSearching(true)} accessibilityRole="button" accessibilityLabel={t.stSearch} hitSlop={6}
                  style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <Icon name="search" size={23} color={p.ink} />
                </Pressable>
                <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel={t.moreActions} hitSlop={6}
                  style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <Icon name="more-v" size={23} color={p.ink} />
                </Pressable>
              </>
            )}
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 150 }}>
            {!searching && (
              <>
                {/* "Status", and the lock beside it for who sees mine. */}
                <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingStart: space.lg, paddingEnd: space.lg }}>
                  <Txt weight="bold" accessibilityRole="header" style={{ flex: 1, fontSize: 20 }}>{t.stTitle}</Txt>
                  <Pressable onPress={() => setPrivacy(true)} accessibilityRole="button" accessibilityLabel={t.stPrivacy} hitSlop={8}
                    style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : p.fill })}>
                    <Icon name="lock" size={18} color={p.ink} />
                  </Pressable>
                </View>
                {/* A filter from ⋮ is on: said here, and a tap shows everyone again. */}
                {filter !== 'all' && (
                  <Pressable onPress={() => setFilter('all')} accessibilityRole="button" accessibilityLabel={t.stShowAll} hitSlop={6}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginStart: space.lg, marginBottom: space.xs }}>
                    <Muted style={{ fontSize: 14, ...font.medium }}>{filter === 'family' ? t.stShowFamily : t.stShowFriends}</Muted>
                    <Icon name="x" size={14} color={p.muted} />
                  </Pressable>
                )}
                {/* Mine: "Add status" with the green + until I have one, then "My status" in its ring (opens them). */}
                <Pressable onPress={() => (meAsPerson ? setWatching({ people: [meAsPerson], at: 0, mine: true }) : setAdding(true))} accessibilityRole="button"
                  accessibilityLabel={meAsPerson ? t.stMine : t.stAddStatus}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10, paddingStart: 12, paddingEnd: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <View>
                    {meAsPerson
                      ? <StatusRing size={44} seen={mine.map(() => true)}><Avatar name={me?.name ?? ''} size={44} photo={me ? avatarSource(me.id, me.avatar_at ?? null) : undefined} /></StatusRing>
                      : <Avatar name={me?.name ?? ''} size={56} photo={me ? avatarSource(me.id, me.avatar_at ?? null) : undefined} />}
                    <Pressable onPress={() => setAdding(true)} accessibilityRole="button" accessibilityLabel={t.stAddHint} hitSlop={6}
                      style={{ position: 'absolute', end: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: p.brand, borderWidth: 2, borderColor: p.paper, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="plus" size={13} color={p.onBrand} strokeWidth={3} />
                    </Pressable>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt weight="medium" numberOfLines={1} style={{ fontSize: 17 }}>{meAsPerson ? t.stMine : t.stAddStatus}</Txt>
                    <Muted numberOfLines={1} style={{ fontSize: 14 }}>{mine.length ? ago(mine[mine.length - 1].createdAt) : t.stAddHint}</Muted>
                  </View>
                </Pressable>
              </>
            )}
            {feed === null ? <ActivityIndicator color={p.green} style={{ marginTop: space.xl }} />
              : shown.length === 0 ? <Muted style={{ fontSize: 15, lineHeight: 21, paddingHorizontal: space.lg, paddingTop: space.lg }}>{q ? t.noResults : t.stNoneBody}</Muted> : (
              <>
                {recent.length > 0 && <Muted style={{ fontSize: 14, lineHeight: 35, paddingHorizontal: space.lg, ...font.medium }}>{t.stRecent}</Muted>}
                {recent.map((x, i) => row(x, i, recent))}
                {viewed.length > 0 && <Muted style={{ fontSize: 14, lineHeight: 35, paddingHorizontal: space.lg, ...font.medium }}>{t.stViewed}</Muted>}
                {viewed.map((x, i) => row(x, i, viewed))}
                {muted.length > 0 && (
                  <Pressable onPress={() => setMutedOpen(o => !o)} accessibilityRole="button" accessibilityState={{ expanded: mutedOpen }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.lg }}>
                    <Muted style={{ flex: 1, fontSize: 14, ...font.medium }}>{t.stMutedUpdates}</Muted>
                    <Icon name="chevron" size={18} color={p.muted} rotate={mutedOpen ? 180 : 0} />
                  </Pressable>
                )}
                {mutedOpen && muted.map((x, i) => <View key={x.user.id} style={{ opacity: 0.6 }}>{row(x, i, muted)}</View>)}
              </>
            )}
          </ScrollView>
          <View pointerEvents="box-none" style={{ position: 'absolute', end: space.lg, bottom: space.lg, alignItems: 'center', gap: space.md }}>
            <Pressable onPress={() => setCompose({ kind: 'text' })} accessibilityRole="button" accessibilityLabel={t.stText}
              style={({ pressed }) => [{ width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: p.card, opacity: pressed ? 0.85 : 1 }, elevation(p, 2)]}>
              <Icon name="pen" size={20} color={p.ink} />
            </Pressable>
            <Pressable onPress={() => { void pick(hasCamera() ? 'camera' : 'library'); }} onLongPress={() => { void pick('library'); }} accessibilityRole="button" accessibilityLabel={t.stCamera}
              style={({ pressed }) => [{ width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 }, elevation(p, 2)]}>
              <Icon name="camera" size={25} color={p.onBrand} />
            </Pressable>
          </View>
          <DropMenu open={menu} onClose={() => setMenu(false)} items={[
            { label: t.stPhoto, onPress: () => { setMenu(false); void pick('library'); } },
            { label: t.stPrivacy, onPress: () => { setMenu(false); setPrivacy(true); } },
            // Whose updates to list (WhatsApp has no chips here): the two not chosen now.
            ...(['all', 'family', 'friends'] as Filter[]).filter(f => f !== filter).map(f => ({
              label: f === 'all' ? t.stShowAll : f === 'family' ? t.stShowFamily : t.stShowFriends, onPress: () => { setMenu(false); setFilter(f); } })),
            { label: t.settingsTab, onPress: () => { setMenu(false); router.push('/you'); } },
          ]} />
        </>
      ) : (
      <ScrollView contentContainerStyle={{ paddingTop: inset.top + space.sm, paddingBottom: TAB_SPACE + space.xl }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg }}>
            <Txt weight="heavy" accessibilityRole="header" style={{ flex: 1, fontSize: 33, lineHeight: 41, letterSpacing: -0.4 }}>{t.tabUpdates}</Txt>
            <RoundBtn icon="more" label={t.stMore} onPress={() => setIosMenu(true)} />
            <RoundBtn icon="camera" label={t.stCamera} onPress={() => { void pick(hasCamera() ? 'camera' : 'library'); }} />
            <RoundBtn icon="pen" label={t.stText} onPress={() => setCompose({ kind: 'text' })} brand />
          </View>
  
          <Txt weight="bold" style={{ fontSize: 21, paddingHorizontal: space.lg, marginTop: space.md, marginBottom: space.xs }}>{t.stTitle}</Txt>
          {/* My status: the ring when I have some (opens them), the green + to add one. */}
          <Pressable onPress={() => (meAsPerson ? setWatching({ people: [meAsPerson], at: 0, mine: true }) : setAdding(true))} accessibilityRole="button" accessibilityLabel={t.stMine}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 7, paddingHorizontal: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <View>
              {meAsPerson
                ? <StatusRing size={52} seen={mine.map(() => true)}><Avatar name={me?.name ?? ''} size={52} photo={me ? avatarSource(me.id, me.avatar_at ?? null) : undefined} /></StatusRing>
                : <View style={{ padding: 6 }}><Avatar name={me?.name ?? ''} size={52} photo={me ? avatarSource(me.id, me.avatar_at ?? null) : undefined} /></View>}
              <Pressable onPress={() => setAdding(true)} accessibilityRole="button" accessibilityLabel={t.stAddHint} hitSlop={6}
                style={{ position: 'absolute', right: 2, bottom: 2, width: 24, height: 24, borderRadius: 12, backgroundColor: p.brand, borderWidth: 2.5, borderColor: p.paper, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="plus" size={13} color={p.onBrand} strokeWidth={3} />
              </Pressable>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt weight="medium" style={{ fontSize: 17 }}>{t.stMine}</Txt>
              <Muted numberOfLines={1} style={{ fontSize: 14 }}>{mine.length ? ago(mine[mine.length - 1].createdAt) : t.stAddHint}</Muted>
            </View>
          </Pressable>
  
          {/* Whose statuses to show: everyone, family or friends. */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md }}>
            {(['all', 'family', 'friends'] as Filter[]).map(f => (
              <Chip key={f} label={f === 'all' ? t.filterAll : f === 'family' ? t.stFamily : t.stFriends} on={filter === f} onPress={() => setFilter(f)} />
            ))}
          </ScrollView>
  
          {feed === null ? <ActivityIndicator color={p.green} style={{ marginTop: space.xl }} /> : shown.length === 0 ? (
            <View style={{ alignItems: 'center', gap: space.sm, paddingHorizontal: space.xl, paddingTop: space.xl }}>
              <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm }}>
                <Icon name="status" size={40} color={p.onSoft} />
              </View>
              <Txt weight="bold" style={{ fontSize: 19, textAlign: 'center' }}>{t.stNoneTitle}</Txt>
              <Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 21 }}>{t.stNoneBody}</Muted>
            </View>
          ) : (
            <>
              {recent.length > 0 && <Muted style={{ fontSize: 14, paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: 2, ...font.medium }}>{t.stRecent}</Muted>}
              {recent.map((x, i) => row(x, i, recent))}
              {viewed.length > 0 && <Muted style={{ fontSize: 14, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: 2, ...font.medium }}>{t.stViewed}</Muted>}
              {viewed.map((x, i) => row(x, i, viewed))}
              {muted.length > 0 && (
                <Pressable onPress={() => setMutedOpen(o => !o)} accessibilityRole="button" accessibilityState={{ expanded: mutedOpen }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xs }}>
                  <Muted style={{ flex: 1, fontSize: 14, ...font.medium }}>{t.stMutedUpdates}</Muted>
                  <Icon name="chevron" size={14} color={p.muted} rotate={mutedOpen ? 180 : 0} />
                </Pressable>
              )}
              {mutedOpen && muted.map((x, i) => <View key={x.user.id} style={{ opacity: 0.6 }}>{row(x, i, muted)}</View>)}
            </>
          )}
        </ScrollView>
      )}

      {/* Add a status: camera, the library, or words. */}
      {/* What was chosen runs once the menu has fully left the screen: iOS will not show the photo picker (or the
          camera) while a sheet is still sliding away, and quietly did nothing. */}
      <Sheet open={adding} onClose={() => { after.current = null; setAdding(false); }} onClosed={() => { const go = after.current; after.current = null; go?.(); }} title={t.stMine}>
        {([[hasCamera() ? 'camera' : null, t.stCamera, () => { void pick('camera', true); }], ['image', t.stPhoto, () => { void pick('library', true); }],
          ['pen', t.stText, () => setCompose({ kind: 'text' })]] as Array<[IconName | null, string, () => void]>)
          .filter(([ic]) => ic).map(([ic, label, go]) => (
            <Pressable key={label} onPress={() => { after.current = go; setAdding(false); }} accessibilityRole="button"
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.sm, borderRadius: 12, backgroundColor: pressed ? p.pressed : 'transparent' })}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={ic as IconName} size={20} color={p.onSoft} /></View>
              <Txt style={{ fontSize: 17 }}>{label}</Txt>
            </Pressable>
          ))}
        <Muted style={{ fontSize: 13, paddingHorizontal: space.sm, paddingTop: space.sm }}>{t.stLasts}</Muted>
      </Sheet>

      {compose && <Composer start={compose} onClose={() => setCompose(null)} onPosted={() => { setCompose(null); toast(t.stPosted); void load(); }} />}
      {privacy && <StatusPrivacy onClose={() => setPrivacy(false)} />}
      <MuteSheet person={muteFor ? { id: muteFor.user.id, name: muteFor.user.name, muted: !!muteFor.muted } : null} onClose={() => setMuteFor(null)} onChanged={() => { void load(); }} />
      <Sheet open={iosMenu} onClose={() => { after.current = null; setIosMenu(false); }} onClosed={() => { const go = after.current; after.current = null; go?.(); }}>
        <SheetRow icon="shield" label={t.stPrivacy} onPress={() => { after.current = () => setPrivacy(true); setIosMenu(false); }} />
      </Sheet>
      {watching && <Viewer people={watching.people} start={watching.at} mine={!!watching.mine} meId={me?.id}
        onClose={() => { setWatching(null); void load(); }} onChanged={() => { void load(); }} />}
    </View>
  );
}

function RoundBtn({ icon, label, onPress, brand }: { icon: IconName; label: string; onPress: () => void; brand?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: brand ? p.brand : p.fill, opacity: pressed ? 0.75 : 1 })}>
      <Icon name={icon} size={19} color={brand ? p.onBrand : p.ink} />
    </Pressable>
  );
}

// ---- picking and posting ---------------------------------------------------------------------------------------

type Media = { uri: string; type: string; name: string; isVideo: boolean; w?: number; h?: number; durationMs?: number };
async function pickMedia(from: 'camera' | 'library'): Promise<Media | null> {
  try {
    if (from === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { toast(t.cameraOffTitle); return null; }
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 0.85, videoMaxDuration: 90,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };
    const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    if (!a) return null;
    const isVideo = a.type === 'video';
    return { uri: a.uri, isVideo, type: a.mimeType ?? (isVideo ? 'video/mp4' : 'image/jpeg'), name: a.fileName ?? (isVideo ? 'status.mp4' : 'status.jpg'),
      w: a.width, h: a.height, durationMs: a.duration ?? undefined };
  } catch { toast(t.failed); return null; }
}

/** Several photos and videos from the library at once (WhatsApp takes up to 30; ten keep the upload quick). */
async function pickMany(): Promise<Media[]> {
  try {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.85, videoMaxDuration: 90, allowsMultipleSelection: true, selectionLimit: 10, orderedSelection: true,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    if (r.canceled) return [];
    return r.assets.map(a => {
      const isVideo = a.type === 'video';
      return { uri: a.uri, isVideo, type: a.mimeType ?? (isVideo ? 'video/mp4' : 'image/jpeg'), name: a.fileName ?? (isVideo ? 'status.mp4' : 'status.jpg'), w: a.width, h: a.height, durationMs: a.duration ?? undefined };
    });
  } catch { toast(t.failed); return []; }
}

const savedAudience = (): Audience => { try { const v = Storage.getItemSync(AUD_KEY); return v === 'family' || v === 'friends' ? v : 'all'; } catch { return 'all'; } };

/** The chat list's camera, then "My status" (as in WhatsApp): the photo or video goes on to the status caption screen. */
export function StatusFromCamera({ media, onClose, onPosted }: { media: Media; onClose: () => void; onPosted: () => void }) {
  return <Composer start={{ kind: 'media', media }} onClose={onClose} onPosted={() => { onPosted(); toast(t.stPosted); }} />;
}

/** Words on a colour, or a photo / video with a caption; then who sees it, and send. */
function Composer({ start, onClose, onPosted }: { start: { kind: 'text' } | { kind: 'media'; media: Media; more?: Media[] }; onClose: () => void; onPosted: () => void }) {
  const p = usePalette();
  const inset = useScreenInsets();
  const [text, setText] = useState('');
  // The keyboard comes up for a text status (autoFocus alone did not, inside the opening sheet: QA #41).
  const statusBox = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => { if (start.kind !== 'text') return; const tm = setTimeout(() => statusBox.current?.focus(), 400); return () => clearTimeout(tm); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const [bg, setBg] = useState(() => BG_KEYS[Math.floor(Math.random() * BG_KEYS.length)]);
  const [audience, setAudience] = useState<Audience>(savedAudience);
  const [choosing, setChoosing] = useState(false);
  // The people this status @mentions, as on the web: each is told by a notification. Twenty at most, the server's limit.
  const [mentions, setMentions] = useState<PrivPerson[]>([]);
  const [mentioning, setMentioning] = useState(false);
  const mentionIds = mentions.map(m => m.id);
  // Back from choosing people, a text status gets its keyboard again (the picker took it away).
  const backToWords = () => { if (start.kind === 'text') setTimeout(() => statusBox.current?.focus(), 250); };
  const [busy, setBusy] = useState(false);
  // Several photos or videos: one at a time on screen, each with its own caption, all posted together.
  const [items, setItems] = useState<Media[]>(() => (start.kind === 'media' ? [start.media, ...(start.more ?? [])] : []));
  const [cur, setCur] = useState(0);
  const [captions, setCaptions] = useState<string[]>([]);
  const media = items[cur] ?? null;
  // Trim a video before posting (TAM-12), as WhatsApp's status editor: up to 90 s, always from the video as picked.
  const originals = useRef<Record<string, Media>>({});   // trimmed copy's uri -> the video as picked
  async function trimCur() {
    const i = cur, shown = items[i];
    const base = shown ? originals.current[shown.uri] ?? shown : undefined;
    if (!base?.isVideo) return;
    const r = await trimVideo(base.uri, { maxMs: 90_000 });
    if (!r) return;
    originals.current[r.uri] = base;
    setItems(list => list.map((x, k) => (k === i ? { ...base, uri: r.uri, type: 'video/mp4', name: base.name.replace(/\.[^.]+$/, '') + '.mp4', durationMs: r.ms } : x)));
  }
  const [recording, setRecording] = useState(false);   // a voice status, from the mic on the text screen
  const [kb, setKb] = useState(false);
  // The caption bar slides up and down glued to the keyboard (a transform moved on the native side, every frame), as
  // WhatsApp's: resizing the whole screen instead made it trail the keyboard on the way down, then creep the last bit.
  const restPad = Math.max(inset.bottom, space.md) + space.xs;
  const kbAnim = useReanimatedKeyboardAnimation();
  // The bar rises by its margin, set from the keyboard's position every frame on the native side: it moves with the keyboard
  // and its text fields draw where they are (a slid bar drew the cursor high and the words low).
  const barRise = useAnimatedStyle(() => ({ marginBottom: Math.max(0, Math.abs(kbAnim.height.value) - restPad + space.sm) }));
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKb(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const ready = media ? true : text.trim().length > 0;
  // The caption box shows the caption of the one on screen.
  const caption = media ? (captions[cur] ?? '') : '';
  const setCaption = (v: string) => setCaptions(c => { const n = [...c]; n[cur] = v; return n; });
  const removeItem = (i: number) => {
    if (items.length <= 1) { onClose(); return; }
    setItems(l => l.filter((_, k) => k !== i)); setCaptions(c => c.filter((_, k) => k !== i)); setCur(c => Math.max(0, Math.min(c, items.length - 2)));
  };

  async function send() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      if (items.length) {
        // One after another, in the order chosen, so they show in that order.
        for (let i = 0; i < items.length; i++) {
          const m = items[i];
          const form = new FormData();
          form.append('file', { uri: m.uri, name: m.name, type: m.type } as unknown as Blob);
          const cap = (captions[i] ?? '').trim();
          if (cap) form.append('caption', cap);
          form.append('audience', audience);
          if (mentionIds.length) form.append('mentions', JSON.stringify(mentionIds));
          if (m.w) form.append('width', String(m.w));
          if (m.h) form.append('height', String(m.h));
          if (m.durationMs) form.append('duration_ms', String(Math.round(m.durationMs)));
          await apiForm('/status/media', form);
        }
      } else {
        await api('/status', { body: { kind: 'text', body: text.trim(), bg, audience, mentions: mentionIds } });
      }
      onPosted();
    } catch { toast(t.failed); } finally { setBusy(false); }
  }
  const sendBtn = (
    <Pressable onPress={() => { void send(); }} disabled={!ready || busy} accessibilityRole="button" accessibilityLabel={t.send}
      style={({ pressed }) => ({ width: 50, height: 50, borderRadius: 25, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', opacity: !ready ? 0.45 : pressed ? 0.85 : 1 })}>
      {busy ? <ActivityIndicator color={p.onBrand} /> : <Icon name="send" size={21} color={p.onBrand} />}
    </Pressable>
  );
  const pickAudience = (a: Audience) => { setAudience(a); try { Storage.setItemSync(AUD_KEY, a); } catch { /* this time only */ } setChoosing(false); };
  const audLabel = audience === 'family' ? t.stAudFamily : audience === 'friends' ? t.stAudFriends : t.stAudAll;
  const size = text.length < 40 ? 34 : text.length < 120 ? 27 : 21;

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => (mentioning ? setMentioning(false) : choosing ? setChoosing(false) : onClose())} statusBarTranslucent navigationBarTranslucent>
      {/* White clock and battery over the photo or the colour. */}
      <StatusBar style="light" />
      <Shell style={{ flex: 1, backgroundColor: media ? '#000' : BACKGROUNDS[bg] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: inset.top + space.sm, paddingHorizontal: space.lg }}>
          <TopBtn icon="x" label={t.close} onPress={onClose} />
          <View style={{ flex: 1 }} />
          {/* "@": choose people to mention. Lit once someone is chosen. */}
          <Pressable onPress={() => { Keyboard.dismiss(); setMentioning(true); }} accessibilityRole="button" accessibilityLabel={t.stMention} accessibilityState={{ selected: mentions.length > 0 }} hitSlop={8}
            style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: mentions.length ? '#ffffff40' : '#00000040', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ color: '#fff', fontSize: 20, lineHeight: 24, ...font.bold }}>@</Text>
          </Pressable>
          {!!media?.isVideo && canTrim() && <TopBtn icon="scissors" label={t.trimVideo} onPress={() => { void trimCur(); }} />}
          {!media && !recording && <TopBtn icon="palette" label={t.stBg} onPress={() => setBg(BG_KEYS[(BG_KEYS.indexOf(bg) + 1) % BG_KEYS.length])} />}
        </View>

        {media ? (
          // A tap on the picture puts the keyboard away, as in WhatsApp's caption screen.
          <Pressable onPress={Keyboard.dismiss} accessible={false} style={{ flex: 1, justifyContent: 'center' }}>
            {media.isVideo ? <PreviewVideo key={media.uri} uri={media.uri} /> : <Image source={{ uri: media.uri }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />}
          </Pressable>
        ) : recording ? (
          <VoiceStatusRecorder bg={bg} audience={audience} mentions={mentionIds} onCancel={() => setRecording(false)} onPosted={onPosted} />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: space.xl }}>
            {/* Empty: the caret stands just before the words "Type a status", as in WhatsApp, instead of in the middle of
                them (QA #41). The box is the same element throughout, so it keeps the keyboard when the first letter comes. */}
            <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
              <TextInput ref={statusBox} value={text} onChangeText={setText} multiline autoFocus maxLength={700}
                selectionColor="#ffffff" accessibilityLabel={t.stType}
                style={[{ color: '#fff', fontSize: size, lineHeight: Math.round(size * 1.25), textAlign: 'center', ...font.bold, padding: 0 }, text ? { flex: 1 } : { minWidth: 3 }]} />
              {!text && <Text pointerEvents="none" style={{ color: '#ffffffa0', fontSize: size, lineHeight: Math.round(size * 1.25), ...font.bold }}>{t.stType}</Text>}
            </View>
          </View>
        )}

        <Reanimated.View style={[{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: restPad, gap: space.sm }, barRise]}>
          {mentions.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
              {mentions.map(m => (
                <Pressable key={m.id} onPress={() => setMentions(l => l.filter(x => x.id !== m.id))} accessibilityRole="button" accessibilityLabel={`${t.deleteWord}: ${m.name}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: '#0000004d' }}>
                  <Text style={{ color: '#fff', fontSize: 14, ...font.medium }}>@{iso(m.name)}</Text>
                  <Icon name="x" size={11} color="#ffffffcc" />
                </Pressable>
              ))}
            </ScrollView>
          )}
          {/* Who sees it, then (as WhatsApp's caption bar) the caption with the send button beside it. On words on a
              colour there is no caption: the pill and the send button share the row. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Pressable onPress={() => setChoosing(true)} accessibilityRole="button" accessibilityLabel={`${t.stShareWith}: ${audLabel}`}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: '#ffffff26', opacity: pressed ? 0.7 : 1 })}>
              <Icon name={audience === 'family' ? 'home' : audience === 'friends' ? 'you' : 'group'} size={16} color="#fff" />
              <Text style={{ ...font.medium, fontSize: 14.5, color: '#fff' }}>{audLabel}</Text>
              <Icon name="chevron" size={13} color="#fff" />
            </Pressable>
            <View style={{ flex: 1 }} />
            {/* Words on a colour: with nothing typed the button is the mic, for a voice status (as WhatsApp's). */}
            {!media && !recording && (text.trim() ? sendBtn : (
              <Pressable onPress={() => { Keyboard.dismiss(); setRecording(true); }} accessibilityRole="button" accessibilityLabel={t.stVoice}
                style={({ pressed }) => ({ width: 50, height: 50, borderRadius: 25, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
                <Icon name="mic-fill" size={22} color={p.onBrand} />
              </Pressable>
            ))}
          </View>
          {/* Several chosen: a strip of them, the one on screen ringed; each can be taken out. */}
          {items.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
              {items.map((m, i) => (
                <Pressable key={m.uri} onPress={() => setCur(i)} accessibilityRole="button" accessibilityState={{ selected: i === cur }} accessibilityLabel={t.stItemOf.replace('{i}', String(i + 1)).replace('{n}', String(items.length))}
                  style={{ width: 52, height: 52, borderRadius: 10, overflow: 'hidden', borderWidth: 2, borderColor: i === cur ? '#fff' : 'transparent' }}>
                  <Image source={{ uri: m.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  {m.isVideo && <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}><Icon name="play" size={16} color="#fff" /></View>}
                  {i === cur && (
                    <Pressable onPress={() => removeItem(i)} accessibilityRole="button" accessibilityLabel={t.deleteWord} hitSlop={6}
                      style={{ position: 'absolute', top: 2, end: 2, width: 18, height: 18, borderRadius: 9, backgroundColor: '#000000aa', alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="x" size={11} color="#fff" />
                    </Pressable>
                  )}
                </Pressable>
              ))}
            </ScrollView>
          )}
          {media && (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
              {/* As WhatsApp's caption box (and the chat's message box): a solid dark pill, readable over any photo, with the
                  field sized by its own line height and even padding, so "Add a caption…", the cursor and the words all sit
                  on its middle line. It grows to a few lines for a long caption. (A 50-high field put the placeholder low.) */}
              <View style={{ flex: 1, minHeight: 50, borderRadius: 25, paddingHorizontal: space.lg, backgroundColor: '#2a2a2c', justifyContent: 'center' }}>
                <TextInput value={caption} onChangeText={setCaption} placeholder={t.stCaption} placeholderTextColor="#ffffff8c" maxLength={700} accessibilityLabel={t.stCaption}
                  multiline selectionColor="#ffffff" style={{ maxHeight: 112, paddingTop: 14, paddingBottom: 14, color: '#fff', fontSize: 17, lineHeight: 22, textAlignVertical: 'center', ...font.regular }} />
              </View>
              {sendBtn}
            </View>
          )}
        </Reanimated.View>
      </Shell>

      <Sheet open={choosing} onClose={() => setChoosing(false)} title={t.stShareWith}>
        {([['all', 'group', t.stAudAll, t.stAudAllNote], ['family', 'home', t.stAudFamily, t.stAudFamilyNote], ['friends', 'you', t.stAudFriends, t.stAudFriendsNote]] as Array<[Audience, IconName, string, string]>).map(([a, ic, label, note]) => (
          <Pressable key={a} onPress={() => pickAudience(a)} accessibilityRole="radio" accessibilityState={{ checked: audience === a }}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.sm, borderRadius: 12, backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={ic} size={19} color={p.onSoft} /></View>
            <View style={{ flex: 1 }}><Txt style={{ fontSize: 17 }}>{label}</Txt><Muted style={{ fontSize: 13.5 }}>{note}</Muted></View>
            {audience === a && <Icon name="check" size={21} color={p.green} />}
          </Pressable>
        ))}
      </Sheet>
      {mentioning && <PeoplePicker title={t.stMention} chosen={mentions} onCancel={() => { setMentioning(false); backToWords(); }} onDone={list => { setMentions(list.slice(0, 20)); setMentioning(false); backToWords(); }} />}
    </Modal>
  );
}

function TopBtn({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: '#00000040', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Icon name={icon} size={20} color="#fff" />
    </Pressable>
  );
}
function PreviewVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, pl => { pl.loop = true; pl.play(); });
  return <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="contain" nativeControls={false} />;
}

// ---- watching -----------------------------------------------------------------------------------------------------

const TEXT_MS = 5000, IMAGE_MS = 6000;

/** Full screen, one person after another, each status in turn. */
function Viewer({ people, start, mine, meId, onClose, onChanged }: { people: StatusPerson[]; start: number; mine: boolean; meId?: number; onClose: () => void; onChanged: () => void }) {
  const inset = useScreenInsets();
  const [who, setWho] = useState(start);
  // Open each person on their first unseen status, as WhatsApp does.
  const firstUnseen = (i: number) => Math.max(0, people[i]?.items.findIndex(x => !x.viewed) ?? 0);
  const [at, setAt] = useState(() => (mine ? 0 : firstUnseen(start)));
  const [paused, setPaused] = useState(false);
  // The names behind the @mentions, asked for once and only when some status here mentions someone.
  const [names, setNames] = useState<Map<number, string>>(() => new Map());
  const anyMention = people.some(x => x.items.some(i => i.mentions?.length));
  useEffect(() => {
    if (!anyMention) return;
    api<Array<{ id: number; name: string }>>('/people').then(r => setNames(new Map(r.map(x => [x.id, x.name])))).catch(() => {});
  }, [anyMention]);
  const [viewers, setViewers] = useState<null | Array<{ id: number; name: string; avatarAt: string | null; viewedAt: string; liked?: boolean }>>(null);
  // The reply bar rides on the keyboard.
  const [kbGap, setKbGap] = useState(0);
  const replyRest = Math.max(inset.bottom - 10, space.md);   // under the reply bar with no keyboard; with it, the bar rests space.sm above it
  // The reply bar rises by its distance from the bottom, set from the keyboard every frame on the native side (not slid: a
  // slid text field draws its cursor and words out of line on the iPhone).
  const kbView = useReanimatedKeyboardAnimation();
  const replyRise = useAnimatedStyle(() => ({ bottom: Math.max(0, Math.abs(kbView.height.value) - replyRest + space.sm) }));
  // Replying: the status itself (the words, the photo, a voice status's mic) moves up into the room above the reply bar,
  // in the same frames as the keyboard, instead of staying centred on the whole screen behind the bar.
  const statusLift = useAnimatedStyle(() => ({ bottom: Math.abs(kbView.height.value) + 64 * kbView.progress.value }));
  const [reply, setReply] = useState<ReplyState | null>(null);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The pill fades in, and out before it goes (a layout-animation fade never ran inside this full-screen modal).
  const pillFade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reply === 'sent' || reply === 'failed') { pillFade.setValue(0); Animated.timing(pillFade, { toValue: 1, duration: 160, useNativeDriver: NATIVE_DRIVER }).start(); }
  }, [reply, pillFade]);
  useEffect(() => () => clearTimeout(replyTimer.current), []);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', e => setKbGap(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbGap(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const progress = useRef(new Animated.Value(0)).current;
  const person = people[who];
  const item = person?.items[at];
  const anim = useRef<Animated.CompositeAnimation | null>(null);
  const left = useRef(0);   // how far the bar had come when paused (0..1)
  // Held while the delete question or the viewers panel is open: nothing may start the bar again until it closes.
  const holding = useRef(false);
  const hold = (on: boolean) => { holding.current = on; if (on) { anim.current?.stop(); progress.stopAnimation(v => { left.current = v; }); } setPaused(on); };

  const next = useCallback(() => {
    if (!person) return onClose();
    if (at + 1 < person.items.length) { setAt(at + 1); return; }
    if (who + 1 < people.length) { setWho(who + 1); setAt(mine ? 0 : firstUnseen(who + 1)); return; }
   
    onClose();
  }, [at, who, person, people.length, mine, onClose]);   // eslint-disable-line react-hooks/exhaustive-deps
  const prev = () => {
    if (at > 0) { setAt(at - 1); return; }
    if (who > 0) { setWho(who - 1); setAt(0); return; }
    progress.setValue(0); run(0);
  };
  const length = item ? (item.kind === 'video' ? Math.min(90_000, item.durationMs || 15_000) : item.kind === 'voice' ? Math.min(61_000, (item.durationMs || 10_000) + 400) : item.kind === 'image' ? IMAGE_MS : TEXT_MS) : TEXT_MS;
  const run = (from: number) => {
    anim.current?.stop();
    if (holding.current) return;
    anim.current = Animated.timing(progress, { toValue: 1, duration: Math.max(200, length * (1 - from)), easing: Easing.linear, useNativeDriver: true });
    anim.current.start(({ finished }) => { if (finished) next(); });
  };
  // Each status starts its bar from nothing, and counts as seen (not mine: the server does not count the poster).
  useEffect(() => {
    if (!item) return;
    progress.setValue(0); left.current = 0; if (!holding.current) setPaused(false);
    run(0);
    if (!mine && !item.viewed && person && person.user.id !== meId) {
      item.viewed = true;
      void api(`/status/${item.id}/view`, { body: {} }).catch(() => {});
    }
    return () => anim.current?.stop();
  }, [who, at]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (paused) { anim.current?.stop(); progress.stopAnimation(v => { left.current = v; }); }
    else if (item) run(left.current);
  }, [paused]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Pull down to close.
  const drop = useRef(new Animated.Value(0)).current;
  const pan = useMemo(() => PanResponder.create({
    // Only a real pull down, and never while the delete card or the viewers panel is open: a tap that moves a little
    // (on Cancel, say) must not close the viewer.
    onMoveShouldSetPanResponder: (_e, g) => !holding.current && g.dy > 18 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderGrant: () => setPaused(true),
    onPanResponderMove: (_e, g) => drop.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_e, g) => {
      if (g.dy > 140 || (g.dy > 60 && g.vy > 1.2)) onClose();
      else { Animated.spring(drop, { toValue: 0, useNativeDriver: false, bounciness: 0 }).start(); if (!holding.current) setPaused(false); }
    },
  }), [drop, onClose]);

  async function showViewers() {
    if (!item) return;
    hold(true);
    setViewers(await api<NonNullable<typeof viewers>>(`/status/${item.id}/viewers`).catch(() => []));
  }
  /** Their contact info: the info page of the one-to-one chat (the one already there, or one started now). */
  async function openProfile(userId: number) {
    hold(true);
    try {
      const pick = (rows: Chat[]) => rows.find(c => c.kind === 'direct' && c.peerId === userId && !c.request) ?? rows.find(c => c.kind === 'direct' && c.peerId === userId);
      let chat = pick(await api<Chat[]>('/circles'));
      if (!chat) {
        const { id } = await openDirect({ userId });
        chat = (await api<Chat[]>('/circles')).find(c => c.id === id);
      }
      if (!chat) throw new Error('no chat');
      const target = chat;
      onClose();
      setTimeout(() => openChat({ ...target, openInfo: true }), Platform.OS === 'ios' ? 350 : 50);
    } catch { toast(t.failed); hold(false); }
  }
  // Asked inside the viewer itself. iOS's own alert closed this full-screen window along with it (Cancel or not),
  // and the app's confirm sheet cannot open over it.
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ownMenu, setOwnMenu] = useState(false);   // my status's ⋯: forward, share, delete
  function remove() { if (!item) return; hold(true); setAsking(true); }
  function confirmRemove() {
    if (!item || deleting) return;
    setDeleting(true);
    api(`/status/${item.id}`, { method: 'DELETE' }).then(() => { onChanged(); onClose(); })
      .catch(() => { toast(t.failed); setDeleting(false); setAsking(false); hold(false); });
  }

  if (!person || !item) return null;
  const headers = sessionHeaders() ?? {};
  return (
    <Modal visible animationType="fade" presentationStyle="overFullScreen" transparent statusBarTranslucent navigationBarTranslucent
      // Android's back: the "Viewed by" panel or the delete question goes first, then the viewer.
      onRequestClose={() => { if (ownMenu) { setOwnMenu(false); hold(false); } else if (viewers) { setViewers(null); hold(false); } else if (asking && !deleting) { setAsking(false); hold(false); } else onClose(); }}>
      <StatusBar style="light" />
      {/* Its colour for words or a voice status (so the room under them, behind the reply bar, is that colour too); black otherwise. */}
      <Animated.View {...pan.panHandlers} style={{ flex: 1, backgroundColor: item.kind === 'text' || item.kind === 'voice' ? BACKGROUNDS[item.bg ?? 'green'] ?? BACKGROUNDS.green : '#000', transform: [{ translateY: drop }] }}>
        {/* What the status is. */}
        <Reanimated.View style={[StyleSheet.absoluteFill, statusLift]}>
          {item.kind === 'text' ? (
            <View style={{ flex: 1, backgroundColor: BACKGROUNDS[item.bg ?? 'green'] ?? BACKGROUNDS.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xl }}>
              <Text style={{ color: '#fff', fontSize: (item.body?.length ?? 0) < 40 ? 34 : (item.body?.length ?? 0) < 120 ? 27 : 21, lineHeight: (item.body?.length ?? 0) < 40 ? 42 : 34, textAlign: 'center', ...font.bold }}>{item.body}</Text>
            </View>
          ) : item.kind === 'voice' ? (
            <VoiceStatusView key={item.id} id={item.id} bg={BACKGROUNDS[item.bg ?? 'green'] ?? BACKGROUNDS.green} paused={paused} />
          ) : item.kind === 'image' ? (
            <Image source={{ uri: `${API_URL}/api/status/${item.id}/media`, headers }} style={{ flex: 1 }} resizeMode="contain" />
          ) : (
            <StatusVideo key={item.id} uri={`${API_URL}/api/status/${item.id}/media`} headers={headers} paused={paused} />
          )}
        </Reanimated.View>

        {/* Taps: left half back, right half on; holding pauses. */}
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
          <Pressable style={{ flex: 1 }} onPress={prev} onLongPress={() => { if (!holding.current) setPaused(true); }} onPressOut={() => { if (paused && !holding.current) setPaused(false); }} delayLongPress={180} accessibilityLabel={t.back} />
          <Pressable style={{ flex: 2 }} onPress={next} onLongPress={() => { if (!holding.current) setPaused(true); }} onPressOut={() => { if (paused && !holding.current) setPaused(false); }} delayLongPress={180} accessibilityLabel={t.next} />
        </View>

        {/* The bars, then who and when. */}
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: inset.top + 6, paddingHorizontal: space.sm }} pointerEvents="box-none">
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {/* Watched bars full, the current one filling, the rest empty. The key changes with that state, so a bar
                that stops being the current one is drawn fresh: still tied to the running animation, it was emptied
                again when the next status reset it to the start. */}
            {person.items.map((_, i) => (
              <View key={`${who}-${i}-${i < at ? 'done' : i > at ? 'next' : 'now'}`} style={{ flex: 1, height: 2.5, borderRadius: 2, backgroundColor: '#ffffff55', overflow: 'hidden' }}>
                <Animated.View style={{ height: '100%', width: '100%', backgroundColor: '#fff', transformOrigin: isRtl ? 'right' : 'left',
                  transform: [{ scaleX: i < at ? 1 : i > at ? 0 : progress }] }} />
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm }} pointerEvents="box-none">
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={10} style={{ width: 32, alignItems: 'center' }}>
              <Icon name="x" size={24} color="#fff" />
            </Pressable>
            {/* Their picture and name open their contact info, as in WhatsApp. */}
            <Pressable onPress={mine ? undefined : () => { void openProfile(person.user.id); }} disabled={mine} accessibilityRole={mine ? undefined : 'button'}
              accessibilityLabel={mine ? undefined : `${t.contactInfo}, ${person.user.name}`} hitSlop={6}
              style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, opacity: pressed ? 0.7 : 1 })}>
              <Avatar name={person.user.name} size={36} photo={avatarSource(person.user.id, person.user.avatarAt)} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ ...font.bold, fontSize: 16, color: '#fff' }}>{mine ? t.stMine : person.user.name}</Text>
                <Text style={{ ...font.regular, fontSize: 13, color: '#ffffffcc' }}>{ago(item.createdAt)}</Text>
              </View>
            </Pressable>
            {mine && (
              <Pressable onPress={() => { hold(true); setOwnMenu(true); }} accessibilityRole="button" accessibilityLabel={t.stMore} hitSlop={10} style={{ padding: 6 }}>
                <Icon name="more-v" size={22} color="#fff" />
              </Pressable>
            )}
          </View>
        </View>

        {/* How a reply is getting on, on the status itself (a toast would sit behind this screen). It floats under the
            header, so nothing on the status moves when it comes and goes. */}
        {reply && reply !== 'sending' && (
          <Animated.View pointerEvents="none" accessibilityLiveRegion="polite"
            style={{ opacity: pillFade, transform: [{ translateY: pillFade.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }], position: 'absolute', top: inset.top + 64, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8,
              paddingHorizontal: 14, height: 34, borderRadius: 17, backgroundColor: reply === 'failed' ? '#b3261ee6' : '#000000b3' }}>
            <Icon name={reply === 'sent' ? 'check' : 'x'} size={16} color="#fff" />
            <Text style={{ color: '#fff', fontSize: 14, ...font.medium }}>{reply === 'sent' ? t.stReplySent : t.tick.failed}</Text>
          </Animated.View>
        )}

        {/* A photo's caption; on my own, who saw it. */}
        {/* On Android the bar rides on the keyboard through the keyboard library (which also handles this pop-up screen's
            own window), so it is never lifted twice when the system also resizes the screen; the iPhone places it by the
            keyboard's height. */}
        <Reanimated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: replyRest, paddingHorizontal: space.md, alignItems: 'center', gap: space.md }, replyRise]} pointerEvents="box-none">
          {item.kind !== 'text' && !!item.body && (
            <View style={{ backgroundColor: '#00000080', borderRadius: 14, paddingHorizontal: space.md, paddingVertical: space.sm }}>
              <Text style={{ color: '#fff', fontSize: 16, lineHeight: 22, textAlign: 'center', ...font.regular }}>{item.body}</Text>
            </View>
          )}
          {/* The people it mentions; my own name stands out. */}
          {!!item.mentions?.length && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
              {item.mentions.map(id => (
                <View key={id} style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, justifyContent: 'center', backgroundColor: id === meId ? '#1daa61' : '#00000080' }}>
                  <Text style={{ color: '#fff', fontSize: 14, ...font.medium }}>@{id === meId ? t.tabYou : iso(names.get(id) ?? '…')}</Text>
                </View>
              ))}
            </View>
          )}
          {!mine && person.user.id !== meId && (
            <ReplyBar key={item.id} status={item} ownerId={person.user.id} ownerName={person.user.name} meId={meId}
              liked={!!item.liked} bottomGap={kbGap}
              onFocus={() => hold(true)} onBlur={() => hold(false)}
              onReply={state => {
                clearTimeout(replyTimer.current);
                setReply(state);
                if (state === 'sending') { hold(true); setReply(null); return; }
                // Not sent with the keyboard still up: the status stays paused while they try again.
                if (state === 'sent' || !kbGap) hold(false);
                replyTimer.current = setTimeout(() => Animated.timing(pillFade, { toValue: 0, duration: 200, useNativeDriver: NATIVE_DRIVER }).start(() => setReply(null)), state === 'sent' ? 1500 : 3200);
              }} onLiked={on => { item.liked = on; }}
              onEncrypted={circleId => { onClose(); setTimeout(() => router.push({ pathname: '/chat/[id]', params: { id: String(circleId) } }), 350); }} />
          )}
          {mine && (
            <Pressable onPress={() => { void showViewers(); }} accessibilityRole="button" accessibilityLabel={t.stViews}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, height: 40, borderRadius: 20, backgroundColor: '#00000066', opacity: pressed ? 0.7 : 1 })}>
              <Icon name="eye" size={18} color="#fff" />
              <Text style={{ ...font.bold, fontSize: 15, color: '#fff' }}>{item.views ?? 0}</Text>
            </Pressable>
          )}
        </Reanimated.View>
      </Animated.View>

      {asking && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#00000099', alignItems: 'center', justifyContent: 'center', padding: space.xl }]}>
          <ConfirmCard title={t.stDelete} body={t.stDeleteBody} ok={t.deleteWord} busy={deleting}
            onCancel={() => { setAsking(false); hold(false); }} onOk={confirmRemove} />
        </View>
      )}
      {ownMenu && (
        <View style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end' }]}>
          <Backdrop onPress={() => { setOwnMenu(false); hold(false); }} />
          <OwnStatusPanel status={item} onClose={() => { setOwnMenu(false); hold(false); }} onDelete={() => { setOwnMenu(false); remove(); }} />
        </View>
      )}
      {/* Who saw it: a panel inside the viewer (a sheet of its own would have to open over this full-screen window). */}
      {viewers !== null && (
        <View style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end' }]}>
          <Backdrop onPress={() => { setViewers(null); hold(false); }} />
          <ViewersPanel viewers={viewers} onClose={() => { setViewers(null); hold(false); }} />
        </View>
      )}
    </Modal>
  );
}

const QUICK = ['😍', '😂', '🙏'];
/**
 * Under someone else's status, as WhatsApp's: the Reply box with the quick reactions inside it at its end, and the
 * heart beside it. Tapping into the box hides the reactions; once something is typed the heart gives way to the green
 * send button. A reply or reaction reaches the poster in their chat; the heart is a like, shown to them alone.
 */
type ReplyState = 'sending' | 'sent' | 'failed';
function ReplyBar({ status, ownerId, ownerName, meId, liked: likedAtFirst, bottomGap, onFocus, onBlur, onReply, onLiked, onEncrypted }: { status: StatusItem; ownerId: number; ownerName: string; meId?: number; liked: boolean; bottomGap: number;
  onFocus: () => void; onBlur: () => void; /** How the reply is getting on, shown on the status itself. */ onReply: (state: ReplyState) => void; onLiked: (on: boolean) => void; onEncrypted: (circleId: number) => void }) {
  const p = usePalette();
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [liked, setLiked] = useState(likedAtFirst);
  const [burst, setBurst] = useState<string | null>(null);
  const pop = useRef(new Animated.Value(0)).current;
  const beat = useRef(new Animated.Value(1)).current;
  const sending = useRef(false);
  const statusId = status.id;
  // The photo's small picture for the quote, made while they look at it, so sending does not wait on it.
  const thumb = useRef<Promise<string | null> | null>(null);
  useEffect(() => { if (status.kind === 'image') thumb.current = statusThumb(status.id); }, [status.id, status.kind]);
  async function send(body: string) {
    const words = body.trim();
    if (!words || sending.current) return;
    // As in WhatsApp: the send button spins while it goes, then the box empties and the status says it was sent.
    sending.current = true; setBusy(true); onReply('sending');
    const done = () => { setText(''); Keyboard.dismiss(); onReply('sent'); };
    const pic = thumb.current ? await Promise.race([thumb.current, new Promise<null>(r => setTimeout(() => r(null), 1500))]) : null;
    // In the chat the reply is the words with the status quoted above them (who, "Status", the caption, the picture).
    const said = (status.body ?? '').replace(/\s+/g, ' ').trim();
    const card = { type: 'status' as const, owner: ownerId, name: ownerName, kind: status.kind, text: said.length > 300 ? `${said.slice(0, 299)}…` : said,
      bg: status.kind === 'text' || status.kind === 'voice' ? status.bg ?? null : null, thumb: pic };
    // Into an end-to-end encrypted chat the phone seals the reply itself (the server cannot write there). The chat list
    // on this phone already says which kind the chat with them is, so an encrypted one does not wait on the server's
    // refusal first; the server chooses the same way (their plain chat if there is one).
    const sealed = async (circleId: number) => {
      const device = getE2ee();
      if (!device) { onReply('failed'); onEncrypted(circleId); return; }   // encryption not set up on this phone: the chat shows how
      await device.sendText(circleId, words, { card });
      done();
    };
    try {
      const mineChats = (savedChats(meId) ?? []).filter(c => c.kind === 'direct' && c.peerId === ownerId);
      const encrypted = !mineChats.some(c => !c.encrypted) ? mineChats.find(c => c.encrypted) : undefined;
      if (encrypted) await sealed(encrypted.id);
      else {
        try { await api(`/status/${statusId}/reply`, { body: { body: words, thumb: pic } }); done(); }
        catch (e) {
          const err = e as { code?: string; data?: { circleId?: number } };
          if (err.code === 'encrypted_chat' && err.data?.circleId) await sealed(err.data.circleId); else throw e;
        }
      }
    } catch { onReply('failed'); }   // the words stay in the box to try again
    finally { sending.current = false; setBusy(false); }
  }
  function react(e: string) {
    setBurst(e); pop.setValue(0);
    Animated.sequence([Animated.spring(pop, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 10 }), Animated.timing(pop, { toValue: 0, duration: 260, delay: 380, useNativeDriver: true })]).start(() => setBurst(null));
    void send(e);
  }
  function like() {
    const on = !liked;
    setLiked(on); onLiked(on);
    if (on) { beat.setValue(0.6); Animated.spring(beat, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 14 }).start(); }
    void api(`/status/${statusId}/like`, { body: { on } }).catch(() => { setLiked(!on); onLiked(!on); });
  }
  const typing = text.trim().length > 0;
  return (
    <View style={{ alignSelf: 'stretch' }}>
      {burst && (
        <Animated.Text pointerEvents="none" style={{ position: 'absolute', alignSelf: 'center', bottom: 80, fontSize: 72, opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.15] }) }] }}>{burst}</Animated.Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', height: 48, borderRadius: 24, paddingStart: space.lg, paddingEnd: 6,
          backgroundColor: '#ffffff1f', borderWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff3d' }}>
          <TextInput value={text} onChangeText={setText} placeholder={t.stReply} placeholderTextColor="#ffffffb0" maxLength={2000} accessibilityLabel={t.stReply}
            onFocus={() => { setFocused(true); onFocus(); }} onBlur={() => { setFocused(false); if (!sending.current) onBlur(); }} returnKeyType="send"
            onSubmitEditing={() => { void send(text); }} selectionColor="#ffffff"
            // Sized by its line height and centred by the pill (48 high, items centred): cursor and "Reply…" on one middle line.
            style={[{ flex: 1, paddingVertical: 0, color: '#fff', fontSize: 17, lineHeight: 22, ...font.regular }, alignStart()]} />
          {/* The reactions live inside the box, and step aside while it is being typed in. */}
          {!focused && !typing && QUICK.map(e => (
            <Pressable key={e} onPress={() => react(e)} disabled={busy} accessibilityRole="button" accessibilityLabel={e} hitSlop={3}
              style={({ pressed }) => ({ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.82 : 1 }] })}>
              <Text style={{ fontSize: 23 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
        {typing ? (
          <Pressable onPress={() => { void send(text); }} disabled={busy} accessibilityRole="button" accessibilityLabel={t.send}
            style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
            {busy ? <ActivityIndicator color={p.onBrand} /> : <Icon name="send" size={20} color={p.onBrand} />}
          </Pressable>
        ) : (
          <Pressable onPress={like} accessibilityRole="button" accessibilityLabel={t.stLike} accessibilityState={{ selected: liked }} hitSlop={6}
            style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <Animated.View style={{ transform: [{ scale: beat }] }}>
              <Icon name={liked ? 'heart-fill' : 'heart'} size={30} color={liked ? p.brand : '#ffffff'} strokeWidth={1.8} />
            </Animated.View>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** The dimmed screen behind a panel, fading in. */
function Backdrop({ onPress }: { onPress: () => void }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(a, { toValue: 1, duration: 200, useNativeDriver: true }).start(); }, [a]);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#00000066', opacity: a }]}>
      <Pressable style={{ flex: 1 }} onPress={onPress} accessibilityLabel={t.close} />
    </Animated.View>
  );
}

/** A small confirm card, drawn inside a full-screen window where neither iOS's alert nor the app's sheet can be. */
function ConfirmCard({ title, body, ok, busy, onCancel, onOk }: { title: string; body: string; ok: string; busy: boolean; onCancel: () => void; onOk: () => void }) {
  const p = usePalette();
  return (
    <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 340, alignSelf: 'center', backgroundColor: p.card, borderRadius: 22, padding: space.lg, gap: space.sm }}>
      <Txt weight="bold" style={{ fontSize: 18 }}>{title}</Txt>
      <Muted style={{ fontSize: 15, lineHeight: 21 }}>{body}</Muted>
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
        <Pressable onPress={onCancel} disabled={busy} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 23, backgroundColor: pressed ? p.line : p.fill, alignItems: 'center', justifyContent: 'center' })}>
          <Txt weight="medium" style={{ fontSize: 16 }}>{t.cancel}</Txt>
        </Pressable>
        <Pressable onPress={onOk} disabled={busy} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 23, backgroundColor: p.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ ...font.bold, fontSize: 16, color: '#fff' }}>{ok}</Text>}
        </Pressable>
      </View>
    </View>
  );
}

function ViewersPanel({ viewers, onClose }: { viewers: Array<{ id: number; name: string; avatarAt: string | null; viewedAt: string; liked?: boolean }>; onClose: () => void }) {
  const p = usePalette();
  const inset = useScreenInsets();
  // Slides up from the foot, as the app's sheets do.
  const y = useRef(new Animated.Value(500)).current;
  useEffect(() => { Animated.spring(y, { toValue: 0, damping: 24, stiffness: 260, mass: 0.9, useNativeDriver: true }).start(); }, [y]);
  return (
    <Animated.View style={{ maxHeight: '60%', backgroundColor: p.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingBottom: Math.max(inset.bottom - space.md, space.lg), transform: [{ translateY: y }] }}>
      <View style={{ alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: p.muted + '40', marginTop: 9 }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md }}>
        <Txt weight="heavy" style={{ flex: 1, fontSize: 20 }}>{t.stViews} · {viewers.length}</Txt>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={8}
          style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, backgroundColor: pressed ? p.line : p.fill, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={16} color={p.muted} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg }}>
        {viewers.length === 0 && <Muted style={{ paddingVertical: space.lg, textAlign: 'center' }}>{t.stNoViews}</Muted>}
        {viewers.map(v => (
          <View key={v.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58 }}>
            <Avatar name={v.name} size={42} photo={avatarSource(v.id, v.avatarAt)} />
            <View style={{ flex: 1 }}><Txt style={{ fontSize: 16.5 }}>{v.name}</Txt><Muted style={{ fontSize: 13.5 }}>{ago(v.viewedAt)}</Muted></View>
            {v.liked && <Icon name="heart-fill" size={22} color={p.brand} />}
          </View>
        ))}
      </ScrollView>
    </Animated.View>
  );
}

function StatusVideo({ uri, headers, paused }: { uri: string; headers: Record<string, string>; paused: boolean }) {
  const player = useVideoPlayer({ uri, headers }, pl => { pl.play(); });
  useEffect(() => { if (paused) player.pause(); else player.play(); }, [paused, player]);
  return <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls={false} />;
}
