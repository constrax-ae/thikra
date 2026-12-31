// The Admins page (You → Admins): the admin team, as the web's admin "Admins" tab. Everyone with a role sees the list; only
// a super admin adds someone, changes a role or removes someone. Arabic and English only, as the web's admin screens.
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Keyboard, LayoutAnimation, Platform, Pressable, View } from 'react-native';
import { TextInput } from './Text';
import { api, type Me } from './api';
import { codeOf, Gate, SkLine, useAdmin, words, type AdminRole } from './AdminKit';
import { normalizePhone } from '../../core/phone.ts';
import { deviceCountry } from './country';
import { toast } from './feedback';
import { Icon } from './icons';
import { iso, ltr, t } from './i18n';
import { useMotion } from './prefs';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, FadeIn, Group, Muted, Sheet, SheetRow, Skeleton, Txt } from './ui';

interface StaffRow { id: number; name: string; phone: string; email?: string | null; signIn?: 'email' | 'phone'; role: AdminRole; hasPin: boolean | number }
/** A password the server made for someone: it is shown this once and kept nowhere on the phone. */
interface Temp { password: string; name: string }
const ROLES: AdminRole[] = ['owner', 'moderator', 'support'];
const tone = (r: AdminRole) => (r === 'owner' ? 'brand' : r === 'moderator' ? 'good' : 'neutral') as 'brand' | 'good' | 'neutral';

/** The team while it loads: the real row's shape, so nothing jumps when it arrives. */
function TeamSkeleton({ boss }: { boss: boolean }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <Group title={t.admTabStaff} note={boss ? undefined : t.admStaffNote}>
        {[0, 1, 2].map(i => (
          // The initial; the name, how they sign in, their PIN; the role, and the menu a super admin has.
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 66, paddingHorizontal: space.lg, paddingVertical: 10 }}>
            <Skeleton height={42} width={42} radius={21} />
            <View style={{ flex: 1, gap: 3 }}>
              <SkLine w={i % 2 ? '44%' : '58%'} h={13} box={22} />
              <SkLine w={i % 2 ? '72%' : '62%'} h={10} box={18} />
              <SkLine w="46%" h={9} box={17} />
            </View>
            <Skeleton height={22} width={i ? 62 : 88} radius={11} />
            {boss && i > 0 && <Skeleton height={16} width={5} radius={3} />}
          </View>
        ))}
      </Group>
    </View>
  );
}

/** The one-time password, to hand over privately: shown once, with a copy button, as on the web. */
function TempPassword({ temp, onClose }: { temp: Temp; onClose: () => void }) {
  const p = usePalette();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try { await Clipboard.setStringAsync(temp.password); setCopied(true); timer.current = setTimeout(() => setCopied(false), 1800); }
    catch { /* no clipboard: the text can still be selected */ }
  }
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 2, borderStyle: 'dashed', borderColor: p.goldDark, backgroundColor: p.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: p.inset }}><Icon name="key" size={20} color={p.goldDark} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt weight="bold" style={{ fontSize: 16.5 }}>{t.admTempTitle}</Txt>
          <Muted style={{ fontSize: 13, lineHeight: 18 }}>{`${t.admTempFor.replace('{name}', iso(temp.name))} · ${t.admTempOnce}`}</Muted>
        </View>
      </View>
      <View style={{ minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.inset, alignItems: 'center', justifyContent: 'center' }}>
        <Txt selectable weight="bold" accessibilityLabel={t.admTempTitle} style={{ fontSize: 19, letterSpacing: 2, writingDirection: 'ltr', textAlign: 'center', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>{temp.password}</Txt>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Icon name="shield" size={15} color={p.goldDark} />
        <Txt size="small" style={{ flex: 1, lineHeight: 19 }}>{t.admTempNote}</Txt>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={copied ? t.admCopied : t.admCopy} icon={copied ? 'check' : 'copy'} onPress={() => { void copy(); }} style={{ flex: 1, height: 46 }} />
        <Button label={t.admDone} kind="soft" onPress={onClose} style={{ flex: 1, height: 46 }} />
      </View>
    </View>
  );
}

export function AdminsPage({ me, onChanged }: { me: Me; /** Reads this person again from the server: their PIN, their own role, or their session changed. */ onChanged: () => void }) {
  const p = usePalette();
  const moving = useMotion();
  const boss = me.admin_role === 'owner';
  const [list, setList] = useState<StaffRow[] | null>(null);
  /** Why the server refused the list ('' when it did not). */
  const [gate, setGate] = useState('');
  const [phone, setPhone] = useState('');
  /** How the new admin will sign in: with an email and password of their own, or with their app number. */
  const [by, setBy] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [temp, setTemp] = useState<Temp | null>(null);
  /** A password made from a person's menu, held until that menu has left the screen. */
  const waiting = useRef<Temp | null>(null);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  /** The person being asked "new password?" inside their own menu. */
  const [resetting, setResetting] = useState<number | null>(null);
  const [newRole, setNewRole] = useState<AdminRole>('moderator');
  const [busy, setBusy] = useState(false);
  /** Only the add form's own request: a role change or a removal must not spin the Add button. */
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [menu, setMenu] = useState<StaffRow | null>(null);
  /** The person being asked "remove?", in red, inside their own menu (on the row itself the phone's keyboard could cover it). */
  const [removing, setRemoving] = useState<number | null>(null);
  // Held in a ref: the list is not loaded again just because the screen above drew again.
  const changed = useRef(onChanged); changed.current = onChanged;
  const refusedRef = useRef<(c: string) => boolean>(() => false);
  const ease = () => { if (moving) LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity')); };

  const load = useCallback(async () => {
    try { const rows = await api<StaffRow[]>('/admin/staff'); ease(); setList(rows); setGate(''); }
    catch (e) { const c = codeOf(e); if (!refusedRef.current(c)) setGate(c); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { refused } = useAdmin();
  refusedRef.current = refused;
  useEffect(() => { void load(); }, [load, me.admin_role]);
  const number = normalizePhone(phone, deviceCountry());
  const ready = by === 'email' ? !!email.trim() && !!name.trim() : !!number;

  async function add() {
    if (busy || !ready) return;
    setBusy(true); setAdding(true); setMsg(null);
    try {
      const who = name.trim() || email.trim();
      const r = await api<{ id?: number; tempPassword?: string }>('/admin/staff', { body: by === 'email' ? { email: email.trim(), name: name.trim(), role: newRole } : { phone: number, role: newRole } });
      setPhone(''); setEmail(''); setName(''); Keyboard.dismiss();
      setTemp(r?.tempPassword ? { password: r.tempPassword, name: who } : null);
      setMsg({ text: r?.tempPassword ? t.admEmailAdded : t.admStaffAdded, bad: false });
      if (r?.id === me.id) onChanged();   // their own number: their own role may have changed
      await load();
    }
    catch (e) { const c = codeOf(e); if (!refused(c)) setMsg({ text: words(c), bad: true }); }
    finally { setBusy(false); setAdding(false); }
  }
  async function resetPassword(s: StaffRow) {
    if (busy) return;
    setBusy(true); setMsg(null);
    try { const r = await api<{ tempPassword: string }>(`/admin/staff/${s.id}/reset-password`, { body: {} }); setMenu(null); setResetting(null); waiting.current = { password: r.tempPassword, name: s.name }; }   // shown once the menu has left (iOS shows one sheet at a time)
    catch (e) { setMenu(null); setResetting(null); const c = codeOf(e); if (!refused(c)) setMsg({ text: words(c), bad: true }); }
    finally { setBusy(false); }
  }
  async function setRole(s: StaffRow, role: AdminRole | null) {
    if (busy) return;
    setMenu(null);
    if (role === s.role) return;
    setBusy(true); setMsg(null);
    try { await api(`/admin/users/${s.id}/role`, { body: { role } }); setRemoving(null); await load(); }
    catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setBusy(false); }
  }
  if (gate) return (
    <Gate icon="shield" title={words(gate)} body={t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { void load(); }} />
    </Gate>
  );

  const input = { height: 50, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill, writingDirection: 'ltr' as const, textAlign: 'left' as const };
  const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();
  // The add form does not wait for the list: only the team below it loads, in its own shape, so nothing moves when it arrives.
  const team = !list ? <TeamSkeleton boss={boss} /> : (
    <Group title={`${t.admTabStaff} · ${t.admStaffCount.replace('{n}', String(list.length))}`} note={boss ? undefined : t.admStaffNote}>
      {list.map(s => {
        const mine = s.id === me.id, can = boss && !mine;
        const said = [s.name, mine ? t.admYou : '', t.admRoles[s.role], s.hasPin ? t.admStaffPinOk : t.admNoPinYet].filter(Boolean).join(', ');
        const row = (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 66, paddingHorizontal: space.lg, paddingVertical: 10 }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
              <Txt weight="bold" style={{ fontSize: 17, color: p.onSoft }}>{initial(s.name)}</Txt>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Txt weight="medium" numberOfLines={1} style={{ fontSize: 16.5, flexShrink: 1 }}>{iso(s.name)}</Txt>
                {mine && <Badge tone="good">{t.admYou}</Badge>}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }} accessibilityLabel={s.signIn === 'email' ? t.admSignsInEmail : t.admSignsInPhone}>
                <Icon name={s.signIn === 'email' ? 'envelope' : 'phone'} size={12} color={p.muted} />
                <Muted numberOfLines={1} style={{ fontSize: 13.5, flexShrink: 1 }}>{ltr(s.signIn === 'email' && s.email ? s.email : s.phone)}</Muted>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Icon name={s.hasPin ? 'lock' : 'alert'} size={12} color={s.hasPin ? p.green : p.goldDark} />
                <Txt numberOfLines={1} style={{ fontSize: 12.5, color: s.hasPin ? p.green : p.goldDark }}>{s.hasPin ? t.admStaffPinOk : t.admNoPinYet}</Txt>
              </View>
            </View>
            <Badge tone={tone(s.role)}>{t.admRoles[s.role]}</Badge>
            {can && <Icon name="more" size={18} color={p.muted} />}
          </View>
        );
        return (
          <View key={s.id}>
            {can
              ? <Pressable onPress={() => { Keyboard.dismiss(); setRemoving(null); setMenu(s); }} accessibilityRole="button" accessibilityLabel={said} accessibilityHint={t.admRole} style={({ pressed }) => pressed && { backgroundColor: p.pressed }}>{row}</Pressable>
              : <View accessible accessibilityLabel={said}>{row}</View>}
          </View>
        );
      })}
    </Group>
  );
  return (
    <FadeIn style={{ gap: space.lg }}>
      {boss && (
        <Group title={t.admAddStaff} note={t.admStaffNote}>
          <View style={{ gap: space.md, padding: space.lg }}>
            {/* Email or phone, as the web asks first: it decides how the new admin signs in. */}
            <View style={{ flexDirection: 'row', padding: 3, borderRadius: radius.md, backgroundColor: p.inset }} accessibilityRole="radiogroup">
              {([['email', t.admByEmail, 'envelope'], ['phone', t.admByPhone, 'phone']] as const).map(([k, label, ic]) => {
                const on = by === k;
                return (
                  <Pressable key={k} onPress={() => { ease(); setBy(k); setMsg(null); }} disabled={busy} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: busy }} accessibilityLabel={label}
                    style={{ flex: 1, minHeight: 44, flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md - 2, backgroundColor: on ? p.card : 'transparent' }}>
                    <Icon name={ic} size={16} color={on ? p.green : p.muted} />
                    <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 15, color: on ? p.ink : p.muted }}>{label}</Txt>
                  </Pressable>
                );
              })}
            </View>
            <Muted style={{ lineHeight: 19 }}>{by === 'email' ? t.admStaffEmailHint : t.admStaffHint}</Muted>
            {by === 'email' ? (
              <>
                <View style={{ gap: space.sm }}>
                  <Txt weight="medium" style={{ fontSize: 14 }}>{t.admStaffName}</Txt>
                  <TextInput style={input} value={name} onChangeText={v => { setName(v); setMsg(null); }} maxLength={60} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => emailRef.current?.focus()} accessibilityLabel={t.admStaffName} autoComplete="off" textContentType="none" autoCorrect={false} />
                </View>
                <View style={{ gap: space.sm }}>
                  <Txt weight="medium" style={{ fontSize: 14 }}>{t.admStaffEmail}</Txt>
                  <TextInput style={[input, { writingDirection: 'ltr', textAlign: 'left' }]} value={email} ref={emailRef} onChangeText={v => { setEmail(v); setMsg(null); }} returnKeyType="done" onSubmitEditing={() => { void add(); }} maxLength={254} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} spellCheck={false}
                    placeholder="name@tamtim.com" placeholderTextColor={p.muted} accessibilityLabel={t.admStaffEmail} autoComplete="off" textContentType="none" />
                </View>
              </>
            ) : (
              <View style={{ gap: space.sm }}>
                <Txt weight="medium" style={{ fontSize: 14 }}>{t.admStaffPhone}</Txt>
                <TextInput style={input} value={phone} onChangeText={v => { setPhone(v); setMsg(null); }} keyboardType="phone-pad" placeholder="+9665…" placeholderTextColor={p.muted}
                  accessibilityLabel={t.admStaffPhone} autoComplete="off" textContentType="none" />
              </View>
            )}
            <View style={{ gap: space.sm }}>
              <Txt weight="medium" style={{ fontSize: 14 }}>{t.admRole}</Txt>
              <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }} accessibilityRole="radiogroup">
                {ROLES.map(r => {
                  const on = r === newRole;
                  return (
                    <Pressable key={r} onPress={() => setNewRole(r)} disabled={busy} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: busy }} accessibilityLabel={`${t.admRoles[r]}: ${t.admRoleNotes[r]}`}
                      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.lg, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
                        borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : 'transparent' })}>
                      <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 15, color: on ? p.onSoft : p.ink }}>{t.admRoles[r]}</Txt>
                    </Pressable>
                  );
                })}
              </View>
              {/* What the chosen role may do, as the web says under its picker. */}
              <Muted style={{ fontSize: 13 }}>{`${t.admRoles[newRole]}: ${t.admRoleNotes[newRole]}`}</Muted>
            </View>
            {!!msg && (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: msg.bad ? p.dangerSoft : p.greenSoft }}>
                <Icon name={msg.bad ? 'alert' : 'check'} size={16} color={msg.bad ? p.danger : p.onSoft} />
                <Txt size="small" style={{ flex: 1, color: msg.bad ? p.danger : p.onSoft }}>{msg.text}</Txt>
              </View>
            )}
            <Button label={t.admAdd} icon="plus" busy={adding} disabled={!ready || busy} onPress={() => { void add(); }} style={{ height: 50 }} />
          </View>
        </Group>
      )}
      {team}
      {boss && list?.length === 1 && <Muted style={{ textAlign: 'center', lineHeight: 20, paddingHorizontal: space.lg }}>{t.admOnlyYou}</Muted>}
      {/* iOS gives the keyboard back to the phone field when the sheet leaves: sent away again, or it covers the list and the red question. */}
      <Sheet open={!!menu} onClose={() => { setMenu(null); setRemoving(null); setResetting(null); }} onClosed={() => { Keyboard.dismiss(); setTimeout(Keyboard.dismiss, 250); if (waiting.current) { setTemp(waiting.current); waiting.current = null; } }} title={menu?.name}>
        {menu && removing !== menu.id && resetting !== menu.id && ROLES.map(r => <SheetRow key={r} label={t.admRoles[r]} selected={menu.role === r} onPress={() => { void setRole(menu, r); }} />)}
        {menu && removing !== menu.id && resetting !== menu.id && menu.signIn === 'email' && <SheetRow icon="key" label={t.admResetPw} onPress={() => { ease(); setResetting(menu.id); }} />}
        {menu && resetting === menu.id && (
          <View accessibilityLiveRegion="polite" style={{ marginBottom: space.sm, padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.goldDark, backgroundColor: p.inset }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Icon name="key" size={18} color={p.goldDark} />
              <Txt style={{ flex: 1, fontSize: 15, lineHeight: 21 }}>{t.admResetPwQ.replace('{name}', iso(menu.name))}</Txt>
            </View>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label={t.cancel} kind="soft" disabled={busy} onPress={() => { ease(); setResetting(null); }} style={{ flex: 1, height: 46 }} />
              <Button label={t.admResetPw} icon="key" busy={busy} onPress={() => { void resetPassword(menu); }} style={{ flex: 1, height: 46 }} />
            </View>
          </View>
        )}
        {menu && removing !== menu.id && resetting !== menu.id && <SheetRow icon="trash" label={t.admRemoveStaff} danger onPress={() => { ease(); setRemoving(menu.id); }} />}
        {menu && removing === menu.id && (
          <View accessibilityLiveRegion="polite" style={{ marginBottom: space.sm, padding: space.md, gap: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.danger, backgroundColor: p.dangerSoft }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Icon name="alert" size={18} color={p.danger} />
              <Txt style={{ flex: 1, fontSize: 15, lineHeight: 21 }}>{t.admRemoveStaffQ.replace('{name}', iso(menu.name))}</Txt>
            </View>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label={t.cancel} kind="soft" disabled={busy} onPress={() => { ease(); setRemoving(null); }} style={{ flex: 1, height: 46 }} />
              <Button label={t.admRemoveStaff} kind="danger" icon="trash" busy={busy} onPress={() => { void setRole(menu, null); }} style={{ flex: 1, height: 46 }} />
            </View>
          </View>
        )}
      </Sheet>
      {/* In a sheet of its own: it is shown once, so it must not sit below the fold or under the keyboard. */}
      <Sheet open={!!temp} onClose={() => setTemp(null)} onClosed={() => { Keyboard.dismiss(); }}>
        {temp && <TempPassword temp={temp} onClose={() => setTemp(null)} />}
      </Sheet>
    </FadeIn>
  );
}
