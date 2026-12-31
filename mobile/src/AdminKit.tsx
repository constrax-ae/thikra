// The admin area's shared parts (You → Admin): the door every admin page stands behind (a PIN, an authenticator code), the
// list of sections a role may open, and small helpers. Arabic and English only, as the web's admin screens.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Platform, Pressable, View } from 'react-native';
import { api, ApiError, type Me } from './api';
import { CodeBoxes } from './CodeBoxes';
import { Icon, type IconName } from './icons';
import { t } from './i18n';
import { useMotion } from './prefs';
import { NATIVE_DRIVER, space, usePalette } from './theme';
import { Button, Card, FadeIn, Group, Muted, Row, Skeleton, Txt } from './ui';

export type AdminRole = 'owner' | 'moderator' | 'support';
export const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'generic');
export const words = (code: string) => (code === 'no_account' ? t.admNoAccount : code === 'invalid_email' ? t.admErrInvalidEmail : code === 'name_required' ? t.admErrNameRequired : code === 'offline' ? t.offline : (t.errors as Record<string, string>)[code] ?? t.failed);
/** Refusals that close the whole admin area until something is done about them (a PIN, an authenticator code). */
const GATES = ['admin_requires_pin', 'admin_totp_required', 'admin_requires_totp'];

/** The admin pages of the phone, in the web's order, and who may open each (the web's TABS). */
export type AdminSection = 'overview' | 'support' | 'reports' | 'people' | 'families' | 'audit' | 'staff';
export const ADMIN_SECTIONS: Record<AdminRole, AdminSection[]> = {
  owner: ['overview', 'support', 'reports', 'people', 'families', 'audit', 'staff'],
  moderator: ['overview', 'support', 'reports', 'people', 'families', 'audit', 'staff'],
  support: ['overview', 'support', 'people', 'staff'],
};
const SECTION_ICON: Record<AdminSection, IconName> = { overview: 'chart', support: 'envelope', reports: 'alert', people: 'you', families: 'group', audit: 'file', staff: 'key' };

interface Ctx { me: Me; role: AdminRole;
  /** Tell the area what the server refused an action with. True when the area took it over (the door closes, or the person
   *  is read again because their role or session went): the page then shows nothing of its own. */
  refused: (code: string) => boolean }
const AdminCtx = createContext<Ctx | null>(null);
export function useAdmin(): Ctx {
  const c = useContext(AdminCtx);
  if (!c) throw new Error('useAdmin outside AdminGate');
  return c;
}

/** A closed door, said plainly: what is needed, why, and the thing to do about it right here (the web's lock card). */
export function Gate({ icon, title, body, children }: { icon: IconName; title: string; body: string; children?: ReactNode }) {
  const p = usePalette();
  return (
    <FadeIn>
      <Card style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
          <Icon name={icon} size={28} color={p.onSoft} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, minHeight: 26, borderRadius: 13, backgroundColor: p.fill }}>
          <Icon name="shield" size={13} color={p.muted} />
          <Txt weight="medium" style={{ fontSize: 12.5, color: p.muted }}>{t.admLockedWhy}</Txt>
        </View>
        <Txt weight="bold" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 30, textAlign: 'center' }}>{title}</Txt>
        <Muted style={{ lineHeight: 21, textAlign: 'center', paddingHorizontal: space.sm }}>{body}</Muted>
        <View style={{ alignSelf: 'stretch', gap: space.md, marginTop: space.xs }}>{children}</View>
      </Card>
    </FadeIn>
  );
}

/** The PIN made right on the admin page: choose six digits, type them again, and the page opens by itself. */
function PinSetup({ onDone }: { onDone: () => void }) {
  const p = usePalette();
  const moving = useMotion();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(false);
  const shake = useRef(new Animated.Value(0)).current;
  const restart = (why: string) => {
    setPin(''); setAgain(''); setStep(1); setError(why);
    // A wrong repeat shakes its head, as the web's card does.
    if (why && moving) Animated.sequence([8, -8, 6, -6, 0].map(x => Animated.timing(shake, { toValue: x, duration: 55, useNativeDriver: NATIVE_DRIVER }))).start();
  };
  async function save(again: string) {
    if (busy || again.length < 6) return;
    if (again !== pin) { restart(t.admPinMismatch); return; }
    setBusy(true); setError('');
    try { await api('/me/pin', { body: { pin } }); setDone(true); setTimeout(onDone, 900); }
    catch (e) { restart(words(codeOf(e))); }
    finally { setBusy(false); }
  }
  if (done) return (
    <FadeIn style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.md }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}><Icon name="check" size={24} color={p.onBrand} /></View>
      <Txt weight="bold" accessibilityLiveRegion="polite" style={{ fontSize: 17 }}>{t.admPinOn}</Txt>
      <Muted>{t.admPinOpening}</Muted>
    </FadeIn>
  );
  const dot = (n: 1 | 2, label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: n <= step ? p.brand : p.fill }}>
        {n < step ? <Icon name="check" size={13} color={p.onBrand} /> : <Txt weight="bold" style={{ fontSize: 12, color: n === step ? p.onBrand : p.muted }}>{String(n)}</Txt>}
      </View>
      <Txt weight={n === step ? 'bold' : 'regular'} style={{ fontSize: 13.5, color: n === step ? p.ink : p.muted }}>{label}</Txt>
    </View>
  );
  return (
    <View style={{ gap: space.md, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }} accessibilityLabel={t.admPinStepOf.replace('{n}', String(step))}>
        {dot(1, t.admPinStepChoose)}<View style={{ width: 28, height: 1, backgroundColor: p.line }} />{dot(2, t.admPinStepConfirm)}
      </View>
      <Txt weight="medium" style={{ textAlign: 'center' }}>{step === 1 ? t.admPinNewLabel : t.admPinAgainLabel}</Txt>
      {/* One row of boxes at a time: two rows wanting the keyboard at once gave it to the second. */}
      <Animated.View style={{ alignSelf: 'stretch', transform: [{ translateX: shake }] }}>
        {step === 1
          ? <CodeBoxes key="new" secure={!shown} value={pin} onChange={v => { setPin(v); setError(''); if (v.length === 6) setStep(2); }} label={t.admPinNewLabel} invalid={!!error} />
          : <CodeBoxes key="again" secure={!shown} value={again} onChange={v => { setAgain(v); setError(''); if (v.length === 6) void save(v); }} disabled={busy} label={t.admPinAgainLabel} />}
      </Animated.View>
      {!!error && <Txt size="small" color="danger" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{error}</Txt>}
      <Pressable onPress={() => setShown(v => !v)} accessibilityRole="button" hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 }}>
        <Icon name={shown ? 'eye-off' : 'eye'} size={16} color={p.muted} />
        <Txt size="small" color="muted">{shown ? t.admPinHide : t.admPinShow}</Txt>
      </Pressable>
      {step === 1
        ? <Button label={t.admPinNext} disabled={pin.length < 6} onPress={() => { setError(''); setStep(2); }} style={{ alignSelf: 'stretch', height: 50 }} />
        : <Button label={t.admPinSave} icon="lock" busy={busy} disabled={again.length < 6} onPress={() => { void save(again); }} style={{ alignSelf: 'stretch', height: 50 }} />}
      {step === 2 && !busy && <Pressable onPress={() => restart('')} accessibilityRole="button" hitSlop={10}><Txt size="small" color="green">{t.admPinRestart}</Txt></Pressable>}
      <Muted style={{ fontSize: 12.5, lineHeight: 18, textAlign: 'center' }}>{t.admPinAlso}</Muted>
    </View>
  );
}

/** One line of words while it loads: the bar sits inside the line's own height, so a row is as tall as the real one. */
export function SkLine({ w, h = 11, box = 18, r = 5, flex }: { w: number | `${number}%`; h?: number; /** The real line's height. */ box?: number; r?: number; flex?: boolean }) {
  return <View style={[{ height: box, justifyContent: 'center' }, flex && { flex: 1 }]}><Skeleton height={h} width={w} radius={r} /></View>;
}

/** The admin list while the door is being tried: the real rows' shape (icon, name, a line under it, the arrow), so
 *  nothing jumps when the list arrives. */
const NAME_W = ['34%', '30%', '30%', '26%', '32%', '36%', '28%'] as const;
const NOTE_W = ['68%', '58%', '74%', '62%', '60%', '56%', '66%'] as const;
function HubSkeleton({ rows }: { rows: number }) {
  const android = Platform.OS === 'android';
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ gap: space.lg }}>
      <Group>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: android ? space.lg + 4 : space.md, minHeight: android ? 56 : 50, paddingHorizontal: android ? space.lg + 2 : space.lg, paddingVertical: android ? 11 : 9 }}>
            <View style={{ width: 26, alignItems: 'center' }}><Skeleton height={22} width={22} radius={7} /></View>
            <View style={{ flex: 1 }}>
              <SkLine w={NAME_W[i % NAME_W.length]} h={14} box={22} />
              <SkLine w={NOTE_W[i % NOTE_W.length]} h={10} box={android ? 19 : 18} />
            </View>
            {!android && <Skeleton height={14} width={8} radius={4} />}
          </View>
        ))}
      </Group>
      <View style={{ alignItems: 'center', gap: 8, paddingHorizontal: space.lg }}>
        <Skeleton height={11} width="86%" radius={5} /><Skeleton height={11} width="74%" radius={5} /><Skeleton height={11} width="22%" radius={5} />
      </View>
    </View>
  );
}

/** Who the door last opened for, and when: moving between the admin pages does not show the waiting card again. The server
 *  is still asked every time, and every request is checked by it, so this only spares a flicker. */
let opened = { user: 0, at: 0 };
const OPEN_FOR = 5 * 60_000;

/** The door: the admin area opens only for a role, a PIN, and (where it is on) a fresh authenticator code. */
export function AdminGate({ me, onChanged, children }: { me: Me; /** Reads this person again from the server. */ onChanged: () => void; children: ReactNode }) {
  /** null while the server is being asked; '' when the door is open; otherwise why it is closed. */
  const [gate, setGate] = useState<string | null>(() => (opened.user === me.id && Date.now() - opened.at < OPEN_FOR ? '' : null));
  const [code, setCode] = useState('');
  const [codeBad, setCodeBad] = useState('');
  const [busy, setBusy] = useState(false);
  const changed = useRef(onChanged); changed.current = onChanged;
  const probe = useCallback(async () => {
    try { await api('/admin/stats'); opened = { user: me.id, at: Date.now() }; setGate(''); }
    catch (e) { const c = codeOf(e); opened = { user: 0, at: 0 }; setGate(c); if (c === 'unauthorized' || c === 'forbidden') changed.current(); }
  }, [me.id]);
  useEffect(() => { void probe(); }, [probe, me.admin_role]);
  const refused = useCallback((c: string) => {
    if (GATES.includes(c)) { opened = { user: 0, at: 0 }; setGate(c); return true; }
    if (c === 'unauthorized' || c === 'forbidden') { changed.current(); return false; }
    return false;
  }, []);
  // The authenticator code is checked for THIS phone's session (the website's own check does not open it here).
  async function verify(v: string) {
    setCode(v); setCodeBad('');
    if (v.length < 6 || busy) return;
    setBusy(true);
    try { await api('/admin/security/verify', { body: { code: v } }); setCode(''); await probe(); }
    catch (e) { setCode(''); setCodeBad(words(codeOf(e))); }
    finally { setBusy(false); }
  }
  const role = me.admin_role;
  if (!role) return null;
  if (gate === null) return <HubSkeleton rows={ADMIN_SECTIONS[role].length} />;
  if (gate === 'admin_requires_pin') return (
    <Gate icon="lock" title={t.admPinTitle} body={t.admPinReason}>
      {/* Saved, then straight in: the door is tried again at once, and the account's own PIN row is brought up to date. */}
      <PinSetup onDone={() => { changed.current(); void probe(); }} />
    </Gate>
  );
  if (gate === 'admin_totp_required') return (
    <Gate icon="key" title={words(gate)} body={t.admTotpAsk}>
      <CodeBoxes value={code} onChange={v => { void verify(v); }} disabled={busy} invalid={!!codeBad} label={t.admTotpAsk} />
      {!!codeBad && <Txt size="small" color="danger" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{codeBad}</Txt>}
    </Gate>
  );
  if (gate) return (
    <Gate icon={gate === 'admin_requires_totp' ? 'key' : 'shield'} title={words(gate)} body={gate === 'admin_requires_totp' ? t.admTotpOnWeb : t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { void probe(); }} />
    </Gate>
  );
  return <AdminCtx.Provider value={{ me, role, refused }}>{children}</AdminCtx.Provider>;
}

/** The admin area's first page: the sections this role may open. */
export function AdminHub({ onOpen }: { onOpen: (s: AdminSection) => void }) {
  const { role } = useAdmin();
  return (
    <FadeIn style={{ gap: space.lg }}>
      <Group note={t.admHubNote}>
        {ADMIN_SECTIONS[role].map(s => <Row key={s} icon={SECTION_ICON[s]} label={t.admTabs[s]} sub={t.admTabNotes[s]} onPress={() => onOpen(s)} />)}
      </Group>
      <Muted style={{ textAlign: 'center', paddingHorizontal: space.lg, lineHeight: 19 }}>{t.admMoreOnWeb}</Muted>
    </FadeIn>
  );
}
