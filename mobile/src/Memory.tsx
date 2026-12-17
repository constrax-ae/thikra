import { useCallback, useRef, useEffect, useState, type ReactNode } from 'react';
import { plainText } from '../../core/format';
import { useFocusEffect } from 'expo-router';
import { live } from './live';
import { Aurora, BRAND_DEEP } from './Aurora';
import { Storage } from 'expo-sqlite/kv-store';
import { TAB_SPACE } from './Tabs';
import { savedChats } from './chatCache';

import { useSession } from './session';

const MEM_KEY = 'thekra.memory';
/** The memory list saved for this person (an older copy saved without its owner is not used). */
function savedMemory(user: number | undefined): Entry[] | null {
  if (!user) return null;
  try {
    const s = JSON.parse(Storage.getItemSync(MEM_KEY) ?? 'null') as { user?: number; rows?: Entry[] } | null;
    return s && !Array.isArray(s) && s.user === user && Array.isArray(s.rows) ? s.rows : null;
  } catch { return null; }
}
import { alignOwn } from './textDir';
import { ActivityIndicator, Animated, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text } from './Text';
import { Notices } from './Notices';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, mediaSource, type Chat } from './api';
import { openNewChat, openSealed } from './nav';
import { cardWord, locale, t } from './i18n';
import { Avatar, Card, Eyebrow, FadeIn, HeroArt, TimelineSkeleton, Muted, Press, Txt } from './ui';
import { FORWARD, Icon, type IconName } from './icons';
import { useMotion } from './prefs';
import { cardEdge, elevation, font, radius, space, usePalette } from './theme';

export interface Entry {
  id: number; title: string; summary: string; category: string | null;
  eventDate: string; kind: string; circleId: number; circleName: string;
}

const monthOf = (iso: string) => {
  const d = new Date(`${String(iso).slice(0, 7)}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
};

/**
 * Memory: everything the agent documented, across every family circle — the reason the
 * product exists. The web's page, laid out for a phone: the timeline by month, then a card
 * per circle that opens its archive.
 */
export function Memory({ onOpenCircle, part }: { onOpenCircle?: (c: Chat) => void;
  /** The iPhone has a Family tab and a Memory tab, each with its half of this page; Android keeps both on one page. */
  part?: 'family' | 'memory' }) {
  const families = part !== 'memory', memory = part !== 'family';
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { me } = useSession();
  // What this phone saw last for this person, at once: the tab opens on it, with no skeleton before the answer.
  const [list, setList] = useState<Entry[] | null>(() => savedMemory(me?.id));
  const [circles, setCircles] = useState<Chat[]>(() => (savedChats(me?.id) ?? []).filter(c => c.kind === 'circle' && !c.locked));
  // Nothing saved yet: the skeleton only if the answer is slow, never as a flash.
  const [slow, setSlow] = useState(false);
  useEffect(() => { const h = setTimeout(() => setSlow(true), 600); return () => clearTimeout(h); }, []);
  const [refreshing, setRefreshing] = useState(false);

  const [offline, setOffline] = useState(false);
  // The last list is kept on the phone, as the chat list is: with no connection the tab shows it (and says so) instead of
  // the "your family's memory starts here" welcome, which read as if everything were gone (T30).
  const load = useCallback(async () => {
    try {
      const l = await api<Entry[]>('/me/memory');
      setList(l); setOffline(false);
      Storage.setItem(MEM_KEY, JSON.stringify({ user: me?.id, rows: l })).catch(() => {});
    } catch {
      setOffline(true);
      setList(l => l ?? savedMemory(me?.id));
    }
    // A locked family is left out here, as on the chat list: it shows only under Locked chats, behind the lock.
    api<Chat[]>('/circles').then(l => setCircles(l.filter(c => c.kind === 'circle' && !c.locked))).catch(() => {});
  }, [me?.id]);
  useEffect(() => { load(); }, [load]);
  // Up to date the moment it is looked at: again every time the tab is opened, and, while it is open, a moment after any
  // new message in a family circle (the agent may just have documented it; it decides within a second or two).
  // Back on the tab: refreshed after the tab bar has finished moving, so the switch stays smooth. The first time, at once.
  const seen = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!seen.current) { seen.current = true; void load(); return; }
    const tm = setTimeout(() => { void load(); }, 450);
    return () => clearTimeout(tm);
  }, [load]));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = live.on(f => {
      if (f.t !== 'msg' && f.t !== 'changed' && f.t !== 'circle') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void load(); }, 1500);
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [load]);

  // Grouped by month, newest first, as the server sends them.
  const groups = (list ?? []).reduce<Array<[string, Entry[]]>>((acc, e) => {
    const k = monthOf(e.eventDate); const last = acc[acc.length - 1];
    if (last && last[0] === k) last[1].push(e); else acc.push([k, [e]]);
    return acc;
  }, []);
  const open = (id: number) => { const c = circles.find(x => x.id === id); if (c) onOpenCircle?.({ ...c, openArchive: true }); };

  const droid = Platform.OS === 'android';
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.inset, marginTop: inset.top }}
      contentContainerStyle={{ paddingTop: space.sm, paddingHorizontal: space.lg, paddingBottom: space.xxl + TAB_SPACE, gap: Platform.OS === 'android' ? space.md : space.lg }}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>

      {/* The large title with the green + beside it, then each family as its own section. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: droid ? 0 : space.sm, minHeight: droid ? 52 : undefined }}>
        {/* Android (WhatsApp for Android): the tab's name as a plain top-bar title, and a plain + icon beside it. */}
        <Txt weight={droid ? 'medium' : 'heavy'} accessibilityRole="header" style={droid ? { flex: 1, fontSize: 23, lineHeight: 32 } : { flex: 1, fontSize: 33, lineHeight: 41, letterSpacing: -0.4 }}>{families ? t.tabFamily : t.memoryTitle}</Txt>
        {families && <Pressable onPress={() => openNewChat('circle')} accessibilityRole="button" accessibilityLabel={t.newFamilyCircle} hitSlop={8}
          style={({ pressed }) => droid
            ? { width: 44, height: 44, borderRadius: 22, marginEnd: -10, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' }
            : { width: 36, height: 36, borderRadius: 18, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 }}>
          <Icon name="plus" size={droid ? 25 : 20} color={droid ? p.ink : p.onBrand} strokeWidth={droid ? 1.9 : 2.4} />
        </Pressable>}
      </View>
      {families && <Notices />}
      {/* No family yet: the same welcome as the chat list (create one, or join with an invite). */}
      {!memory && list !== null && circles.length === 0 && <FamilyEmpty />}

      {families && circles.map(c => (
        // Android (WhatsApp for Android's communities): each family is its own full-width white block, without lines.
        <View key={c.id} style={[{ gap: space.xs }, droid && { marginHorizontal: -space.lg, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: p.card }]}>
          {/* The family's name, and "See all": its page, with everything it holds. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm }}>
            <Txt weight="bold" numberOfLines={1} accessibilityRole="header" style={{ flex: 1, fontSize: droid ? 19 : 22, lineHeight: 28 }}>{c.name}</Txt>
            <Pressable onPress={() => onOpenCircle?.({ ...c, openInfo: true })} accessibilityRole="button" accessibilityLabel={`${t.seeAll}, ${c.name}`} hitSlop={6}
              style={({ pressed }) => ({ height: 34, paddingHorizontal: 16, borderRadius: 17, justifyContent: 'center', backgroundColor: pressed ? p.line : p.inset === p.fill ? p.line : p.fill })}>
              <Txt weight="medium" style={{ fontSize: 15 }}>{t.seeAll}</Txt>
            </Pressable>
          </View>
          <FamilyRow face={<Avatar name={c.name} kind="circle" size={50} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />}
            title={c.name} line={lastLine(c)} time={c.lastAt ? whenShort(c.lastAt) : ''} unread={c.unread || 0} muted={!!c.muted} onPress={() => onOpenCircle?.(c)} />
          <FamilyRow face={<Mark icon="envelope" />} title={t.sealedTitle} line={t.familySealedLine} onPress={() => openSealed(c.id)} />
          <FamilyRow face={<Mark icon="archive" />} title={t.archiveTab} line={c.agentActive ? t.memAgentOnShort : t.memoryAgentOff} dot={!!c.agentActive}
            onPress={() => onOpenCircle?.({ ...c, openArchive: true })} last />
        </View>
      ))}
      {/* Another family's invite code: here with the families, not in the chat list's menus (WhatsApp has none there). */}
      {families && circles.length > 0 && (
        <Pressable onPress={() => openNewChat('join')} accessibilityRole="button" hitSlop={6}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 44, opacity: pressed ? 0.6 : 1 })}>
          <Icon name="link" size={17} color={p.green} />
          <Txt weight="medium" color="green" style={{ fontSize: 16 }}>{t.joinWithInvite}</Txt>
        </Pressable>
      )}

      {memory && (families ? (
        <View style={{ gap: 2 }}>
          <Txt weight="bold" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 30 }}>{t.memoryTitle}</Txt>
          <Muted>{t.memoryIntro}</Muted>
        </View>
      ) : <Muted style={{ marginTop: -space.sm }}>{t.memoryIntro}</Muted>)}

      {/* At a glance: how much the family has kept so far. */}
      {memory && !!list?.length && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Summary entries={list} />
        </View>
      )}

      {memory && offline && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name="alert" size={20} color={p.danger} />
          <Txt style={{ flex: 1 }}>{t.offline}</Txt>
          <Press onPress={() => { void load(); }} label={t.upl.retry}><Txt weight="heavy" color="green">{t.upl.retry}</Txt></Press>
        </Card>
      )}
      {!memory ? null : list === null ? (offline || !slow ? null : <TimelineSkeleton rows={3} />) : groups.length === 0 ? (offline ? null : (
        <MemoryEmpty noCircles={circles.length === 0} circles={circles} onChanged={() => { void load(); }} />
      )) : groups.map(([month, entries], gi) => (
        <View key={month}>
          <Eyebrow color="goldDark" style={{ marginBottom: space.sm }}>{month}</Eyebrow>
          {entries.map((e, i) => (
            <FadeIn key={`${e.circleId}-${e.id}`} delay={Math.min(gi * 3 + i, 10) * 40}>
              <Moment e={e} first={i === 0} last={i === entries.length - 1} onPress={() => open(e.circleId)} />
            </FadeIn>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

const CAT_ICON: Record<string, IconName> = {
  birth: 'heart', marriage: 'heart', graduation: 'star', achievement: 'star', travel: 'globe',
  health: 'shield', passing: 'memory', family_news: 'chats', other: 'sparkle',
};

/** The summary often repeats the title with the author in front ("Rizwan: …"); then it says nothing new. */
const sameText = (title: string, summary: string) => {
  const strip = (x: string) => x.replace(/^[^:：]{1,40}[:：]\s*/, '').replace(/[.…\s]+$/g, '').trim().toLowerCase();
  const a = strip(title), b = strip(summary);
  return !b || a === b || b.startsWith(a.replace(/…$/, '')) || a.startsWith(b);
};

/** One documented moment on the timeline: a gold dot on the rail, then the card. */
function Moment({ e, first, last, onPress }: { e: Entry; first: boolean; last: boolean; onPress: () => void }) {
  const p = usePalette();
  const d = new Date(`${String(e.eventDate).slice(0, 10)}T00:00:00`);
  const when = Number.isNaN(d.getTime()) ? e.eventDate : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  // The server shortens titles; the summary usually holds the whole sentence after "Author: ".
  // Show the fuller of the two once, and the summary as a second line only when it adds something.
  const full = (e.summary ?? '').replace(/^[^:：]{1,40}[:：]\s*/, '').trim();
  const main = full.length > e.title.replace(/…$/, '').length && sameText(e.title, e.summary ?? '') ? full : e.title.replace(/…$/, '');
  const extra = !sameText(e.title, e.summary ?? '');
  return (
    // The gap to the next moment is this row's paddingBottom; the line reaches down through it
    // (bottom: -gap) to meet the next row's line, so the rail runs unbroken from dot to dot.
    <View style={{ flexDirection: 'row', gap: space.md, paddingBottom: last ? 0 : space.md }}>
      {/* The rail: one continuous gold line through a dot per moment. The dot sits level with
          the card's category label (card padding 14 + half the 24pt label = 26, minus half the dot). */}
      <View style={{ width: 14 }}>
        <View style={{ position: 'absolute', left: 6, width: 2, backgroundColor: '#c79a3b59', top: first ? 26 : 0, ...(last ? { height: first ? 0 : 26 } : { bottom: -space.md }) }} />
        <View style={{ position: 'absolute', left: 1, top: 20, width: 12, height: 12, borderRadius: 6, backgroundColor: p.gold, borderWidth: 2, borderColor: p.inset }} />
      </View>
      <Press onPress={onPress} scaleTo={0.98} label={e.title}
        style={[{ flex: 1, padding: space.md + 2, borderRadius: radius.lg + 2, backgroundColor: p.card,
          borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, gap: space.sm }, elevation(p, 1)]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          {!!e.category && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, height: 24, borderRadius: 12, backgroundColor: p.greenSoft }}>
              <Icon name={CAT_ICON[e.category] ?? 'sparkle'} size={13} color={p.green} />
              <Txt size="caption" weight="heavy" color="green">{t.cat[e.category] ?? e.category}</Txt>
            </View>
          )}
          <View style={{ flex: 1 }} />
          <Muted style={{ fontSize: 12 }}>{when}</Muted>
        </View>
        <Txt weight="medium" numberOfLines={4} style={{ lineHeight: 23, ...alignOwn(main) }}>{main}</Txt>
        {extra && <Muted numberOfLines={2} style={alignOwn(e.summary)}>{e.summary}</Muted>}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Avatar name={e.circleName} kind="direct" size={18} />
          <Muted numberOfLines={1} style={{ fontSize: 12, flex: 1 }}>{e.circleName}</Muted>
          <Icon name="chevron" size={14} color={p.muted} rotate={FORWARD} />
        </View>
      </Press>
    </View>
  );
}

/**
 * The family's memory at a glance: how many moments are kept, since when, and of what kind.
 * A brand card so it reads as the page's headline, not as one more list item.
 */
export function Summary({ entries }: { entries: Array<{ category: string | null; eventDate: string }> }) {
  const p = usePalette();
  const byCat = Object.entries(entries.reduce<Record<string, number>>((acc, e) => { const c = e.category ?? 'other'; acc[c] = (acc[c] ?? 0) + 1; return acc; }, {}))
    .sort((a, b) => b[1] - a[1]);
  const oldest = entries.reduce((m, e) => (e.eventDate < m ? e.eventDate : m), entries[0]?.eventDate ?? '');
  const since = oldest ? new Date(`${oldest.slice(0, 10)}T00:00:00`).toLocaleDateString(locale(), { month: 'short', year: 'numeric' }) : '';
  return (
    <View style={[{ flex: 1, borderRadius: 24, backgroundColor: BRAND_DEEP, padding: space.lg, gap: space.md, overflow: 'hidden' }, elevation(p, 3)]}>
      {/* The brand's living background, as on the sign-in screen and the profile card. */}
      <Aurora />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Txt weight="heavy" style={{ color: '#f0d28a', fontSize: 44, lineHeight: 50, letterSpacing: -1 }}>{entries.length}</Txt>
        <View style={{ flex: 1 }}>
          <Txt weight="medium" style={{ color: '#ffffff' }}>{t.archEntries}</Txt>
          {!!since && <Txt size="small" style={{ color: '#ffffffb3' }}>{since} →</Txt>}
        </View>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="sparkle" size={22} color="#f0d9a0" />
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {byCat.map(([c, n]) => (
          <View key={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: '#ffffff1f' }}>
            <Icon name={CAT_ICON[c] ?? 'sparkle'} size={13} color="#ffffff" />
            <Txt size="caption" weight="medium" style={{ color: '#ffffff' }}>{t.cat[c] ?? c}</Txt>
            <Txt size="caption" weight="heavy" style={{ color: '#f0d9a0' }}>{n}</Txt>
          </View>
        ))}
      </View>
    </View>
  );
}

/** A dot that breathes while the agent is documenting, and sits still and grey when it is off. */
function AgentDot({ on }: { on: boolean }) {
  const p = usePalette();
  const [v] = useState(() => new Animated.Value(1));
  const moving = useMotion();
  useEffect(() => {
    if (!on || !moving) { v.setValue(1); return; }   // off, or animations off: a steady dot
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.35, duration: 900, useNativeDriver: true }),   // endless: kept off the JS thread
      Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [on, v, moving]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: on ? p.brand : p.line, opacity: on ? v : 1 }} />;
}

/** Nothing documented yet: what this page will hold, and the three steps that fill it. */
/**
 * Nothing documented yet. What will appear (a few example moments), then something to do about it right here: each
 * family with its memory keeper switch (for its admins), or the way to start a family when there is none.
 */
function MemoryEmpty({ noCircles, circles = [], onChanged }: { noCircles: boolean; circles?: Chat[]; onChanged?: () => void }) {
  const p = usePalette();
  const [busy, setBusy] = useState<number | null>(null);
  const [on, setOn] = useState<Record<number, boolean>>({});
  async function toggle(c: Chat, v: boolean) {
    setBusy(c.id); setOn(o => ({ ...o, [c.id]: v }));
    try { await api(`/circles/${c.id}`, { method: 'PATCH', body: { agentActive: v } }); onChanged?.(); }
    catch { setOn(o => ({ ...o, [c.id]: !v })); }
    finally { setBusy(null); }
  }
  return (
    <View style={{ gap: space.xl, paddingTop: space.md }}>
      <View style={{ alignItems: 'center', gap: space.md }}>
        {/* What the page will hold: a few moments on the gold rail, drawn as an example that fades out. */}
        <ExampleTimeline />
        <Txt weight="bold" style={{ fontSize: 22, lineHeight: 28, textAlign: 'center' }}>{t.memEmptyTitle}</Txt>
        <Muted style={{ textAlign: 'center', fontSize: 15.5, lineHeight: 22, paddingHorizontal: space.md }}>{noCircles ? t.memoryEmptyBody : t.memStep3}</Muted>
      </View>

      {noCircles ? (
        <View style={{ gap: space.lg }}>
          {/* How it comes to life, in three short steps. */}
          <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden', ...cardEdge(p) }}>
            {([['home', t.memStep1], ['sparkle', t.memStep2], ['star', t.memStep3]] as Array<[IconName, string]>).map(([icon, line], i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={icon} size={17} color={p.onSoft} />
                </View>
                <View style={{ flex: 1, minHeight: 56, justifyContent: 'center', paddingEnd: space.lg, paddingVertical: space.sm,
                  borderBottomWidth: i < 2 ? StyleSheet.hairlineWidth : 0, borderBottomColor: p.line }}>
                  <Txt style={{ fontSize: 15.5, lineHeight: 21 }}>{line}</Txt>
                </View>
              </View>
            ))}
          </View>
          <View style={{ gap: space.sm }}>
            <Pressable onPress={() => openNewChat('circle')} accessibilityRole="button"
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 50, borderRadius: 25, backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 })}>
              <Icon name="plus" size={18} color={p.onBrand} strokeWidth={2.4} />
              <Txt weight="bold" style={{ color: p.onBrand, fontSize: 16.5 }}>{t.newFamilyCircle}</Txt>
            </Pressable>
            <Pressable onPress={() => openNewChat('join')} accessibilityRole="button"
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 50, borderRadius: 25, backgroundColor: pressed ? p.pressed : p.card })}>
              <Icon name="link" size={17} color={p.green} />
              <Txt weight="bold" color="green" style={{ fontSize: 16.5 }}>{t.joinWithInvite}</Txt>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={{ gap: 7 }}>
          <Muted style={{ fontSize: 13.5, paddingHorizontal: space.lg, ...font.medium }}>{t.agentMode}</Muted>
          <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden', ...cardEdge(p) }}>
            {circles.map((c, i) => {
              const active = on[c.id] ?? !!c.agentActive;
              const admin = c.role === 'owner' || c.role === 'admin';
              return (
                <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }}>
                  <Avatar name={c.name} kind="circle" size={40} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
                  <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingEnd: space.lg,
                    borderBottomWidth: i < circles.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: p.line }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt numberOfLines={1} style={{ fontSize: 17 }}>{c.name}</Txt>
                      <Muted numberOfLines={1} style={{ fontSize: 13.5 }}>{active ? t.memAgentOnShort : t.memoryAgentOff}</Muted>
                    </View>
                    {admin && (busy === c.id ? <ActivityIndicator color={p.green} /> : (
                      // Centred on its own, as the Settings switches are: iOS 26's wider, flatter switch otherwise sat at the top of the
                      // row and ran into the right edge.
                      <Switch value={active} onValueChange={v => { void toggle(c, v); }} accessibilityLabel={`${t.agentMode}, ${c.name}`} style={{ alignSelf: 'center' }}
                        trackColor={{ true: p.brand, false: p.line }} thumbColor="#ffffff" ios_backgroundColor={p.line} />
                    ))}
                  </View>
                </View>
              );
            })}
          </View>
          <Muted style={{ fontSize: 13, lineHeight: 18, paddingHorizontal: space.lg }}>{t.agentModeHelp}</Muted>
        </View>
      )}
    </View>
  );
}

/**
 * No family yet. A preview of the section a family gets on this tab (its chat, sealed messages, archive), drawn faint,
 * then the welcome, what a family holds, and the two ways in: create one, or join with an invite.
 */
function FamilyEmpty() {
  const p = usePalette();
  const bar = (w: number | `${number}%`, h = 10) => <View style={{ height: h, width: w, borderRadius: h / 2, backgroundColor: p.fill }} />;
  const items: Array<[IconName, string, string]> = [
    ['heart', t.featCircleTitle, t.featCircleBody], ['memory', t.featMemoryTitle, t.featMemoryBody], ['envelope', t.featSealedTitle, t.featSealedBody],
  ];
  return (
    <View style={{ gap: space.xl, paddingTop: space.sm }}>
      {/* The example: one family's section, as it will look here, fading towards its foot. */}
      <View style={{ backgroundColor: p.card, borderRadius: 18, padding: space.lg, gap: space.md, ...cardEdge(p) }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flex: 1 }}>{bar('46%', 14)}</View>
          <View style={{ height: 28, width: 70, borderRadius: 14, backgroundColor: p.fill }} />
        </View>
        {([['group', null, 1], ['envelope', t.sealedTitle, 0.7], ['archive', t.archiveTab, 0.42]] as Array<[IconName, string | null, number]>).map(([icon, title, op], i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, opacity: op }}>
            {i === 0
              ? <View style={{ width: 46, height: 46, borderRadius: 23, overflow: 'hidden' }}><Avatar name="" kind="circle" size={46} /></View>
              : <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={21} color={p.onSoft} /></View>}
            <View style={{ flex: 1, gap: 7 }}>
              {title ? <Txt weight="medium" numberOfLines={1} style={{ fontSize: 15.5 }}>{title}</Txt> : bar('52%', 12)}
              {bar(i === 0 ? '78%' : '64%')}
            </View>
            {i === 0 && <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...font.bold, fontSize: 11, color: p.onBrand }}>3</Text>
            </View>}
          </View>
        ))}
      </View>

      <View style={{ alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm }}>
        <Txt weight="bold" style={{ fontSize: 22, lineHeight: 28, textAlign: 'center' }}>{t.onbTitle}</Txt>
        <Muted style={{ textAlign: 'center', fontSize: 15.5, lineHeight: 22 }}>{t.onbText}</Muted>
      </View>

      {/* What a family holds, in one white block. */}
      <View style={{ backgroundColor: p.card, borderRadius: 14, overflow: 'hidden', ...cardEdge(p) }}>
        {items.map(([icon, title, body], i) => (
          <View key={icon} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.lg }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={icon} size={17} color={p.onSoft} />
            </View>
            <View style={{ flex: 1, minHeight: 62, justifyContent: 'center', paddingEnd: space.lg, paddingVertical: space.sm,
              borderBottomWidth: i < items.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: p.line }}>
              <Txt weight="medium" style={{ fontSize: 16 }}>{title}</Txt>
              <Muted style={{ fontSize: 13.5, lineHeight: 18 }}>{body}</Muted>
            </View>
          </View>
        ))}
      </View>

      <View style={{ gap: space.sm }}>
        <Pressable onPress={() => openNewChat('circle')} accessibilityRole="button"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 50, borderRadius: 25, backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 })}>
          <Icon name="plus" size={18} color={p.onBrand} strokeWidth={2.4} />
          <Txt weight="bold" style={{ color: p.onBrand, fontSize: 16.5 }}>{t.newFamilyCircle}</Txt>
        </Pressable>
        <Pressable onPress={() => openNewChat('join')} accessibilityRole="button"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, height: 50, borderRadius: 25, backgroundColor: pressed ? p.pressed : p.card })}>
          <Icon name="link" size={17} color={p.green} />
          <Txt weight="bold" color="green" style={{ fontSize: 16.5 }}>{t.joinWithInvite}</Txt>
        </Pressable>
      </View>
    </View>
  );
}

/** Three example moments on the gold rail, each fainter than the one above: a preview, not real entries (no text). */
function ExampleTimeline() {
  const p = usePalette();
  const day = (m: number, d: number) => new Date(new Date().getFullYear(), m, d).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
  const rows: Array<[IconName, string, string, number]> = [
    ['star', t.cat.graduation ?? 'Graduation', day(5, 12), 0.92],
    ['heart', t.cat.birth ?? 'Birth', day(2, 3), 0.62],
    ['heart', t.cat.marriage ?? 'Marriage', day(0, 21), 0.32],
  ];
  return (
    <View style={{ alignSelf: 'stretch', paddingStart: 22 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ position: 'absolute', left: 6, top: 26, bottom: 30, width: 2, backgroundColor: '#c79a3b59' }} />
      {rows.map(([icon, label, date, op], i) => (
        <View key={i} style={{ opacity: op, marginBottom: space.md }}>
          <View style={{ position: 'absolute', left: -21, top: 20, width: 12, height: 12, borderRadius: 6, backgroundColor: p.gold, borderWidth: 2, borderColor: p.inset }} />
          <View style={{ backgroundColor: p.card, borderRadius: 16, padding: 14, gap: 10, ...cardEdge(p) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: p.greenSoft }}>
                <Icon name={icon} size={12} color={p.onSoft} />
                <Txt size="caption" weight="heavy" style={{ color: p.onSoft }}>{label}</Txt>
              </View>
              <View style={{ flex: 1 }} />
              <Muted style={{ fontSize: 12.5 }}>{date}</Muted>
            </View>
            <View style={{ gap: 7 }}>
              <View style={{ height: 10, width: '88%', borderRadius: 5, backgroundColor: p.fill }} />
              <View style={{ height: 10, width: '56%', borderRadius: 5, backgroundColor: p.fill }} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

/** One line of a family's section, as a community's groups are drawn: picture, name, a grey line, the time. */
function FamilyRow({ face, title, line, time, unread = 0, muted, dot, onPress, last }: { face: ReactNode; title: string; line: string; time?: string; unread?: number; muted?: boolean; dot?: boolean; onPress: () => void; last?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: pressed ? p.pressed : undefined, borderRadius: 12 })}>
      {face}
      <View style={{ flex: 1, minWidth: 0, minHeight: 72, justifyContent: 'center', gap: 2, borderBottomWidth: last || Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Txt weight="medium" numberOfLines={1} style={{ flex: 1, fontSize: 17 }}>{title}</Txt>
          {!!time && <Txt style={{ fontSize: 14, color: unread && !muted ? p.green : p.muted }}>{time}</Txt>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {dot !== undefined && <AgentDot on={dot} />}
          <Muted numberOfLines={1} style={{ flex: 1, fontSize: 15 }}>{line}</Muted>
          {muted && <Icon name="mute" size={16} color={p.muted} />}
          {unread > 0 && (
            <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: muted ? p.mutedFill : p.tick }}>
              <Txt style={{ fontSize: 12, color: p.onBrand, ...font.bold }}>{unread > 99 ? '99+' : unread}</Txt>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

/** The round mark of a family's own part (its letters, its archive), as WhatsApp marks a community's announcements. */
function Mark({ icon }: { icon: IconName }) {
  const p = usePalette();
  return <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={24} color={p.onSoft} /></View>;
}

/** The family chat's last message in a few words. An encrypted one cannot be read here, so it says only that there is one. */
function lastLine(c: Chat): string {
  if (!c.lastKind) return (c.members ?? 1) === 1 ? t.oneMember : `${c.members} ${t.members}`;
  const who = c.lastFromMe ? `${t.you}: ` : c.lastAuthor ? `${c.lastAuthor}: ` : '';
  const what = c.lastKind === 'encrypted' ? t.encNewMessage : c.lastKind === 'deleted' ? t.deletedPreview : c.lastKind === 'voice' ? t.voice
    : c.lastKind === 'image' ? t.photo : c.lastKind === 'video' ? t.attachVideo : c.lastKind === 'file' ? t.attachFile : plainText(c.lastText ?? '') || cardWord(c.lastKind) || '';
  return c.lastKind === 'encrypted' ? what : who + what;
}

/** Today's time, a weekday this week, else the date, as the chat list writes it. */
function whenShort(iso: string): string {
  const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString(locale(), { weekday: 'long' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' });
}
