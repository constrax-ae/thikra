// The account settings the phone was missing, matching the web's You page (web/src/You.tsx, web/src/Sessions.tsx):
//  - About: a short line (140) seen by people you share a chat with, hidden from people who blocked you.
//  - Email: a second way to reach you; the phone number stays the way in.
//  - Last seen: everyone / my family / nobody (hide yours and you do not see others').
//  - Where you are signed in: every session, when it was last used; end one, sign out here, or end all others.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { api, ApiError, type Me } from './api';
import { askConfirm, toast } from './feedback';
import { t, locale } from './i18n';
import { Icon } from './icons';
import { disablePush, enablePush, pushStatus, type PushState } from './push';
import { Card, Muted, Segmented, Txt } from './ui';
import { font, radius, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

function SmallButton({ label, onPress, disabled, busy, ghost }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; ghost?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityState={{ disabled: disabled || busy }}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.lg, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
        backgroundColor: ghost ? 'transparent' : p.brand, borderWidth: ghost ? 1 : 0, borderColor: p.line, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 })}>
      {busy ? <ActivityIndicator color={ghost ? p.green : '#fff'} /> : <Text style={{ fontFamily: font.heavy, fontSize: 14.5, color: ghost ? p.green : '#fff' }}>{label}</Text>}
    </Pressable>
  );
}
const fieldStyle = (p: ReturnType<typeof usePalette>) => ({ minHeight: 48, borderWidth: 1, borderColor: p.line, borderRadius: 24, paddingHorizontal: space.lg, fontSize: 16, fontFamily: font.regular, color: p.ink, backgroundColor: p.paper });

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
      <TextInput value={text} onChangeText={setText} maxLength={140} placeholder={t.aboutPlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.aboutLabel} style={fieldStyle(p)} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontFamily: font.regular, fontSize: 12, color: p.muted }}>{text.length}/140</Text>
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
      {bad && <Text accessibilityRole="alert" style={{ fontFamily: font.medium, fontSize: 13, color: p.danger }}>{t.errors.email ?? t.failed}</Text>}
      <View style={{ alignItems: 'flex-end' }}>
        <SmallButton label={t.emailSave} onPress={() => { void save(); }} disabled={clean === (me.email ?? '')} busy={busy} />
      </View>
    </Card>
  );
}

/** Who sees when you were last online. */
export function LastSeenCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [value, setValue] = useState<'everyone' | 'family' | 'nobody'>(me.last_seen_privacy ?? 'everyone');
  useEffect(() => { setValue(me.last_seen_privacy ?? 'everyone'); }, [me.last_seen_privacy]);
  async function pick(next: 'everyone' | 'family' | 'nobody') {
    const before = value; setValue(next);
    try { await api('/me', { method: 'PATCH', body: { last_seen_privacy: next } }); onChanged(); } catch (e) { setValue(before); fail(e); }
  }
  return (
    <View style={{ gap: space.sm }}>
      <Txt weight="medium">{t.lastSeenTitle}</Txt>
      <Segmented value={value} onChange={v => { void pick(v); }}
        options={[{ value: 'everyone', label: t.lastSeenEveryone }, { value: 'family', label: t.lastSeenFamily }, { value: 'nobody', label: t.lastSeenNobody }]} />
      <Muted>{t.lastSeenNote}</Muted>
    </View>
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
  return (
    <View style={{ gap: space.md, paddingBottom: space.sm }}>
      <Muted>{t.sess.note}</Muted>
      {!rows && <ActivityIndicator color={p.green} />}
      {(rows ?? []).map(s => (
        <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: p.card, borderWidth: 1, borderColor: s.current ? p.green : p.line }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={/iPhone|Android/.test(deviceName(s.userAgent)) ? 'phone' : 'globe'} size={20} color={p.green} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: font.heavy, fontSize: 15, color: p.ink }}>{deviceName(s.userAgent)}</Text>
            <Text numberOfLines={1} style={{ fontFamily: font.regular, fontSize: 12.5, color: s.current ? p.green : p.muted }}>
              {s.current ? t.sess.thisOne : t.sess.lastUsed.replace('{when}', when(s.lastSeenAt ?? s.createdAt))}
            </Text>
          </View>
          <SmallButton ghost label={s.current ? t.sess.endThis : t.sess.end} onPress={() => { void end(s); }} />
        </View>
      ))}
      {(rows ?? []).filter(s => !s.current).length > 0 && (
        <Pressable onPress={() => { void endOthers(); }} disabled={busy} accessibilityRole="button"
          style={({ pressed }) => ({ minHeight: 50, borderRadius: 25, borderWidth: 1.5, borderColor: p.danger, alignItems: 'center', justifyContent: 'center', opacity: pressed || busy ? 0.7 : 1 })}>
          {busy ? <ActivityIndicator color={p.danger} /> : <Text style={{ fontFamily: font.heavy, fontSize: 15, color: p.danger }}>{t.sess.endOthers}</Text>}
        </Pressable>
      )}
    </View>
  );
}

/** Notifications on this phone: the state in words, and one button to turn them on or off (or to open Settings). */
export function PushCard() {
  const p = usePalette();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushStatus().then(setState).catch(() => setState('off')); }, []);
  async function run(fn: () => Promise<PushState>) { setBusy(true); try { setState(await fn()); } catch (e) { fail(e); } finally { setBusy(false); } }
  if (!state || state === 'unsupported') return null;
  const note = state === 'on' ? t.pushOn : state === 'denied' ? t.pushDeniedPhone : state === 'not_set_up' ? t.pushNotSetUp : t.pushOffNote;
  return (
    <Card style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: state === 'on' ? p.green : state === 'denied' ? p.danger : p.muted }} />
        <Txt weight="medium" style={{ flex: 1 }}>{note}</Txt>
      </View>
      {state === 'on' && <SmallButton ghost label={t.pushDisable} busy={busy} onPress={() => { void run(disablePush); }} />}
      {state === 'off' && <SmallButton label={t.pushEnable} busy={busy} onPress={() => { void run(enablePush); }} />}
      {state === 'denied' && <SmallButton ghost label={t.openSettings} onPress={() => { void Linking.openSettings(); }} />}
    </Card>
  );
}
