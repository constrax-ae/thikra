import { useCallback, useRef, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { live } from './live';
import { Aurora, BRAND_DEEP } from './Aurora';
import { Storage } from 'expo-sqlite/kv-store';
import { TAB_SPACE } from './Tabs';

const MEM_KEY = 'thekra.memory';
import { alignOwn } from './textDir';
import { Animated, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Notices } from './Notices';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, mediaSource, type Chat } from './api';
import { openSealed } from './nav';
import { locale, t } from './i18n';
import { Avatar, Card, Eyebrow, FadeIn, HeroArt, TimelineSkeleton, Muted, Press, Txt } from './ui';
import { FORWARD, Icon, type IconName } from './icons';
import { useMotion } from './prefs';
import { elevation, radius, space, usePalette, NATIVE_DRIVER } from './theme';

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
export function Memory({ onOpenCircle }: { onOpenCircle?: (c: Chat) => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [list, setList] = useState<Entry[] | null>(null);
  const [circles, setCircles] = useState<Chat[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [offline, setOffline] = useState(false);
  // The last list is kept on the phone, as the chat list is: with no connection the tab shows it (and says so) instead of
  // the "your family's memory starts here" welcome, which read as if everything were gone (T30).
  const load = useCallback(async () => {
    try {
      const l = await api<Entry[]>('/me/memory');
      setList(l); setOffline(false);
      Storage.setItem(MEM_KEY, JSON.stringify(l)).catch(() => {});
    } catch {
      setOffline(true);
      const saved = await Storage.getItem(MEM_KEY).then(x => (x ? JSON.parse(x) as Entry[] : null)).catch(() => null);
      setList(l => l ?? saved);
    }
    api<Chat[]>('/circles').then(l => setCircles(l.filter(c => c.kind === 'circle'))).catch(() => {});
  }, []);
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

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.inset, marginTop: inset.top }}
      contentContainerStyle={{ paddingTop: space.sm, paddingHorizontal: space.lg, paddingBottom: space.xxl + TAB_SPACE, gap: space.lg }}
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>

      <Txt weight="heavy" accessibilityRole="header" style={{ fontSize: 33, lineHeight: 41, letterSpacing: -0.4 }}>{t.tabFamily}</Txt>
      <Notices />

      {/* The family's chats and letters first; the archive they build up is below. */}
      <Card padded={false} style={{ overflow: 'hidden' }}>
        {circles.map(c => (
          <Pressable key={c.id} onPress={() => onOpenCircle?.(c)} accessibilityRole="button" accessibilityLabel={c.name}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingStart: space.md }, pressed && { backgroundColor: p.pressed }]}>
            <Avatar name={c.name} kind="circle" round size={46} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md, paddingEnd: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
              <View style={{ flex: 1 }}>
                <Txt weight="medium" numberOfLines={1} style={{ fontSize: 17 }}>{c.name}</Txt>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <AgentDot on={!!c.agentActive} />
                  <Muted>{c.agentActive ? t.memAgentOnShort : t.memoryAgentOff}</Muted>
                </View>
              </View>
              <Pressable onPress={() => onOpenCircle?.({ ...c, openArchive: true })} accessibilityRole="button" accessibilityLabel={`${t.openArchive} ${c.name}`} hitSlop={10}
                style={{ paddingVertical: space.sm }}><Txt size="small" weight="medium" color="green">{t.openArchive}</Txt></Pressable>
            </View>
          </Pressable>
        ))}
        <Pressable onPress={() => openSealed()} accessibilityRole="button" accessibilityLabel={t.sealedTitle}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md }, pressed && { backgroundColor: p.pressed }]}>
          <View style={{ width: 46, alignItems: 'center' }}><Icon name="envelope" size={24} color={p.muted} /></View>
          <Txt weight="medium" style={{ flex: 1, fontSize: 17 }}>{t.sealedTitle}</Txt>
          <Icon name="chevron" size={18} color={p.muted} rotate={FORWARD} />
        </Pressable>
      </Card>

      <View style={{ gap: 2 }}>
        <Txt weight="bold" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 30 }}>{t.memoryTitle}</Txt>
        <Muted>{t.memoryIntro}</Muted>
      </View>

      {/* At a glance: how much the family has kept so far. */}
      {!!list?.length && (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Summary entries={list} />
        </View>
      )}

      {offline && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name="alert" size={20} color={p.danger} />
          <Txt style={{ flex: 1 }}>{t.offline}</Txt>
          <Press onPress={() => { void load(); }} label={t.upl.retry}><Txt weight="heavy" color="green">{t.upl.retry}</Txt></Press>
        </Card>
      )}
      {list === null ? (offline ? null : <TimelineSkeleton rows={3} />) : groups.length === 0 ? (offline ? null : (
        <MemoryEmpty noCircles={circles.length === 0} />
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
      Animated.timing(v, { toValue: 0.35, duration: 900, useNativeDriver: NATIVE_DRIVER }),
      Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: NATIVE_DRIVER }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [on, v, moving]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: on ? p.brand : p.line, opacity: on ? v : 1 }} />;
}

/** Nothing documented yet: what this page will hold, and the three steps that fill it. */
function MemoryEmpty({ noCircles }: { noCircles: boolean }) {
  const p = usePalette();
  const steps = [t.memStep1, t.memStep2, t.memStep3];
  return (
    <Card style={{ alignItems: 'center', gap: space.lg, paddingVertical: space.xl }}>
      <HeroArt icon="memory" size={0.9} />
      <FadeIn delay={80} style={{ alignItems: 'center', gap: space.sm }}>
        <Txt size="title" weight="medium" style={{ textAlign: 'center' }}>{t.memEmptyTitle}</Txt>
        <Muted style={{ textAlign: 'center', lineHeight: 20 }}>{noCircles ? t.memoryEmptyBody : t.memoryNoEntries}</Muted>
      </FadeIn>
      <View style={{ alignSelf: 'stretch', gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, paddingTop: space.lg }}>
        <Eyebrow>{t.memHowTitle}</Eyebrow>
        {steps.map((s, i) => (
          <FadeIn key={i} delay={140 + i * 70} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md + 2, backgroundColor: p.fill }}>
            <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Txt size="small" weight="heavy" color="green">{i + 1}</Txt>
            </View>
            <Txt size="small" style={{ flex: 1 }}>{s}</Txt>
          </FadeIn>
        ))}
      </View>
    </Card>
  );
}

