// The account settings the phone was missing, matching the web's You page (web/src/You.tsx, web/src/Sessions.tsx):
//  - About: a short line (140) seen by people you share a chat with, hidden from people who blocked you.
//  - Email: a second way to reach you; the phone number stays the way in.
//  - Last seen: everyone / my family / nobody (hide yours and you do not see others').
//  - Where you are signed in: every session, when it was last used; end one, sign out here, or end all others.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, View } from 'react-native';
import { Text, TextInput } from './Text';
import { api, ApiError, type Me } from './api';
import { askConfirm, toast } from './feedback';
import { alignStart, t, locale } from './i18n';
import { disablePush, enablePush, pushStatus, type PushState } from './push';
import { Card, Group, Muted, Row, Skeleton, ToggleRow, Txt } from './ui';
import { font, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

function SmallButton({ label, onPress, disabled, busy, ghost }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; ghost?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityState={{ disabled: disabled || busy }}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.lg, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
        backgroundColor: ghost ? 'transparent' : p.brand, borderWidth: ghost ? 1 : 0, borderColor: p.line, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 })}>
      {busy ? <ActivityIndicator color={ghost ? p.green : '#fff'} /> : <Text style={{ ...font.heavy, fontSize: 14.5, color: ghost ? p.green : '#fff' }}>{label}</Text>}
    </Pressable>
  );
}
const fieldStyle = (p: ReturnType<typeof usePalette>) => ({ minHeight: 48, borderWidth: 1, borderColor: p.line, borderRadius: 24, paddingHorizontal: space.lg, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill });

/** The About line (140 characters). Saving an empty line removes it. */
export function AboutCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const p = usePalette();
  const [text, setText] = useState(me.about ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(me.about ?? ''); }, [me.about]);
  const changed = text.trim() !== (me.about ?? '');
  async function save() {
    setBusy(true);
    try { await api('/me', { method: 'PATCH', body: { about: text.trim() } }); toast(text.trim() ? t.aboutSaved : t.aboutRemoved); onChanged(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  return (
    <Card style={{ gap: space.sm }}>
      <Txt weight="medium">{t.aboutLabel}</Txt>
      <Muted>{t.aboutHint}</Muted>
      <TextInput value={text} onChangeText={setText} maxLength={140} placeholder={t.aboutPlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.aboutLabel} style={[fieldStyle(p), alignStart()]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ ...font.regular, fontSize: 12, color: p.muted }}>{text.length}/140</Text>
        <SmallButton label={t.save} onPress={() => { void save(); }} disabled={!changed} busy={busy} />
      </View>
    </Card>
  );
}

/** An optional email: a second way to reach you. Saving it empty removes it. */
export function EmailCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const p = usePalette();
  const [text, setText] = useState(me.email ?? '');
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(me.email ?? ''); }, [me.email]);
  const clean = text.trim();
  async function save() {
    if (clean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) { setBad(true); return; }
    setBusy(true); setBad(false);
    try { await api('/me', { method: 'PATCH', body: { email: clean } }); toast(clean ? t.emailSaved : t.emailCleared); onChanged(); }
    catch (e) { if (e instanceof ApiError && e.code === 'email') setBad(true); else fail(e); } finally { setBusy(false); }
  }
  return (
    <Card style={{ gap: space.sm }}>
      <Txt weight="medium">{t.emailLabel}</Txt>
      <Muted>{t.emailNote}</Muted>
      <TextInput value={text} onChangeText={v => { setText(v); setBad(false); }} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress"
        placeholder="name@example.com" placeholderTextColor={p.muted} accessibilityLabel={t.emailLabel} style={[fieldStyle(p), bad && { borderColor: p.danger }, { writingDirection: 'ltr', textAlign: 'left' }]} />
      {bad && <Text accessibilityRole="alert" style={{ ...font.medium, fontSize: 13, color: p.danger }}>{t.errors.email ?? t.failed}</Text>}
      <View style={{ alignItems: 'flex-end' }}>
        <SmallButton label={t.emailSave} onPress={() => { void save(); }} disabled={clean === (me.email ?? '')} busy={busy} />
      </View>
    </Card>
  );
}

interface Sess { id: number; userAgent: string | null; createdAt: string | null; lastSeenAt: string | null; current: boolean }
/** What a device calls itself, in words a person recognises (the phone app's own requests say CFNetwork / okhttp). */
function deviceName(ua: string | null): string {
  if (!ua) return t.sess.unknown;
  if (/CFNetwork|Darwin/.test(ua) && !/Mozilla/.test(ua)) return `${t.appName} · iPhone`;
  if (/okhttp/i.test(ua)) return `${t.appName} · Android`;
  const sys = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const app = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [app, sys].filter(Boolean).join(' · ') || t.sess.unknown;
}
const when = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(' ', 'T')}Z`);
  return isNaN(+d) ? '' : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** Every place this account is signed in; end any of them. Ending this one signs out here. */
export function SessionsPanel({ onSignedOut }: { onSignedOut: () => void }) {
  const p = usePalette();
  const [rows, setRows] = useState<Sess[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<Sess[]>('/me/sessions').then(setRows).catch(() => setRows([]));
  useEffect(() => { void load(); }, []);
  async function end(s: Sess) {
    if (!(await askConfirm({ title: s.current ? t.sess.endThisConfirm : t.sess.endConfirm, ok: s.current ? t.sess.endThis : t.sess.end, danger: true }))) return;
    try {
      const r = await api<{ signedOutHere: boolean }>(`/me/sessions/${s.id}`, { method: 'DELETE' });
      if (r.signedOutHere || s.current) { onSignedOut(); return; }
      await load();
    } catch (e) { fail(e); }
  }
  async function endOthers() {
    if (!(await askConfirm({ title: t.sess.endOthersConfirm, ok: t.sess.endOthers, danger: true }))) return;
    setBusy(true);
    try { const r = await api<{ ended: number }>('/me/sessions/revoke-others', { body: {} }); toast(t.sess.ended.replace('{n}', String(r.ended))); await load(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  // While the list loads: the same card, title and rows, shimmering (WhatsApp does not show a bare spinner here), so the page does not jump when it arrives.
  if (!rows) return (
    <Group title={t.sess.title}>
      {[0.42, 0.34, 0.38].map((w, i) => (
        <View key={i} accessibilityElementsHidden={i > 0} accessibilityRole={i === 0 ? 'progressbar' : undefined} accessibilityLabel={i === 0 ? t.loading : undefined}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 50, paddingHorizontal: space.lg, paddingVertical: 9 }}>
          <View style={{ width: 26, alignItems: 'center' }}><Skeleton height={22} width={22} radius={6} /></View>
          <View style={{ flex: 1, gap: 7, paddingVertical: 3 }}>
            <Skeleton height={14} width={`${Math.round(w * 100)}%` as `${number}%`} />
            <Skeleton height={11} width={`${Math.round(w * 140)}%` as `${number}%`} />
          </View>
        </View>
      ))}
    </Group>
  );
  return (
    <>
      <Group title={t.sess.title} note={t.sess.note}>
        {rows.map(s => (
          <Row key={s.id} icon={/iPhone|Android/.test(deviceName(s.userAgent)) ? 'phone' : 'globe'} label={deviceName(s.userAgent)}
            sub={s.current ? t.sess.thisOne : t.sess.lastUsed.replace('{when}', when(s.lastSeenAt ?? s.createdAt))}
            onPress={() => { void end(s); }} />
        ))}
      </Group>
      {rows.some(s => !s.current) && <Group><Row danger icon="arrow-back" label={t.sess.endOthers} onPress={busy ? undefined : () => { void endOthers(); }} /></Group>}
    </>
  );
}

/** Notifications on this phone: the state in words, and one button to turn them on or off (or to open Settings). */
export function PushCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushStatus().then(setState).catch(() => setState('off')); }, []);
  async function run(fn: () => Promise<PushState>) { setBusy(true); try { setState(await fn()); } catch (e) { fail(e); } finally { setBusy(false); } }
  if (!state || state === 'unsupported') return null;
  const note = state === 'on' ? undefined : state === 'denied' ? t.pushDeniedPhone : state === 'not_set_up' ? t.pushNotSetUp : t.pushOffNote;
  // One row with a switch, as WhatsApp's "Show notifications". Blocked in the phone's settings, the way out is a row to them.
  return (
    <Group>
      {state === 'on' || state === 'off'
        ? <ToggleRow label={t.pushToggle} note={note} value={state === 'on'} onChange={v => { if (!busy) void run(v ? enablePush : () => disablePush(true)); }} />
        : state === 'denied'
          ? <Row icon="gear" label={t.openSettings} sub={note} onPress={() => { void Linking.openSettings(); }} />
          : <Muted style={{ padding: space.lg, lineHeight: 19 }}>{note}</Muted>}
    </Group>
  );
}
