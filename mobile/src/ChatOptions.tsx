// "Chat options", the phone's counterpart of the web's ChatOptions (web/src/Privacy.tsx): disappearing messages, this
// person's notification rule for the chat, and clearing what came before (for you alone). Same server calls, same words.
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api, apiForm, ApiError, mediaSource, type CircleDetail } from './api';
import { askConfirm, toast } from './feedback';
import { iso, t } from './i18n';
import { Icon, type IconName } from './icons';
import { Button, Field, Muted, Sheet, SheetRow, Txt } from './ui';
import { WALL_COLOURS, WALL_NAMES, Wallpaper } from './Wallpaper';
import { radius, space, usePalette } from './theme';

const TIMERS: Array<[number | null, 'off' | 'd1' | 'd7' | 'd90']> = [[null, 'off'], [86400, 'd1'], [604800, 'd7'], [7776000, 'd90']];

export function ChatOptions({ open, onClose, circle, reload, onCleared, meId, onLock, blocked, onBlock }: { open: boolean; onClose: () => void; circle: CircleDetail | null; reload: () => void; onCleared: () => void; meId: number;
  /** Lock or unlock this chat (the screen asks for Face ID / the PIN first when needed). */ onLock?: (lock: boolean) => void;
  /** One to one: whether you blocked them, and how to block or unblock (the screen asks first). */ blocked?: boolean; onBlock?: () => void }) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<null | 'chat' | 'person'>(null);
  const [note, setNote] = useState('');
  // Hooks before the early return below: placed after it they ran only once the chat had loaded, and React crashed
  // ("Rendered more hooks than during the previous render").
  // The pictures this person has uploaded; only they can list or fetch them.
  const [mine, setMine] = useState<Array<{ id: number; value: string }>>([]);
  const loadMine = useCallback(() => { api<Array<{ id: number; value: string }>>('/me/wallpapers').then(setMine).catch(() => setMine([])); }, []);
  useEffect(() => { if (open) loadMine(); }, [open, loadMine]);
  if (!circle) return null;
  const manager = circle.role === 'owner' || circle.role === 'admin';
  const canTimer = circle.kind === 'direct' || manager;
  const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
  const run = async (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await fn(); reload(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const head = (icon: IconName, title: string, note: string) => (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ width: 32, height: 32, borderRadius: radius.md, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={16} color={p.green} /></View>
        <Txt weight="medium">{title}</Txt>
      </View>
      <Muted>{note}</Muted>
    </View>
  );
  /** A row of choices where exactly one is on (radio buttons). */
  const choices = <T,>(items: Array<[T, string]>, current: T, onPick: (v: T) => void, disabled = false) => (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
      {items.map(([v, label]) => {
        const on = v === current;
        return (
          <Pressable key={String(v)} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={() => onPick(v)}
            style={({ pressed }) => [{ minHeight: 40, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1.5,
              borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : p.card, opacity: disabled ? 0.5 : 1 }, pressed && { backgroundColor: p.greenSoft }]}>
            <Txt size="small" weight={on ? 'heavy' : 'regular'} color={on ? 'green' : 'ink'}>{label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
  const other = circle.kind === 'direct' ? circle.members.find(m => m.id !== meId) : undefined;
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
  const swatch = { width: 48, height: 48, borderRadius: radius.md, borderWidth: 2, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: p.paper };
  const notifyKeys: Array<'all' | 'mentions' | 'none'> = circle.kind === 'direct' ? ['all', 'none'] : ['all', 'mentions', 'none'];
  return (
    <Sheet open={open} onClose={onClose} title={t.priv.chatOptions}>
      <View style={{ gap: space.xl, paddingBottom: space.sm }}>
        <View>
          {head('clock', t.priv.disappearing, circle.kind === 'circle' ? t.priv.disappearingFamily : t.priv.disappearingNote)}
          {circle.kind !== 'circle' && choices(TIMERS.map(([s, k]) => [s, t.priv[k]] as [number | null, string]), circle.disappearSeconds ?? null,
            s => run(() => api(`/circles/${circle.id}/disappearing`, { method: 'PUT', body: { seconds: s } })), !canTimer)}
          {circle.kind !== 'circle' && !canTimer && <Muted style={{ marginTop: 4 }}>{t.priv.disappearingAdmins}</Muted>}
        </View>
        <View>
          {head('image', t.priv.wallpaper, t.priv.wallpaperNote)}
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
        <View>
          {head('bell', t.priv.notify, t.priv.notifyNote)}
          {choices(notifyKeys.map(k => [k, t.priv[k === 'all' ? 'notifyAll' : k === 'mentions' ? 'notifyMentions' : 'notifyNone']] as ['all' | 'mentions' | 'none', string]),
            circle.notify ?? 'all', k => run(() => api(`/circles/${circle.id}/prefs`, { method: 'PATCH', body: { notify: k } })))}
        </View>
        {onLock && (
          <View>
            {head('lock', circle.locked ? t.priv.unlockChat : t.priv.lockChat, t.priv.lockNote)}
            <Button label={circle.locked ? t.priv.unlockChat : t.priv.lockChat} kind="ghost" icon="lock" disabled={busy} style={{ marginTop: space.sm }} onPress={() => { onClose(); onLock(!circle.locked); }} />
          </View>
        )}
        <View>
          {head('ban', t.priv.clearHead, t.priv.clearNote)}
          <Button label={t.priv.clearHistory} kind="ghost" disabled={busy} style={{ marginTop: space.sm }} onPress={() => {
            // The question comes once this sheet has gone (iOS shows one sheet at a time).
            onClose();
            setTimeout(async () => {
              if (!(await askConfirm({ title: t.priv.clearHead, body: t.priv.clearConfirm, ok: t.priv.clearHistory, danger: true }))) return;
              try { await api(`/circles/${circle.id}/clear`, { body: {} }); onCleared(); } catch (e) { fail(e); }
            }, 450);
          }} />
        </View>
        {other && onBlock && (
          // Here rather than in the header: on a phone the header has no room for it and the line under the name
          // ("last seen today at 2:49 pm") was cut. The Unblock bar still stands in for the box while blocked.
          <View>
            {head('ban', blocked ? t.unblock : t.block, blocked ? t.blockedNote : t.req.blockConfirm.replace('{name}', iso(other.name)))}
            <Button label={`${blocked ? t.unblock : t.block} ${iso(other.name)}`} kind="ghost" icon="ban" disabled={busy} style={{ marginTop: space.sm }}
              onPress={() => { onClose(); setTimeout(onBlock, 450); }} />
          </View>
        )}
        <View>
          {head('alert', t.priv.reportHead, t.priv.reportPattern)}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
            {other && <Button label={t.priv.reportPerson.replace('{name}', iso(other.name))} kind="ghost" onPress={() => setReport('person')} style={{ minHeight: 40 }} />}
            <Button label={t.priv.reportChat} kind="ghost" onPress={() => setReport('chat')} style={{ minHeight: 40 }} />
          </View>
          {report && (
            // The reasons stay inside this sheet (iOS shows one sheet at a time).
            <View style={{ marginTop: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, gap: space.xs }}>
              <Muted>{t.priv.reportWhatTravels}</Muted>
              <Field value={note} onChange={setNote} label={t.priv.reportNote} maxLength={500} multiline />
              {Object.entries(t.reportReasons).map(([k, label]) => (
                <SheetRow key={k} icon="alert" label={label} onPress={() => run(async () => {
                  await api(report === 'person' && other ? `/users/${other.id}/report` : `/circles/${circle.id}/report`, { body: { reason: k, note: note.trim() || undefined } });
                  setReport(null); setNote(''); toast(t.reportSent);
                })} />
              ))}
            </View>
          )}
        </View>
        <Button label={t.priv.done} onPress={onClose} />
      </View>
    </Sheet>
  );
}
