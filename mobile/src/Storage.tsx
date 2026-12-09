// What each chat is using, and clearing out the big old files (the web's Storage.tsx).
// Seeing the numbers is private and harmless. Clearing is not: media lives on the server and belongs to everyone in the
// chat, so only a manager can do it, it always counts before it deletes, and the family's archive is never swept.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { api, ApiError } from './api';
import { askConfirm } from './feedback';
import { Icon } from './icons';
import { ltr, t } from './i18n';
import { radius, space, usePalette } from './theme';
import { Button, Muted, Txt } from './ui';

interface ChatUse { id: number; name: string; kind: string; encrypted?: number; role: string; bytes: number; imageBytes: number; videoBytes: number; voiceBytes: number; fileBytes: number; archivedBytes: number; files: number }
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
  const load = () => api<ChatUse[]>('/storage/chats').then(setRows).catch(e => setError(errorText(e)));
  useEffect(() => { void load(); }, []);

  if (error) return <Txt size="small" color="danger">{error}</Txt>;
  if (!rows) return <ActivityIndicator color={p.green} accessibilityLabel={t.store.loading} style={{ paddingVertical: space.lg }} />;
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  if (!total) return <Muted>{t.store.none}</Muted>;
  const bar: Array<[keyof ChatUse, string]> = [['imageBytes', p.green], ['videoBytes', p.brand], ['voiceBytes', p.gold], ['fileBytes', p.muted]];

  return (
    <View style={{ gap: space.sm, paddingBottom: space.sm }}>
      <Muted>{t.store.total}: <Txt weight="medium">{ltr(sizeText(total))}</Txt></Muted>
      {rows.filter(r => r.bytes > 0).map(r => (
        <View key={r.id} style={{ borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, backgroundColor: p.card, padding: space.md, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            {/* The kind of chat, so a group and a private chat with the same name can be told apart (#36). */}
            <Icon name={r.kind === 'circle' ? 'heart' : r.kind === 'group' ? 'group' : 'you'} size={16} color={p.muted} />
            <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{r.name}</Txt>
            {/* A plain and an encrypted chat with the same person share a name: the lock tells them apart. */}
            {!!r.encrypted && <Icon name="lock" size={14} color={p.muted} label={t.e2ee.private} />}
            <Txt size="small">{ltr(sizeText(r.bytes))}</Txt>
          </View>
          {/* one bar, in the order photos, videos, voice, files, in the reading direction like the line under it (in Arabic it
              starts on the right) */}
          <View style={{ height: 8, borderRadius: 4, backgroundColor: p.line, overflow: 'hidden', flexDirection: 'row' }}>
            {bar.map(([k, colour]) => (r[k] as number) > 0 ? <View key={k} style={{ width: `${((r[k] as number) / r.bytes) * 100}%`, backgroundColor: colour }} /> : null)}
          </View>
          <Muted style={{ fontSize: 12 }}>
            {([[t.store.photos, r.imageBytes], [t.store.videos, r.videoBytes], [t.store.voice, r.voiceBytes], [t.store.files, r.fileBytes]] as Array<[string, number]>)
              .filter(([, v]) => v > 0).map(([label, v]) => `${label} ${ltr(sizeText(v))}`).join(' · ')}
            {r.archivedBytes > 0 ? ` · ${t.store.archived} ${ltr(sizeText(r.archivedBytes))}` : ''}
          </Muted>
          {r.role === 'owner' || r.role === 'admin'
            ? <Button label={t.store.free} kind="ghost" onPress={() => setOpen(open === r.id ? null : r.id)} style={{ minHeight: 40, alignSelf: 'flex-start' }} />
            : <Muted style={{ fontSize: 12 }}>{t.store.managersOnly}</Muted>}
          {open === r.id && <Sweep circleId={r.id} has={r} onDone={() => { setOpen(null); void load(); }} />}
        </View>
      ))}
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
