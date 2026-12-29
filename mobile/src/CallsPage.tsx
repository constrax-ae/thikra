// Calls (TAM-08): the call history, newest first, as WhatsApp's Calls on the iPhone (iOS 26): round floating buttons,
// a large title, a search pill, the round Call / Schedule / Favourites actions, then "Recent", one row per call (a thin ↙
// or ↗ and which way it went, red when a call to me was missed, when, and a handset at the end that calls back). A tap on
// the row opens the chat. Group calls show the group and ring it again. It is a tab, where WhatsApp has it.
// Server: GET /api/calls/history (one row per person for a group call).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, FlatList, Keyboard, Platform, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, avatarSource, mediaSource, type Chat } from './api';
import { startVoiceCall, useCall } from './calls';
import { startGroupCall } from './groupCalls';
import { alignStart, isRtl, locale, t } from './i18n';
import { Icon } from './icons';
import { live } from './live';
import { TAB_SPACE } from './Tabs';
import { router, useFocusEffect } from 'expo-router';
import { elevation, space, usePalette } from './theme';
import { Avatar, DropMenu, Field, ListSkeleton, Muted, Sheet, Txt } from './ui';
import { TextInput } from './Text';

export interface CallRow {
  id: number; circleId: number | null; peer: { id: number; name: string; avatarAt: string | null };
  direction: 'in' | 'out'; outcome: 'answered' | 'missed' | 'declined'; secs: number | null; at: string;
  /** A group call: the group, shown instead of the person who started it. */
  group?: { name: string; kind: string; photo: number | null };
}


/** WhatsApp's time at the end of a row: the time today, "Yesterday", the weekday this week, then the date. */
function whenOf(iso: string): string {
  const d = new Date(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: '2-digit' });
}

const missedByMe = (c: CallRow) => c.direction === 'in' && c.outcome !== 'answered';

function callBack(c: CallRow) {
  if (!c.circleId) return;
  if (c.group) void startGroupCall(c.circleId, c.group.name);
  else void startVoiceCall(c.circleId, { id: c.peer.id, name: c.peer.name, avatarAt: c.peer.avatarAt });
}

function openChatOf(c: CallRow) {
  if (c.circleId) router.push({ pathname: '/chat/[id]', params: { id: String(c.circleId) } });
}

export function CallsPage() {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  const [rows, setRows] = useState<CallRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [missedOnly, setMissedOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [picking, setPicking] = useState<'all' | 'favs' | null>(null);
  const [searching, setSearching] = useState(false);   // Android: the top bar turns into the search, as WhatsApp's
  const [menu, setMenu] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await api<CallRow[]>('/calls/history?limit=200')); setFailed(false); } catch { setFailed(true); setRows(r => r ?? []); }
  }, []);
  useEffect(() => {
    void load();
    // A call that ended leaves a line in its chat: that message is the cue to look again.
    const off = live.on(f => { if (f.t === 'message' || f.t === 'messages' || f.t === 'gcall_end') void load(); });
    const sub = AppState.addEventListener('change', s => { if (s === 'active') void load(); });
    return () => { off(); sub.remove(); };
  }, [load]);
  // The call made or taken from this very tab: when it is over the list is read again, a moment later so the server has
  // written its line. (Without a socket the "message" cue above may never come, and the tab never lost focus.)
  const callPhase = useCall().phase;
  useEffect(() => {
    if (callPhase !== 'ended' && callPhase !== 'idle') return;
    const id = setTimeout(() => { void load(); }, 800);
    return () => clearTimeout(id);
  }, [callPhase, load]);
  // A tab stays mounted: each time it is opened again, the newest calls (one that just ended may not have sent a cue here).
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const shown = useMemo(() => (rows ?? []).filter(c => (!missedOnly || missedByMe(c)) && (!q.trim() || (c.group?.name ?? c.peer.name).toLowerCase().includes(q.trim().toLowerCase()))), [rows, q, missedOnly]);

  // WhatsApp's floating round buttons at the top (iOS 26), here: back, and a new call.
  const roundBtn = (icon: 'chevron' | 'call', label: string, onPress: () => void, plus?: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: p.menu,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2, opacity: pressed ? 0.6 : 1 })}>
      {icon === 'chevron' ? <Icon name="chevron" size={26} color={p.ink} strokeWidth={2} rotate={isRtl ? -90 : 90} /> : <Icon name="call" size={23} color={p.ink} />}
      {plus && <View style={{ position: 'absolute', top: 9, end: 8 }}><Icon name="plus" size={11} color={p.ink} strokeWidth={2.6} /></View>}
    </Pressable>
  );

  // The row of round actions under the search, as WhatsApp's four (Call / Schedule / Keypad / Favourites); Tamtim has no
  // keypad, so its third shows only the calls I missed (green while on).
  const action = (icon: 'call' | 'calendar' | 'call-missed-line' | 'heart', label: string, onPress: () => void, on?: boolean) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={on === undefined ? undefined : { selected: on }}
      style={{ flex: 1, alignItems: 'center', gap: 9 }}>
      {({ pressed }) => (<>
        <View style={{ width: 66, height: 66, borderRadius: 33, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? p.greenSoft : pressed ? p.pressed : p.fill }}>
          <Icon name={icon} size={29} color={on ? p.onSoft : p.ink} strokeWidth={1.7} />
        </View>
        <Txt numberOfLines={1} style={{ fontSize: 14, color: on ? p.green : p.muted }}>{label}</Txt>
      </>)}
    </Pressable>
  );

  const header = (
    <View style={{ paddingHorizontal: space.lg, paddingBottom: 4 }}>
      {/* iPhone: the title sits in the top row beside the new-call button; Android keeps it here, under its plain bar. */}
      {!ios && <Txt weight="heavy" accessibilityRole="header" style={{ fontSize: 34, lineHeight: 42, letterSpacing: -0.4, marginTop: 4 }}>{t.callsTitle}</Txt>}
      {/* The search: a full pill, as WhatsApp's. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, paddingHorizontal: 14, marginTop: ios ? 4 : 12, backgroundColor: p.fill }}>
        <Icon name="search" size={19} color={p.ink} />
        <TextInput value={q} onChangeText={setQ} placeholder={t.callsSearch} placeholderTextColor={p.muted} returnKeyType="search"
          style={[{ flex: 1, fontSize: 17, color: p.ink, paddingVertical: 0 }, alignStart()]} accessibilityLabel={t.callsSearch} />
        {!!q && <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.clearSearch}><Icon name="x" size={16} color={p.muted} /></Pressable>}
      </View>
      {!q.trim() && (
        <View style={{ flexDirection: 'row', marginTop: 22, marginHorizontal: -space.sm }}>
          {action('call', t.callsCall, () => setPicking('all'))}
          {action('calendar', t.callsSchedule, () => router.push('/reminders'))}
          {action('call-missed-line', t.callsMissed, () => setMissedOnly(v => !v), missedOnly)}
          {action('heart', t.callsFavourites, () => setPicking('favs'))}
        </View>
      )}
      {shown.length > 0 && <Txt weight="heavy" style={{ fontSize: 22, marginTop: q.trim() ? 18 : 30, marginBottom: 6 }}>{missedOnly ? t.callsMissed : t.callsRecent}</Txt>}
    </View>
  );

  // WhatsApp for Android's Calls tab: "Favourites" with its "Add favourite" row, then "Recent"; the actions live in ⋮ and
  // the green button in the corner.
  const section = (label: string) => <Txt weight="medium" style={{ fontSize: 16, marginTop: space.md, marginBottom: space.xs, paddingHorizontal: space.lg }}>{label}</Txt>;
  const droidHeader = (
    <View>
      {!q.trim() && !missedOnly && (<>
        {section(t.callsFavourites)}
        <Pressable onPress={() => setPicking('favs')} accessibilityRole="button" accessibilityLabel={t.callsAddFav}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: space.lg, minHeight: 64, backgroundColor: pressed ? p.pressed : 'transparent' })}>
          <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}>
            <Icon name="heart-fill" size={20} color={p.onBrand} />
          </View>
          <Txt style={{ fontSize: 17 }}>{t.callsAddFav}</Txt>
        </Pressable>
      </>)}
      {shown.length > 0 && section(missedOnly ? t.callsMissed : t.callsRecent)}
    </View>
  );

  if (!ios) return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      {/* The same 56 dp bar under the status bar as the other tabs'. */}
      <View style={{ paddingTop: inset.top, paddingStart: searching ? space.xs : space.lg, paddingEnd: space.xs, flexDirection: 'row', alignItems: 'center', minHeight: 56 + inset.top }}>
        {searching ? (<>
          <Pressable onPress={() => { setSearching(false); setQ(''); Keyboard.dismiss(); }} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={6}
            style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="arrow-back" size={23} color={p.ink} />
          </Pressable>
          <TextInput autoFocus value={q} onChangeText={setQ} placeholder={t.callsSearch} placeholderTextColor={p.muted} returnKeyType="search"
            accessibilityLabel={t.callsSearch} style={[{ flex: 1, fontSize: 18, color: p.ink, paddingVertical: 8, marginStart: space.xs }, alignStart()]} />
          {!!q && (
            <Pressable onPress={() => setQ('')} accessibilityRole="button" accessibilityLabel={t.clearSearch} hitSlop={6}
              style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="x" size={21} color={p.muted} />
            </Pressable>
          )}
        </>) : (<>
          <Txt weight="regular" accessibilityRole="header" style={{ flex: 1, fontSize: 22, lineHeight: 30 }}>{missedOnly ? t.callsMissed : t.callsTitle}</Txt>
          <Pressable onPress={() => setSearching(true)} accessibilityRole="button" accessibilityLabel={t.callsSearch} hitSlop={6}
            style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="search" size={23} color={p.ink} />
          </Pressable>
          <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel={t.moreActions} hitSlop={6}
            style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="more-v" size={23} color={p.ink} />
          </Pressable>
        </>)}
      </View>
      <FlatList
        data={rows === null ? [] : shown} keyExtractor={c => String(c.id)} ListHeaderComponent={droidHeader}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: 110 }}
        refreshControl={<RefreshControl refreshing={refreshing} colors={[p.green]} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={rows === null ? <ListSkeleton rows={6} /> : failed && !rows.length ? (
          <Muted style={{ textAlign: 'center', paddingTop: 50, paddingHorizontal: space.xl }}>{t.callsFailed}</Muted>
        ) : (
          <View style={{ alignItems: 'center', gap: 8, paddingTop: 50, paddingHorizontal: space.xl }}>
            <Txt weight="bold" style={{ fontSize: 17, textAlign: 'center' }}>{q.trim() ? t.noResults : missedOnly ? t.callsNoMissed : t.callsNone}</Txt>
            {!q.trim() && <Muted style={{ textAlign: 'center', fontSize: 14, lineHeight: 20 }}>{t.callsNoneNote}</Muted>}
          </View>
        )}
        renderItem={({ item, index }) => <CallLine c={item} last={index === shown.length - 1} />}
      />
      {/* WhatsApp's green button in the corner: a new call. */}
      <Pressable onPress={() => setPicking('all')} accessibilityRole="button" accessibilityLabel={t.callsNew}
        style={({ pressed }) => [{ position: 'absolute', end: space.lg, bottom: space.lg, width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
          backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 }, elevation(p, 2)]}>
        <Icon name="call" size={24} color={p.onBrand} />
        <View style={{ position: 'absolute', top: 13, end: 11 }}><Icon name="plus" size={11} color={p.onBrand} strokeWidth={2.8} /></View>
      </Pressable>
      <DropMenu open={menu} onClose={() => setMenu(false)} items={[
        { label: missedOnly ? t.callsAll : t.callsMissed, onPress: () => { setMenu(false); setMissedOnly(v => !v); } },
        { label: t.callsSchedule, onPress: () => { setMenu(false); router.push('/reminders'); } },
        { label: t.settingsTab, onPress: () => { setMenu(false); router.push('/you'); } },
      ]} />
      <NewCall open={picking !== null} favs={picking === 'favs'} onClose={() => setPicking(null)} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top }}>
      {ios ? (
        <View style={{ height: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingStart: space.lg, paddingEnd: space.md }}>
          <Txt weight="heavy" accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: 34, lineHeight: 42, letterSpacing: -0.4 }}>{t.callsTitle}</Txt>
          {roundBtn('call', t.callsNew, () => setPicking('all'), true)}
        </View>
      ) : (
        // Android: a plain top bar with a new-call button, as WhatsApp for Android's tabs (the large title stays in the list).
        <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: space.sm }}>
          <Pressable onPress={() => setPicking('all')} accessibilityRole="button" accessibilityLabel={t.callsNew} hitSlop={8}
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
            <Icon name="call" size={23} color={p.ink} />
          </Pressable>
        </View>
      )}
      <FlatList
        data={rows === null ? [] : shown} keyExtractor={c => String(c.id)} ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: TAB_SPACE + space.xl }}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={rows === null ? <ListSkeleton rows={6} /> : failed && !rows.length ? (
          <Muted style={{ textAlign: 'center', paddingTop: 50, paddingHorizontal: space.xl }}>{t.callsFailed}</Muted>
        ) : (
          <View style={{ alignItems: 'center', gap: 8, paddingTop: 50, paddingHorizontal: space.xl }}>
            <Txt weight="bold" style={{ fontSize: 17, textAlign: 'center' }}>{q.trim() ? t.noResults : missedOnly ? t.callsNoMissed : t.callsNone}</Txt>
            {!q.trim() && <Muted style={{ textAlign: 'center', fontSize: 14, lineHeight: 20 }}>{t.callsNoneNote}</Muted>}
          </View>
        )}
        renderItem={({ item, index }) => <CallLine c={item} last={index === shown.length - 1} />}
      />
      <NewCall open={picking !== null} favs={picking === 'favs'} onClose={() => setPicking(null)} />
    </View>
  );
}

function CallLine({ c, last }: { c: CallRow; last: boolean }) {
  const p = usePalette();
  const red = missedByMe(c);
  const name = c.group?.name ?? c.peer.name;
  // WhatsApp's second line: a thin arrow and which way it went; a call to me nobody answered is "Missed", in red.
  const what = red ? t.callsMissedOne : c.direction === 'in' ? t.callsIncoming : t.callsOutgoing;
  const photo = c.group ? (c.group.photo ? mediaSource(`/api/media/${c.group.photo}`) : undefined) : avatarSource(c.peer.id, c.peer.avatarAt);
  return (
    // A tap on the row opens the chat; the handset at the end calls back (WhatsApp's camera or handset there).
    <Pressable onPress={() => openChatOf(c)} disabled={!c.circleId} accessibilityRole="button"
      accessibilityLabel={`${name}, ${what}, ${whenOf(c.at)}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingStart: space.lg, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <Avatar name={name} size={42} kind={c.group ? (c.group.kind === 'group' ? 'group' : 'circle') : 'direct'} photo={photo} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingEnd: space.lg,
        borderBottomWidth: last || Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Txt numberOfLines={1} style={{ fontSize: 17.5, color: red ? p.danger : p.ink }}>{name}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {/* ↙ in, ↗ out: the thin arrow WhatsApp draws. */}
            <View style={{ transform: [{ rotate: c.direction === 'in' ? '180deg' : '0deg' }] }}><Icon name="arrow-out" size={15} color={p.muted} /></View>
            <Muted numberOfLines={1} style={{ fontSize: 15, flexShrink: 1 }}>{c.group ? `${what} · ${t.callsGroup}` : what}</Muted>
          </View>
        </View>
        <Muted style={{ fontSize: 15 }}>{whenOf(c.at)}</Muted>
        <Pressable onPress={() => callBack(c)} disabled={!c.circleId} hitSlop={10} accessibilityRole="button" accessibilityLabel={`${t.callsTapHint}: ${name}`}
          style={({ pressed }) => ({ width: 36, height: 40, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
          <Icon name="call" size={23} color={p.ink} />
        </Pressable>
      </View>
    </Pressable>
  );
}

/** A new call: the people with a one-to-one chat, newest first; a tap rings them. */
function NewCall({ open, favs, onClose }: { open: boolean; favs?: boolean; onClose: () => void }) {
  const p = usePalette();
  const [list, setList] = useState<Chat[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!open) { setQ(''); return; }
    api<Chat[]>('/circles').then(l => {
      const seen = new Set<number>();
      setList(l.filter(c => c.kind === 'direct' && c.peerId && !c.request && (!favs || c.favourite)).sort((a, b) => String(b.lastAt ?? '').localeCompare(String(a.lastAt ?? '')))
        .filter(c => (seen.has(c.peerId!) ? false : (seen.add(c.peerId!), true))));
    }).catch(() => setList([]));
  }, [open, favs]);
  const shown = (list ?? []).filter(c => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Sheet open={open} onClose={onClose} title={favs ? t.callsFavourites : t.callsNew}>
      <View style={{ gap: space.sm, paddingBottom: space.md }}>
        {/* The search only once there is something to search. */}
        {!!list?.length && <Field icon="search" value={q} onChange={setQ} placeholder={t.callsSearch} />}
        {/* Plain rows: the sheet scrolls itself (a list inside it would be a list inside a list). */}
        {list === null ? <ListSkeleton rows={4} />
          : !list.length && favs ? (
            <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
              <View style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: p.fill }}>
                <Icon name="heart" size={28} color={p.green} />
              </View>
              <Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 21, paddingHorizontal: space.lg }}>{t.callsNoFavs}</Muted>
            </View>
          )
          : !shown.length ? <Muted style={{ textAlign: 'center', paddingVertical: space.xl }}>{t.noResults}</Muted>
          : shown.map(c => (
            <Pressable key={c.id} onPress={() => { onClose(); void startVoiceCall(c.id, { id: c.peerId!, name: c.name, avatarAt: c.peerAvatarAt ?? null }); }}
              accessibilityRole="button" accessibilityLabel={`${t.callsNew}: ${c.name}`}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: pressed ? p.pressed : 'transparent' })}>
              <Avatar name={c.name} size={42} photo={avatarSource(c.peerId!, c.peerAvatarAt)} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1, fontSize: 16 }}>{c.name}</Txt>
              <Icon name="call" size={21} color={p.green} />
            </Pressable>
          ))}
      </View>
    </Sheet>
  );
}
