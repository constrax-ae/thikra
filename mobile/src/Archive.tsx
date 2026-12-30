import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { alignOwn } from './textDir';
import { ActivityIndicator, Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { api, ApiError, mediaSource, openBook, type Chat, type CircleDetail, type ExcerptLine } from './api';
import { lang, locale, num, t } from './i18n';
import { toast } from './feedback';
import { FORWARD, Icon, type IconName } from './icons';
import { Avatar, Badge, Button, EmptyState, Eyebrow, FadeIn, Field, IconTile, TimelineSkeleton, Muted, Picker, Txt } from './ui';
import { ExampleTimeline, Summary } from './Memory';
import { AlbumsSection } from './Albums';
import { ImportScreen } from './Import';
import { cardEdge, font, radius, space, useIsDark, usePalette } from './theme';
import { MemoryEditSheet, MemoryFacts, MemoryFilterBar, MemoryWaiting, NO_FILTER, byHeading, filterQuery, headingOf, shownTitle, whenText, type MemoryFields, type MemoryFilter, type TreePerson } from './MemoryUi';

export interface Entry extends MemoryFields {
  id: number; title: string; summary: string; category: string | null;
  eventDate: string; source: 'auto' | 'manual'; kind: string; status?: string;
  protected?: number; pending?: number; canAct?: boolean;
  media?: Array<{ id: number; kind?: string; thumb?: number | null }>;
}

const CAT_ICON: Record<string, IconName> = {
  birthday: 'heart', birth: 'heart', marriage: 'heart', graduation: 'star', achievement: 'star', travel: 'globe',
  health: 'shield', passing: 'memory', family_news: 'chats', other: 'sparkle',
  engagement: 'heart', pregnancy: 'heart', career: 'star', gathering: 'group',
};
// The timeline's heading for a memory: as exactly as its date is known (MemoryUi.headingOf).
const monthOf = headingOf;

/**
 * One circle's archive: what the agent documented from this family's messages — the
 * thing Tamtim does that WhatsApp does not. Same shape as the web's Archive tab: search,
 * the family story book, then the events by month on a gold rail.
 */
export function Archive({ chat, detail, focus, onFocusDone }: { chat: Chat; detail: CircleDetail | null;
  /** A memory to open on (from a gallery photo's "Event" badge): scrolled to and outlined for a moment. */ focus?: number | null; onFocusDone?: () => void }) {
  const p = usePalette();
  const dark = useIsDark();
  const [list, setList] = useState<Entry[] | null>(null);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [year, setYear] = useState(new Date().getFullYear());
  const [yearOpen, setYearOpen] = useState(false);
  const manager = detail?.role === 'owner' || detail?.role === 'admin';
  const [importing, setImporting] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);   // the index of the book, folded until asked for (a long family history is a long list)
  const [albumsKey, setAlbumsKey] = useState(0);   // bumped after an import so the albums list reloads
  // The Memory keeper, switched on from here by a manager (the page shows it at once; the info page has the same switch).
  const [agentOn, setAgentOn] = useState<boolean | null>(null);
  const [switching, setSwitching] = useState(false);
  const keeperOn = agentOn ?? !!detail?.agentActive;
  async function keeper(on: boolean) {
    setSwitching(true);
    try { await api(`/circles/${chat.id}`, { method: 'PATCH', body: { agentActive: on } }); setAgentOn(on); }
    catch { Alert.alert(t.failed); }
    finally { setSwitching(false); }
  }

  // Event memories (Nabeel's spec): the family tree they link to, the filters, the edit sheet, and what waits for the family.
  const [tree, setTree] = useState<TreePerson[]>([]);
  const [filter, setFilter] = useState<MemoryFilter>(NO_FILTER);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [waitKey, setWaitKey] = useState(0);
  useEffect(() => { api<TreePerson[]>(`/circles/${chat.id}/persons`).then(setTree).catch(() => setTree([])); }, [chat.id]);
  const filtered = filter !== NO_FILTER && !!(filter.person || filter.year || filter.category || filter.photos);
  // Which filter the list on screen was loaded for: after a change the old list gives way to the skeleton until the new one
  // arrives, so it never reads as the answer to the new choice (it stayed up for seconds with no sign of loading).
  const filterKey = filterQuery(filter);
  const [listFor, setListFor] = useState(filterKey);
  const load = useCallback(async () => {
    try { setList(await api<Entry[]>(`/circles/${chat.id}/archive?q=${encodeURIComponent(q)}${filterKey}`)); setLoadFailed(false); }
    catch { setList(l => l ?? []); setLoadFailed(true); }
    setListFor(filterKey);
  }, [chat.id, q, filterKey]);
  // The list could not be read (no connection, the server away): said so with a way to try again, never shown as an
  // archive with nothing in it.
  const [loadFailed, setLoadFailed] = useState(false);
  const loadingFilter = list !== null && listFor !== filterKey;
  useEffect(() => { const h = setTimeout(load, 200); return () => clearTimeout(h); }, [load]);
  // The story opens on the newest year that has events (#28: it showed this year, empty, while every event was last year).
  // Only once, and only until the person picks a year themselves.
  const yearPicked = useRef(false);
  useEffect(() => {
    if (yearPicked.current || q || !list?.length) return;
    const newest = Math.max(...list.map(e => Number(e.eventDate?.slice(0, 4)) || 0));
    if (newest > 1900) { setYear(newest); yearPicked.current = true; }
  }, [list, q]);

  const remove = (e: Entry) => Alert.alert(t.removeFromArchive, e.summary.slice(0, 120), [
    { text: t.cancel, style: 'cancel' },
    { text: t.removeFromArchive, style: 'destructive', onPress: async () => { try { await api(`/archive/${e.id}`, { method: 'DELETE' }); await load(); } catch { Alert.alert(t.failed); } } },
  ]);

  // Opened on one memory: any search or filter that would hide it is cleared, then the list scrolls to it and outlines it for
  // 2.5 seconds (as the web does).
  const listRef = useRef<FlatList<Entry>>(null);
  const [lit, setLit] = useState<number | null>(null);
  useEffect(() => { if (focus) { setQ(''); setFilter(NO_FILTER); } }, [focus]);
  useEffect(() => {
    if (!focus || list === null || q || filter !== NO_FILTER || listFor !== filterKey) return;
    const index = byHeading(list).flatMap(g => g[1]).findIndex(e => e.id === focus);
    if (index < 0) {
      // Not in the archive list: it may still wait for the family (a plan to confirm, a question). Then the waiting card,
      // at the top, shows it outlined.
      let gone = false;
      let off: ReturnType<typeof setTimeout> | undefined;
      api<{ pending: Entry[]; questions: Entry[] }>(`/circles/${chat.id}/archive/waiting`).then(w => {
        if (gone) return;
        if (![...w.pending, ...w.questions].some(e => e.id === focus)) { onFocusDone?.(); return; }
        setLit(focus);
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
        off = setTimeout(() => { setLit(null); onFocusDone?.(); }, 2850);
      }).catch(() => { if (!gone) onFocusDone?.(); });
      return () => { gone = true; if (off) clearTimeout(off); };
    }
    setLit(focus);
    const go = setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.15, animated: true }), 350);
    const off = setTimeout(() => { setLit(null); onFocusDone?.(); }, 2850);
    return () => { clearTimeout(go); clearTimeout(off); };
  }, [focus, list, q, filter, listFor, filterKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  const years = Array.from({ length: 12 }, (_, i) => new Date().getFullYear() - i);
  // In heading order: each month or year once, memories with no known date last under "Date unknown".
  const rows = useMemo(() => byHeading(list ?? []).flatMap(g => g[1]), [list]);
  const header = (
    <View style={{ gap: space.md, paddingBottom: space.lg }}>
      {/* This circle's memory at a glance — the same card as the Memory tab. */}
      {!q.trim() && rows.length > 0 && <Summary entries={rows} />}

      {/* The family story, as a book cover in the archive's gold: its name, the year (tap to change), and Read. */}
      <View style={{ borderRadius: 22, overflow: 'hidden', padding: 18, gap: 14, backgroundColor: p.card, ...cardEdge(p) }}>
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id="story" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={p.gold} stopOpacity={0.30} />
              <Stop offset="0.65" stopColor={p.gold} stopOpacity={0.06} />
              <Stop offset="1" stopColor={p.gold} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#story)" />
        </Svg>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          {/* The book: a cover with its spine. */}
          <View style={{ width: 54, height: 68, borderRadius: 8, borderTopStartRadius: 3, borderBottomStartRadius: 3, backgroundColor: p.gold, alignItems: 'center', justifyContent: 'center',
            shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
            <View style={{ position: 'absolute', start: 5, top: 0, bottom: 0, width: 2, backgroundColor: '#00000026' }} />
            <Icon name="book" size={24} color="#fff" />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Txt weight="bold" numberOfLines={2} style={{ fontSize: 18 }}>{detail?.storyTitle || t.storyHead}</Txt>
            <Muted numberOfLines={2} style={{ fontSize: 13 }}>{t.archStoryLine}</Muted>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable onPress={() => setYearOpen(true)} accessibilityRole="button" accessibilityLabel={`${t.bookYear}: ${year}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 14, borderRadius: 22,
              backgroundColor: pressed ? p.pressed : p.inset })}>
            <Icon name="calendar" size={15} color={p.goldDark} />
            <Txt weight="bold" style={{ fontSize: 15, color: p.goldDark }}>{num(year)}</Txt>
            <Icon name="chevron" size={14} color={p.goldDark} />
          </Pressable>
          <Pressable onPress={() => { openBook(chat.id, year, lang).catch(() => Alert.alert(t.failed)); }} accessibilityRole="button" accessibilityLabel={t.archReadStory}
            style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, borderRadius: 22,
              backgroundColor: p.brand, opacity: pressed ? 0.85 : 1 })}>
            <Txt weight="bold" style={{ fontSize: 15, color: p.onBrand }}>{t.archReadStory}</Txt>
            <Icon name="arrow-out" size={15} color={p.onBrand} />
          </Pressable>
        </View>
      </View>

      {/* The Memory keeper: whether it is saving the family's moments, and (for a manager) the switch, right here. */}
      {/* Until the circle is loaded, whether the keeper is on is not known: a quiet placeholder, never a moment of "Off". */}
      {!q.trim() && !detail && agentOn === null && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: p.card, ...cardEdge(p) }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: p.fill }} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={{ height: 12, width: '45%', borderRadius: 6, backgroundColor: p.fill }} />
            <View style={{ height: 10, width: '80%', borderRadius: 5, backgroundColor: p.fill }} />
          </View>
        </View>
      )}
      {!q.trim() && (!!detail || agentOn !== null) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: p.card, ...cardEdge(p) }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: keeperOn ? p.greenSoft : p.fill }}>
            <Icon name="sparkle" size={20} color={keeperOn ? p.onSoft : p.muted} />
            <View style={{ position: 'absolute', end: 1, top: 1, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: p.card, backgroundColor: keeperOn ? p.green : p.muted }} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt weight="bold" style={{ fontSize: 15 }}>{t.agentMode}</Txt>
            <Muted numberOfLines={2} style={{ fontSize: 13 }}>{keeperOn ? t.archKeeperOn : t.archKeeperOff}</Muted>
          </View>
          {manager && (
            <Pressable onPress={() => { void keeper(!keeperOn); }} disabled={switching} accessibilityRole="switch" accessibilityState={{ checked: keeperOn, busy: switching }} accessibilityLabel={t.agentMode}
              style={({ pressed }) => ({ height: 34, minWidth: 74, paddingHorizontal: 14, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                backgroundColor: keeperOn ? (pressed ? p.pressed : p.fill) : p.brand, opacity: pressed ? 0.85 : 1 })}>
              {switching ? <ActivityIndicator size="small" color={keeperOn ? p.ink : p.onBrand} />
                : <Txt weight="bold" style={{ fontSize: 13, color: keeperOn ? p.ink : p.onBrand }}>{keeperOn ? t.archTurnOff : t.archTurnOn}</Txt>}
            </Pressable>
          )}
        </View>
      )}

      {/* The family's albums (from a WhatsApp import), and the way to make one. */}
      {!!detail && !q.trim() && <AlbumsSection circle={detail} refreshKey={albumsKey} />}
      {manager && !q.trim() && (
        <Pressable onPress={() => setImporting(true)} accessibilityRole="button" accessibilityLabel={t.importButton}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: pressed ? p.pressed : p.card, ...cardEdge(p) })}>
          <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#25d36624' }}>
            <Icon name="upload" size={19} color="#25d366" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt weight="bold" style={{ fontSize: 15 }}>{t.importButton}</Txt>
            <Muted numberOfLines={2} style={{ fontSize: 13 }}>{t.archImportLine}</Muted>
          </View>
          <View style={{ transform: [{ rotate: `${FORWARD}deg` }] }}><Icon name="chevron" size={18} color={p.muted} /></View>
        </Pressable>
      )}

      {/* Search only once there is something to search. */}
      {(rows.length > 0 || !!q || filtered) && <Field icon="search" onCard value={q} onChange={setQ} placeholder={t.searchArchive} returnKeyType="search" />}
      {(rows.length > 0 || filtered) && <MemoryFilterBar tree={tree} value={filter} onChange={setFilter} />}
      {/* The index of the book: every memory's day and title in order; a tap brings it into view. */}
      {rows.length > 3 && !q.trim() && !loadingFilter && (
        <View style={{ borderRadius: 18, backgroundColor: p.card, ...cardEdge(p) }}>
          <Pressable onPress={() => setIndexOpen(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: indexOpen }} accessibilityLabel={t.archIndex}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 14, minHeight: 48 }}>
            <Icon name="book" size={17} color={p.goldDark} />
            <Txt weight="bold" style={{ flex: 1, fontSize: 15 }}>{t.archIndex}</Txt>
            <Muted style={{ fontSize: 13 }}>{num(rows.length)}</Muted>
            <View style={{ transform: [{ rotate: indexOpen ? '180deg' : '0deg' }] }}><Icon name="chevron" size={16} color={p.muted} /></View>
          </Pressable>
          {indexOpen && rows.map((e, index) => (
            <Pressable key={e.id} accessibilityRole="button"
              onPress={() => { setLit(e.id); listRef.current?.scrollToIndex({ index, viewPosition: 0.15, animated: true }); setTimeout(() => setLit(v => (v === e.id ? null : v)), 2500); }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 14, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, backgroundColor: pressed ? p.pressed : undefined })}>
              <Muted style={{ fontSize: 12.5, fontVariant: ['tabular-nums'] }}>{whenText(e, 'card')}</Muted>
              <Txt numberOfLines={1} style={{ flex: 1, fontSize: 14.5, ...alignOwn(shownTitle(e.title)) }}>{shownTitle(e.title) || e.summary}</Txt>
            </Pressable>
          ))}
        </View>
      )}
      {/* Plans to confirm and the agent's questions: what waits for the family. */}
      <MemoryWaiting circleId={chat.id} tree={tree} refreshKey={waitKey} lit={lit} onChanged={() => { void load(); }} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.inset }}>
      <FlatList
        ref={listRef}
        // Rows are of unknown height: when the row is not laid out yet, go near it, then to it.
        onScrollToIndexFailed={info => { listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false }); setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.15, animated: true }), 250); }}
        data={loadingFilter ? [] : rows} keyExtractor={e => String(e.id)} ListHeaderComponent={header}
        contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl * 2 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={p.green} onRefresh={async () => { setRefreshing(true); setWaitKey(k => k + 1); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={list === null || loadingFilter ? <TimelineSkeleton rows={3} /> : loadFailed ? (
          <View style={{ borderRadius: 18, backgroundColor: p.card, ...cardEdge(p), paddingBottom: space.md, alignItems: 'center' }}>
            <EmptyState icon="search" title={t.offline} />
            <Button label={t.tryAgain} kind="soft" onPress={() => { void load(); }} />
          </View>
        ) : (
          q.trim() || filtered ? (
            <View style={{ borderRadius: 18, backgroundColor: p.card, ...cardEdge(p) }}><EmptyState icon="search" title={q.trim() ? t.chatNoMatch : t.mem.emptyPerson} /></View>
          ) : (
            // Nothing kept yet: what the archive will hold, drawn as its timeline, and the kinds of moments it keeps.
            <View style={{ gap: 16 }}>
              <View style={{ gap: 4, paddingHorizontal: 4 }}>
                <Txt weight="bold" style={{ fontSize: 20 }}>{t.archEmptyTitle}</Txt>
                <Muted style={{ fontSize: 14, lineHeight: 20 }}>{keeperOn ? t.emptyArchive : t.archEmptyOff}</Muted>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(['birth', 'marriage', 'graduation', 'travel', 'achievement'] as const).map(k => (
                  <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: p.card, ...cardEdge(p) }}>
                    <Icon name={CAT_ICON[k]} size={14} color={p.goldDark} />
                    <Txt weight="medium" style={{ fontSize: 13 }}>{t.cat[k] ?? k}</Txt>
                  </View>
                ))}
              </View>
              <ExampleTimeline />
            </View>
          )
        )}
        renderItem={({ item: e, index }) => {
          const m = monthOf(e);
          const first = index === 0 || monthOf(rows[index - 1]) !== m;
          const last = index === rows.length - 1 || monthOf(rows[index + 1]) !== m;
          // The summary is "Author: what was said"; show the words once and the author quietly below.
          const title = shownTitle(e.title);   // a photo or a voice note with no words: "Photo", not its marker
          const split = /^([^:：]{1,40})[:：]\s*([\s\S]+)$/.exec(e.summary || title || '');
          const author = split?.[1] ?? '';
          const text = split?.[2] ?? (e.summary || title);
          const when = whenText(e, 'card');   // no more exact than the date is known (a month, a year, or only its words)
          return (
            <FadeIn delay={Math.min(index, 8) * 40}>
              {first && <Eyebrow color="goldDark" style={{ marginBottom: space.sm, marginTop: index ? space.md : 0 }}>{m}</Eyebrow>}
              {/* Same timeline as Memory: one unbroken gold line, a dot level with each label. */}
              <View style={{ flexDirection: 'row', gap: space.md, paddingBottom: last ? 0 : space.md }}>
                <View style={{ width: 14 }}>
                  <View style={{ position: 'absolute', left: 6, width: 2, backgroundColor: '#c79a3b59', top: first ? 26 : 0, ...(last ? { height: first ? 0 : 26 } : { bottom: -space.md }) }} />
                  <View style={{ position: 'absolute', left: 1, top: 20, width: 12, height: 12, borderRadius: 6, backgroundColor: p.gold, borderWidth: 2, borderColor: p.inset }} />
                </View>
                <Pressable onPress={e.canEdit ? () => setEditing(e) : undefined} onLongPress={manager && !e.protected ? () => remove(e) : undefined} delayLongPress={400}
                  accessibilityRole={e.canEdit ? 'button' : undefined} accessibilityHint={e.canEdit ? t.mem.edit : undefined}
                  style={[{ flex: 1, backgroundColor: p.card, borderRadius: 14, padding: space.md + 2, gap: space.sm, ...cardEdge(p) }, lit === e.id && { borderWidth: 2, borderColor: p.green }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 24 }}>
                    {!!e.category && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, height: 24, borderRadius: 12, backgroundColor: p.greenSoft }}>
                        <Icon name={CAT_ICON[e.category] ?? 'sparkle'} size={13} color={p.green} />
                        <Txt size="caption" weight="heavy" color="green">{t.cat[e.category] ?? e.category}</Txt>
                      </View>
                    )}
                    {!!e.pending && <Badge tone="warn">{t.pending}</Badge>}
                    {/* Where the event stands (the memory agent's status): a completed one needs no word. */}
                    {!!e.memoryStatus && e.memoryStatus !== 'completed' && (e.memoryStatus === 'cancelled'
                      ? <Badge tone="bad">{t.mem.status.cancelled}</Badge>
                      // Amber, the web's own: this theme's "gold" is green, and the chip read as one more kind chip.
                      : <View style={{ paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: dark ? '#3a2a10' : '#fdf0d5' }}>
                          <Text style={{ fontSize: 11, ...font.heavy, color: dark ? '#f5b454' : '#8a4b00' }}>{t.mem.status[e.memoryStatus] ?? e.memoryStatus}</Text>
                        </View>)}
                    {e.source === 'manual' && <Badge tone="neutral">{t.manual}</Badge>}
                    <View style={{ flex: 1 }} />
                    <Muted style={{ fontSize: 12 }}>{when}</Muted>
                    {manager && !e.protected && (
                      <Pressable onPress={() => remove(e)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t.removeFromArchive}
                        style={({ pressed }) => [{ width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginEnd: -6 }, pressed && { backgroundColor: p.dangerSoft }]}>
                        <Icon name="trash" size={15} color={p.muted} />
                      </Pressable>
                    )}
                  </View>
                  {/* A memory's own title, when it says more than the words below (a named person's birthday). */}
                  {e.kind === 'event' && !!title && !text.includes(title.replace(/…$/, '')) && <Txt weight="bold" style={{ fontSize: 16, ...alignOwn(title) }}>{title}</Txt>}
                  <Txt weight="medium" style={{ lineHeight: 23, ...alignOwn(text) }}>{text}</Txt>
                  <MemoryFacts e={{ ...e, kind: e.kind }} />
                  {e.kind === 'event' && <Excerpt entryId={e.id} manager={manager} fresh={list} />}
                  {!!e.media?.length && (
                    <View style={{ flexDirection: 'row', gap: space.xs }}>
                      {e.media.slice(0, 4).map(md => (
                        <Image key={md.id} source={mediaSource(`/api/album-items/${md.id}/file`)} style={{ width: 64, height: 64, borderRadius: radius.md, backgroundColor: p.line }} />
                      ))}
                    </View>
                  )}
                  {!!author && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Avatar name={author} size={18} />
                      <Muted numberOfLines={1} style={{ fontSize: 12 }}>{author}</Muted>
                    </View>
                  )}
                </Pressable>
              </View>
            </FadeIn>
          );
        }}
      />
      {!!detail && <MemoryEditSheet entry={editing} tree={tree} circle={detail} others={rows} onClose={() => setEditing(null)} onSaved={() => { void load(); setWaitKey(k => k + 1); }} />}
      {!!detail && <ImportScreen circle={detail} open={importing} onClose={() => setImporting(false)} onDone={() => { setAlbumsKey(k => k + 1); void load(); }} />}
      <Picker open={yearOpen} onClose={() => setYearOpen(false)} title={t.bookYear} value={year} columns={3}
        options={years.map(y => ({ value: y, label: num(y) }))} onPick={y => { yearPicked.current = true; setYear(y); }} />
    </View>
  );
}

/** The frozen text excerpt of an event: the conversation around it, kept as text and drawn as chat bubbles (the line that
 *  announced the event has a gold edge). Its author or a manager can hide a line from the others, and show it again. */
function Excerpt({ entryId, manager, fresh }: { entryId: number; manager: boolean; /** Changes when the list was loaded again (pull to refresh, an edit): the lines are read again. */ fresh?: unknown }) {
  const p = usePalette();
  const [lines, setLines] = useState<ExcerptLine[] | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => api<ExcerptLine[]>(`/archive/${entryId}/excerpt`).then(setLines).catch(() => setLines([])), [entryId]);
  useEffect(() => { void load(); }, [load, fresh]);
  if (!lines?.length) return null;
  const SHOWN = 6;   // the announcing line is never further than the fifth, so it is always in view
  const shown = all ? lines : lines.slice(0, SHOWN);
  const hide = async (l: ExcerptLine) => { await api(`/archive/${entryId}/excerpt/${l.messageId}`, { method: 'PATCH', body: { hidden: !l.hidden } }).catch(err => toast((err instanceof ApiError ? (t.errors as Record<string, string>)[err.code] : undefined) ?? t.failed)); void load(); };
  return (
    <View accessibilityLabel={t.archExcerpt} style={{ gap: 6, padding: space.sm + 2, borderRadius: radius.md, backgroundColor: p.inset, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }}>
      <Muted style={{ fontSize: 12, ...font.heavy }}>{t.archExcerpt}</Muted>
      {shown.map(l => (
        <View key={l.messageId} style={{ alignItems: 'flex-start', opacity: l.hidden ? 0.6 : 1 }}>
          <Muted numberOfLines={1} style={{ fontSize: 11, paddingHorizontal: 4 }}>{l.hidden ? `${l.author} · ${t.archLineHidden}` : l.author}</Muted>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
            <View style={{ flexShrink: 1, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderTopStartRadius: 6, backgroundColor: p.card, borderWidth: l.anchor ? 1.5 : StyleSheet.hairlineWidth, borderColor: l.anchor ? p.gold : p.line }}>
              <Txt style={{ fontSize: 14, lineHeight: 20, ...alignOwn(l.body) }}>{l.body}</Txt>
            </View>
            {/* Not the line that announced the event: its words are the memory's own, and the server keeps it. */}
            {(l.mine || manager) && !l.anchor && (
              <Pressable onPress={() => { void hide(l); }} hitSlop={10} accessibilityRole="button" accessibilityLabel={l.hidden ? t.archLineShow : t.archLineHide}
                style={({ pressed }) => ({ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : undefined })}>
                <Icon name={l.hidden ? 'eye' : 'eye-off'} size={15} color={p.muted} />
              </Pressable>
            )}
          </View>
        </View>
      ))}
      {lines.length > SHOWN && (
        <Pressable onPress={() => setAll(v => !v)} hitSlop={8} accessibilityRole="button">
          <Txt weight="bold" color="green" style={{ fontSize: 12.5 }}>{all ? t.archExcerptLess : t.archExcerptMore.replace('{n}', num(lines.length - SHOWN))}</Txt>
        </Pressable>
      )}
    </View>
  );
}
