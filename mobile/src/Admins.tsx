// The Admins page (You → Admins): the admin team, as the web's admin "Admins" tab. Everyone with a role sees the list; only
// a super admin adds someone, changes a role or removes someone. Arabic and English only, as the web's admin screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { TextInput } from './Text';
import { api, ApiError, type Me } from './api';
import { normalizePhone } from '../../core/phone.ts';
import { CodeBoxes } from './CodeBoxes';
import { deviceCountry } from './country';
import { askConfirm, toast } from './feedback';
import { iso, ltr, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, Card, ChoiceRows, Group, Muted, Row, Sheet, SheetRow, Txt } from './ui';

export type AdminRole = 'owner' | 'moderator' | 'support';
interface StaffRow { id: number; name: string; phone: string; role: AdminRole; hasPin: boolean | number }
const ROLES: AdminRole[] = ['owner', 'moderator', 'support'];
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'generic');
const words = (code: string) => (code === 'no_account' ? t.admNoAccount : code === 'offline' ? t.offline : (t.errors as Record<string, string>)[code] ?? t.failed);
/** Refusals that close the whole page until something is done about them (a PIN, an authenticator code). */
const GATES = ['admin_requires_pin', 'admin_totp_required', 'admin_requires_totp'];

export function AdminsPage({ me, onPin, onChanged }: { me: Me; /** Opens the PIN sheet: admin pages are refused until the account has a PIN. */ onPin: () => void;
  /** Reads this person again from the server: their own role changed, or they were signed out. */ onChanged: () => void }) {
  const p = usePalette();
  const boss = me.admin_role === 'owner';
  const [list, setList] = useState<StaffRow[] | null>(null);
  /** Why the server refused the list ('' when it did not). */
  const [gate, setGate] = useState('');
  const [phone, setPhone] = useState('');
  const [newRole, setNewRole] = useState<AdminRole>('moderator');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [menu, setMenu] = useState<StaffRow | null>(null);
  const [code, setCode] = useState('');
  const [codeBad, setCodeBad] = useState('');

  // Held in a ref: the list is not loaded again just because the screen above drew again.
  const changed = useRef(onChanged); changed.current = onChanged;
  const load = useCallback(async () => {
    try { setList(await api<StaffRow[]>('/admin/staff')); setGate(''); }
    catch (e) { const c = codeOf(e); setGate(c); if (c === 'unauthorized' || c === 'forbidden') changed.current(); }
  }, []);
  /** What an action was refused with: a gate closes the page, a lost role or session is read again from the server. */
  function refused(c: string): boolean {
    if (GATES.includes(c)) { setGate(c); return true; }
    if (c === 'unauthorized' || c === 'forbidden') onChanged();
    return false;
  }
  // Again when the PIN was just set: the page that said "turn on your PIN" opens by itself.
  useEffect(() => { void load(); }, [load, me.has_pin, me.admin_role]);
  const number = normalizePhone(phone, deviceCountry());

  async function add() {
    if (busy || !number) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ id?: number }>('/admin/staff', { body: { phone: number, role: newRole } });
      setPhone(''); setMsg({ text: t.admStaffAdded, bad: false });
      if (r?.id === me.id) onChanged();   // their own number: their own role may have changed
      await load();
    }
    catch (e) { const c = codeOf(e); if (!refused(c)) setMsg({ text: words(c), bad: true }); }
    finally { setBusy(false); }
  }
  async function setRole(s: StaffRow, role: AdminRole | null) {
    if (busy) return;
    // Asked while the menu sheet is still open, by that sheet's own confirm host.
    if (role === null && !(await askConfirm({ title: t.admRemoveStaff, body: t.admRemoveStaffQ.replace('{name}', iso(s.name)), ok: t.admRemoveStaff, cancel: t.cancel, danger: true }))) return;
    setMenu(null);
    if (role === s.role) return;
    setBusy(true); setMsg(null);
    try { await api(`/admin/users/${s.id}/role`, { body: { role } }); await load(); }
    catch (e) { const c = codeOf(e); if (!refused(c)) toast(words(c)); }
    finally { setBusy(false); }
  }

  if (gate === 'admin_requires_pin') return (
    <Card style={{ gap: space.md }}>
      <Txt weight="bold" style={{ fontSize: 18 }}>{t.admNeedPinTitle}</Txt>
      <Muted style={{ lineHeight: 21 }}>{t.admNeedPin}</Muted>
      <Button label={t.admNeedPinGo} icon="shield" onPress={onPin} />
      <Button label={t.admNeedPinAgain} kind="soft" onPress={() => { void load(); }} />
    </Card>
  );
  // The authenticator code is checked for THIS phone's session (the website's own check does not open it here).
  async function verify(v: string) {
    setCode(v); setCodeBad('');
    if (v.length < 6 || busy) return;
    setBusy(true);
    try { await api('/admin/security/verify', { body: { code: v } }); setCode(''); await load(); }
    catch (e) { setCode(''); setCodeBad(words(codeOf(e))); }
    finally { setBusy(false); }
  }
  if (gate === 'admin_totp_required') return (
    <Card style={{ gap: space.md }}>
      <Txt weight="bold" style={{ fontSize: 17 }}>{words(gate)}</Txt>
      <Muted style={{ lineHeight: 21 }}>{t.admTotpAsk}</Muted>
      <CodeBoxes value={code} onChange={v => { void verify(v); }} disabled={busy} invalid={!!codeBad} label={t.admTotpAsk} />
      {!!codeBad && <Txt size="small" color="danger" accessibilityLiveRegion="polite">{codeBad}</Txt>}
    </Card>
  );
  if (gate) return (
    <Card style={{ gap: space.md }}>
      <Txt weight="bold" style={{ fontSize: 17 }}>{words(gate)}</Txt>
      {gate === 'admin_requires_totp' && <Muted style={{ lineHeight: 21 }}>{t.admTotpOnWeb}</Muted>}
      <Button label={t.tryAgain} kind="soft" onPress={() => { void load(); }} />
    </Card>
  );
  if (!list) return <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}><ActivityIndicator color={p.green} /></View>;

  const input = { height: 50, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill, writingDirection: 'ltr' as const, textAlign: 'left' as const };
  return (
    <>
      <Muted style={{ lineHeight: 20, paddingHorizontal: space.xs }}>{t.admStaffNote}</Muted>
      {boss && (
        <>
          <Card style={{ gap: space.sm }}>
            <Txt weight="bold" accessibilityRole="header">{t.admAddStaff}</Txt>
            <TextInput style={input} value={phone} onChangeText={v => { setPhone(v); setMsg(null); }} keyboardType="phone-pad" placeholder="+9665…" placeholderTextColor={p.muted}
              accessibilityLabel={t.admStaffPhone} autoComplete="off" textContentType="none" />
            <Muted style={{ lineHeight: 19 }}>{t.admStaffHint}</Muted>
          </Card>
          <ChoiceRows title={t.admRole} value={newRole} onPick={setNewRole} disabled={busy} options={ROLES.map(r => [r, t.admRoles[r]] as [AdminRole, string])} />
          {!!msg && <Txt size="small" color={msg.bad ? 'danger' : 'green'} accessibilityLiveRegion="polite" style={{ paddingHorizontal: space.xs }}>{msg.text}</Txt>}
          <Button label={t.admAdd} icon="plus" busy={busy} disabled={!number} onPress={() => { void add(); }} />
        </>
      )}
      <Group title={t.admTabStaff}>
        {list.map(s => {
          const mine = s.id === me.id;
          return (
            <Row key={s.id} label={mine ? `${iso(s.name)} · ${t.admYou}` : s.name} a11y={[s.name, mine ? t.admYou : '', t.admRoles[s.role], s.hasPin ? '' : t.admNoPinYet].filter(Boolean).join(', ')} sub={[ltr(s.phone), s.hasPin ? '' : t.admNoPinYet].filter(Boolean).join(' · ')}
              right={<Badge tone={s.role === 'owner' ? 'warn' : s.role === 'moderator' ? 'good' : 'neutral'}>{t.admRoles[s.role]}</Badge>}
              onPress={boss && !mine ? () => setMenu(s) : undefined} />
          );
        })}
      </Group>
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.name}>
        {menu && ROLES.map(r => <SheetRow key={r} label={t.admRoles[r]} selected={menu.role === r} onPress={() => { void setRole(menu, r); }} />)}
        {menu && <SheetRow icon="trash" label={t.admRemoveStaff} danger onPress={() => { void setRole(menu, null); }} />}
      </Sheet>
    </>
  );
}
