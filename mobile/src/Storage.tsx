// What each chat is using, and clearing out the big old files (the web's Storage.tsx).
// Seeing the numbers is private and harmless. Clearing is not: media lives on the server and belongs to everyone in the
// chat, so only a manager can do it, it always counts before it deletes, and the family's archive is never swept.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { api, ApiError, mediaSource } from './api';
import { toDate } from './Bubble';
import { openChatAt } from './nav';
import { askConfirm } from './feedback';
import { Icon } from './icons';
import { locale, ltr, t } from './i18n';
import { cardEdge, radius, space, usePalette } from './theme';
import { Avatar, Button, Group, Muted, Txt } from './ui';

interface ChatUse { id: number; name: string; kind: string; encrypted?: number; role: string; bytes: number; imageBytes: number; videoBytes: number; voiceBytes: number; fileBytes: number; archivedBytes: number; files: number }
interface BigFile { id: number; messageId: number; circleId: number; kind: 'image' | 'video' | 'audio' | 'file'; size: number; createdAt: string; name: string | null; encrypted: number; chat: string; thumb: number | null }
const KINDS = ['image', 'video', 'audio', 'file'] as const;
const AGES = [0, 30, 90, 365];
const SIZES = [0, 5, 25];
export const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
const errorText = (e: unknown) => (t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed;

export function StorageByChat() {
  const p = usePalette();
  const [rows, setRows] = useState<ChatUse[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [big, setBig] = useState<BigFile[]>([]);
  const load = () => {
    api<BigFile[]>('/storage/large').then(setBig).catch(() => setBig([]));
    return api<ChatUse[]>('/storage/chats').then(setRows).catch(e => setError(errorText(e)));
  };
  useEffect(() => { void load(); }, []);

  if (error) return <Txt size="small" color="danger">{error}</Txt>;
  if (!rows) return <ActivityIndicator color={p.green} accessibilityLabel={t.store.loading} style={{ paddingVertical: space.lg }} />;
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  if (!total) return <Muted>{t.store.none}</Muted>;
  const sum = (k: 'imageBytes' | 'videoBytes' | 'voiceBytes' | 'fileBytes') => rows.reduce((n, r) => n + r[k], 0);
  const parts = ([[t.store.photos, sum('imageBytes'), '#1daa61'], [t.store.videos, sum('videoBytes'), '#007bfc'], [t.store.voice, sum('voiceBytes'), '#fa9d2a'], [t.store.files, sum('fileBytes'), '#8e7cc3']] as Array<[string, number, string]>).filter(([, v]) => v > 0);

  return (
    <View style={{ gap: space.xl, paddingBottom: space.sm }}>
      {/* Everything together: the number, one bar, and what each colour is. */}
      <View style={{ backgroundColor: p.card, borderRadius: 14, padding: space.lg, gap: space.md, ...cardEdge(p) }}>
        <View>
          <Txt weight="bold" style={{ fontSize: 28, lineHeight: 35 }}>{ltr(sizeText(total))}</Txt>
          <Muted style={{ fontSize: 14 }}>{t.store.total}</Muted>
        </View>
        {/* in the reading direction, like the line under it (in Arabic it starts on the right) */}
        <View style={{ height: 10, borderRadius: 5, backgroundColor: p.fill, overflow: 'hidden', flexDirection: 'row', gap: 2 }}>
          {parts.map(([label, v, colour]) => <View key={label} style={{ flex: Math.max(v / total, 0.012), backgroundColor: colour }} />)}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 6 }}>
          {parts.map(([label, v, colour]) => (
            <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colour }} />
              <Muted style={{ fontSize: 13.5 }}>{label} {ltr(sizeText(v))}</Muted>
            </View>
          ))}
        </View>
      </View>

      {/* The biggest single files, as WhatsApp lists them: a tap opens the chat at that message. */}
      {big.length > 0 && (
        <Group title={t.storeLarge}>
          {big.map(f => (
            <Pressable key={f.id} onPress={() => openChatAt(null, f.circleId, f.messageId)} accessibilityRole="button"
              accessibilityLabel={`${f.name ?? t.store.kindNames[f.kind]}, ${f.chat}, ${sizeText(f.size)}`}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, paddingVertical: 8, backgroundColor: pressed ? p.pressed : undefined })}>
              <View style={{ width: 44, height: 44, borderRadius: 8, overflow: 'hidden', backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}>
                {f.thumb ? <Image source={mediaSource(`/api/media/${f.thumb}`)} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  : <Icon name={f.kind === 'image' ? 'image' : f.kind === 'video' ? 'video' : f.kind === 'audio' ? 'mic' : 'file'} size={21} color={p.muted} />}
                {f.thumb && f.kind === 'video' && <View style={{ position: 'absolute' }}><Icon name="play" size={16} color="#fff" /></View>}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt numberOfLines={1} style={{ fontSize: 16 }}>{f.name ?? t.store.kindNames[f.kind]}</Txt>
                <Muted numberOfLines={1} style={{ fontSize: 13 }}>{f.chat} · {toDate(f.createdAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })}</Muted>
              </View>
              <Muted style={{ fontSize: 15 }}>{ltr(sizeText(f.size))}</Muted>
            </Pressable>
          ))}
        </Group>
      )}

      <Group title={t.tabChats}>
        {rows.filter(r => r.bytes > 0).map(r => {
          const manager = r.role === 'owner' || r.role === 'admin', on = open === r.id;
          return (
            <View key={r.id}>
              <Pressable onPress={() => setOpen(on ? null : r.id)} accessibilityRole="button" accessibilityState={{ expanded: on }} accessibilityLabel={`${r.name}, ${sizeText(r.bytes)}`}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, paddingVertical: 8, backgroundColor: pressed ? p.pressed : undefined })}>
                <Avatar name={r.name} size={40} kind={r.kind === 'direct' ? 'direct' : 'group'} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Txt numberOfLines={1} style={{ fontSize: 17, flexShrink: 1 }}>{r.name}</Txt>
                    {/* A plain and an encrypted chat with the same person share a name: the lock tells them apart. */}
                    {!!r.encrypted && <Icon name="lock" size={13} color={p.muted} label={t.e2ee.private} />}
                  </View>
                  {r.archivedBytes > 0 && <Muted numberOfLines={1} style={{ fontSize: 13 }}>{t.store.archived} {ltr(sizeText(r.archivedBytes))}</Muted>}
                </View>
                <Muted style={{ fontSize: 15 }}>{ltr(sizeText(r.bytes))}</Muted>
                <Icon name="chevron" size={17} color={p.muted} rotate={on ? 180 : 0} />
              </Pressable>
              {on && (
                <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm }}>
                  <Muted style={{ fontSize: 13.5, lineHeight: 19 }}>
                    {([[t.store.photos, r.imageBytes], [t.store.videos, r.videoBytes], [t.store.voice, r.voiceBytes], [t.store.files, r.fileBytes]] as Array<[string, number]>)
                      .filter(([, v]) => v > 0).map(([label, v]) => `${label} ${ltr(sizeText(v))}`).join(' · ')}
                  </Muted>
                  {manager ? <Sweep circleId={r.id} has={r} onDone={() => { setOpen(null); void load(); }} /> : <Muted style={{ fontSize: 13 }}>{t.store.managersOnly}</Muted>}
                </View>
              )}
            </View>
          );
        })}
      </Group>
    </View>
  );
}

/** Choose what to clear, count it, then say it out loud before anything is deleted. */
function Sweep({ circleId, has, onDone }: { circleId: number; has: ChatUse; onDone: () => void }) {
  const p = usePalette();
  // Starts on what this chat actually holds (the biggest kind), not on videos a chat may not have.
  const [kinds, setKinds] = useState<string[]>(() => {
    const sizes: Array<[string, number]> = [['video', has.videoBytes], ['image', has.imageBytes], ['audio', has.voiceBytes], ['file', has.fileBytes]];
    const top = sizes.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
    return [top ? top[0] : 'video'];
  });
  const [days, setDays] = useState(90);
  const [mb, setMb] = useState(0);
  const [found, setFound] = useState<{ messages: number; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const body = () => ({ kinds, olderThanDays: days, minBytes: mb * 1024 * 1024 });

  const count = async () => {
    setBusy(true); setError('');
    try { setFound(await api(`/circles/${circleId}/media/cleanup`, { body: body() })); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const sweep = async () => {
    if (!found) return;
    const sure = await askConfirm({ title: t.store.deleteNow, body: t.store.deleteConfirm.replace('{n}', String(found.messages)).replace('{size}', sizeText(found.bytes)), ok: t.store.deleteNow, danger: true });
    if (!sure) return;
    setBusy(true); setError('');
    try { await api(`/circles/${circleId}/media/cleanup`, { body: { ...body(), preview: false } }); onDone(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const chip = (label: string, on: boolean, press: () => void) => (
    <Pressable key={label} onPress={press} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ flexShrink: 0, minHeight: 34, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : 'transparent', justifyContent: 'center' }}>
      {/* One weight whether chosen or not (the colour, border and fill show the choice): turned bold, Android kept the
          plain label's width and cut "أي عمر" to "أي". */}
      <Txt size="small" weight="medium" numberOfLines={1} color={on ? 'green' : 'muted'}>{label}</Txt>
    </Pressable>
  );
  const row = (children: React.ReactNode) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{children}</View>;

  return (
    <View style={{ gap: space.sm, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
      <Muted style={{ fontSize: 12 }}>{t.store.freeNote}</Muted>
      {row(KINDS.map(k => chip(t.store.kindNames[k], kinds.includes(k), () => { setFound(null); setKinds(list => (list.includes(k) ? list.filter(x => x !== k) : [...list, k])); })))}
      {row(AGES.map((d, i) => chip(t.store.ages[i], days === d, () => { setFound(null); setDays(d); })))}
      {row(SIZES.map((m, i) => chip(t.store.sizes[i], mb === m, () => { setFound(null); setMb(m); })))}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
        <Button label={t.store.count} kind="ghost" onPress={() => { void count(); }} disabled={busy || !kinds.length} style={{ minHeight: 40 }} />
        {found && (
          <>
            <Txt size="small" accessibilityLiveRegion="polite">{(found.messages === 1 ? t.store.found1 : t.store.found).replace('{n}', String(found.messages)).replace('{size}', ltr(sizeText(found.bytes)))}</Txt>
            {found.messages > 0 && (
              <Pressable onPress={() => { void sweep(); }} disabled={busy} accessibilityRole="button"
                style={{ minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: p.dangerFill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="trash" size={16} color="#fff" />
                <Txt size="small" weight="medium" style={{ color: '#fff' }}>{t.store.deleteNow}</Txt>
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  );
}

/**
 * One chat's own storage, as WhatsApp's "Manage storage" for a chat: what it holds by kind on one coloured bar, its
 * biggest files (a tap opens the message), and for a manager, clearing old files. Under the family vault card on the
 * chat's Storage page, so the page is not one lone card.
 */
export function ChatStorage({ circleId }: { circleId: number }) {
  const p = usePalette();
  const [row, setRow] = useState<ChatUse | null | undefined>(undefined);
  const [big, setBig] = useState<BigFile[]>([]);
  const load = () => {
    api<BigFile[]>('/storage/large').then(l => setBig(l.filter(f => f.circleId === circleId).slice(0, 8))).catch(() => setBig([]));
    return api<ChatUse[]>('/storage/chats').then(l => setRow(l.find(r => r.id === circleId) ?? null)).catch(() => setRow(null));
  };
  useEffect(() => { void load(); }, [circleId]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (row === undefined) return <ActivityIndicator color={p.green} accessibilityLabel={t.store.loading} style={{ paddingVertical: space.lg }} />;
  const total = row?.bytes ?? 0;
  const parts = ([[t.store.photos, row?.imageBytes ?? 0, '#1daa61', 'image'], [t.store.videos, row?.videoBytes ?? 0, '#007bfc', 'video'],
    [t.store.voice, row?.voiceBytes ?? 0, '#fa9d2a', 'mic'], [t.store.files, row?.fileBytes ?? 0, '#8e7cc3', 'file']] as Array<[string, number, string, 'image' | 'video' | 'mic' | 'file']>);
  const manager = row?.role === 'owner' || row?.role === 'admin';

  return (
    <View style={{ gap: space.xl }}>
      <Group title={t.storInChat}>
        <View style={{ padding: space.lg, gap: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Txt weight="bold" style={{ fontSize: 26, lineHeight: 32 }}>{ltr(sizeText(total))}</Txt>
            {!!row?.files && <Muted style={{ fontSize: 14 }}>{t.storFilesCount.replace('{n}', String(row.files))}</Muted>}
          </View>
          <View style={{ height: 10, borderRadius: 5, backgroundColor: p.fill, overflow: 'hidden', flexDirection: 'row', gap: total ? 2 : 0 }}>
            {total > 0 && parts.filter(([, v]) => v > 0).map(([label, v, colour]) => <View key={label} style={{ flex: Math.max(v / total, 0.012), backgroundColor: colour }} />)}
          </View>
        </View>
        {/* Each kind on its own row with its icon, as a settings list, so the page reads at a glance even when it is all zero. */}
        {parts.map(([label, v, colour, icon], i) => (
          <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 50, paddingHorizontal: space.lg,
            borderTopWidth: i === 0 ? StyleSheet.hairlineWidth : 0, borderTopColor: p.line }}>
            <View style={{ width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colour + '26' }}>
              <Icon name={icon} size={17} color={colour} />
            </View>
            <Txt style={{ flex: 1, fontSize: 16 }}>{label}</Txt>
            <Muted style={{ fontSize: 15 }}>{ltr(sizeText(v))}</Muted>
          </View>
        ))}
      </Group>

      {big.length > 0 && (
        <Group title={t.storeLarge}>
          {big.map(f => (
            <Pressable key={f.id} onPress={() => openChatAt(null, f.circleId, f.messageId)} accessibilityRole="button"
              accessibilityLabel={`${f.name ?? t.store.kindNames[f.kind]}, ${sizeText(f.size)}`}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, paddingVertical: 8, backgroundColor: pressed ? p.pressed : undefined })}>
              <View style={{ width: 44, height: 44, borderRadius: 8, overflow: 'hidden', backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}>
                {f.thumb ? <Image source={mediaSource(`/api/media/${f.thumb}`)} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  : <Icon name={f.kind === 'image' ? 'image' : f.kind === 'video' ? 'video' : f.kind === 'audio' ? 'mic' : 'file'} size={21} color={p.muted} />}
                {f.thumb && f.kind === 'video' && <View style={{ position: 'absolute' }}><Icon name="play" size={16} color="#fff" /></View>}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt numberOfLines={1} style={{ fontSize: 16 }}>{f.name ?? t.store.kindNames[f.kind]}</Txt>
                <Muted numberOfLines={1} style={{ fontSize: 13 }}>{toDate(f.createdAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })}</Muted>
              </View>
              <Muted style={{ fontSize: 15 }}>{ltr(sizeText(f.size))}</Muted>
            </Pressable>
          ))}
        </Group>
      )}

      {row && total > 0 && (
        <Group title={t.storFreeUp}>
          <View style={{ padding: space.lg }}>
            {manager ? <Sweep circleId={circleId} has={row} onDone={() => { void load(); }} /> : <Muted style={{ fontSize: 13 }}>{t.store.managersOnly}</Muted>}
          </View>
        </Group>
      )}
    </View>
  );
}
