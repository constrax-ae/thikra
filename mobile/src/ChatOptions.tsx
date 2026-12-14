// Two pages of a chat's info: its wallpaper (only you see it), and reporting it or the person. Same server calls and words
// as the web (web/src/Privacy.tsx).
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api, apiForm, ApiError, mediaSource, type CircleDetail } from './api';
import { askConfirm, toast } from './feedback';
import { iso, t } from './i18n';
import { Icon } from './icons';
import { Button, ChoiceRows, Field, Muted, Txt } from './ui';
import { WALL_COLOURS, WALL_NAMES, Wallpaper } from './Wallpaper';
import { radius, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

export function WallpaperPage({ circle, reload }: { circle: CircleDetail; reload: () => void }) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await fn(); reload(); } catch (e) { fail(e); } finally { setBusy(false); } };
  // The pictures this person has uploaded; only they can list or fetch them.
  const [mine, setMine] = useState<Array<{ id: number; value: string }>>([]);
  const loadMine = useCallback(() => { api<Array<{ id: number; value: string }>>('/me/wallpapers').then(setMine).catch(() => setMine([])); }, []);
  useEffect(() => { loadMine(); }, [loadMine]);
  const setWall = (w: string | null) => run(() => api(`/circles/${circle.id}/prefs`, { method: 'PATCH', body: { wallpaper: w } }));
  async function addPhoto() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    const form = new FormData();
    form.append('file', { uri: a.uri, name: 'wallpaper.jpg', type: a.mimeType ?? 'image/jpeg' } as unknown as Blob);
    try {
      const made = await apiForm<{ value: string }>('/me/wallpapers', form);
      loadMine();
      setWall(made.value);
    } catch (e) { toast((t.errors as Record<string, string>)[(e as { code?: string })?.code ?? ''] ?? t.failed); }
  }
  async function removePhoto(id: number) {
    try { await api(`/me/wallpapers/${id}`, { method: 'DELETE' }); loadMine(); reload(); } catch { toast(t.failed); }
  }
  const swatch = { width: 64, height: 92, borderRadius: radius.md, borderWidth: 2, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: p.card };
  return (
    <View>
      <Muted>{t.priv.wallpaperNote}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: !circle.wallpaper }} onPress={() => setWall(null)}
              style={[swatch, { paddingHorizontal: space.sm, width: undefined, borderColor: !circle.wallpaper ? p.green : p.line }]}>
              <Txt size="caption" weight={!circle.wallpaper ? 'heavy' : 'regular'} color={!circle.wallpaper ? 'green' : 'ink'}>{t.priv.wallpaperDefault}</Txt>
            </Pressable>
            {WALL_NAMES.map(w => (
              <Pressable key={w} accessibilityRole="button" accessibilityLabel={t.wallpapers[w]} accessibilityState={{ selected: circle.wallpaper === w }} onPress={() => setWall(w)}
                style={[swatch, { borderColor: circle.wallpaper === w ? p.green : p.line }]}>
                <Wallpaper value={w} />
                {w === 'none' && <Txt size="caption">{t.wallpapers.none}</Txt>}
              </Pressable>
            ))}
          </View>
          <Muted style={{ marginTop: space.sm }}>{t.priv.colours}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: 4 }}>
            {WALL_COLOURS.map(c => (
              <Pressable key={c} accessibilityRole="button" accessibilityLabel={c} accessibilityState={{ selected: circle.wallpaper?.toLowerCase() === c }} onPress={() => setWall(c)}
                style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: 2, borderColor: circle.wallpaper?.toLowerCase() === c ? p.green : p.line }} />
            ))}
          </View>
          {/* A picture of your own, and the same choice for every chat that has not made one (plan §22). */}
          <Muted style={{ marginTop: space.sm }}>{t.priv.wallPhoto}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: 4, alignItems: 'center' }}>
            {mine.map(w => (
              <Pressable key={w.id} accessibilityRole="button" accessibilityLabel={t.priv.wallPhoto} accessibilityState={{ selected: circle.wallpaper === w.value }}
                onPress={() => setWall(w.value)}
                onLongPress={() => { void askConfirm({ title: t.priv.wallPhotoRemove, ok: t.priv.wallPhotoRemove, danger: true }).then(yes => { if (yes) void removePhoto(w.id); }); }}
                style={[swatch, { borderColor: circle.wallpaper === w.value ? p.green : p.line }]}>
                <Image source={mediaSource(`/api/wallpapers/${w.id}`)} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel={t.priv.wallPhotoAdd} onPress={() => { void addPhoto(); }}
              style={[swatch, { borderColor: p.line, borderStyle: 'dashed' }]}>
              <Icon name="plus" size={18} color={p.muted} />
            </Pressable>
          </View>
          <Button label={t.priv.wallAll} kind="ghost" icon="image" disabled={busy || !circle.wallpaper} style={{ marginTop: space.sm }}
            onPress={() => { void run(() => api('/me', { method: 'PATCH', body: { wallpaper: circle.wallpaper ?? null } }).then(() => { toast(t.priv.wallAllDone); })); }} />
    </View>
  );
}

export function ReportPage({ circle, other, onDone }: { circle: CircleDetail; other?: { id: number; name: string }; onDone: () => void }) {
  const [about, setAbout] = useState<'person' | 'chat'>(other ? 'person' : 'chat');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!reason || busy) return;
    setBusy(true);
    try {
      await api(about === 'person' && other ? `/users/${other.id}/report` : `/circles/${circle.id}/report`, { body: { reason, note: note.trim() || undefined } });
      toast(t.reportSent); onDone();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  return (
    <View style={{ gap: space.lg }}>
      <Muted>{t.priv.reportPattern} {t.priv.reportWhatTravels}</Muted>
      {other && <ChoiceRows value={about} onPick={setAbout} options={[['person', t.priv.reportPerson.replace('{name}', iso(other.name))], ['chat', t.priv.reportChat]]} />}
      <ChoiceRows value={reason} onPick={setReason} options={Object.entries(t.reportReasons) as Array<[string, string]>} />
      <Field value={note} onChange={setNote} label={t.priv.reportNote} maxLength={500} multiline />
      <Button label={t.priv.reportHead} kind="danger" onPress={() => { void send(); }} busy={busy} disabled={!reason} />
    </View>
  );
}
