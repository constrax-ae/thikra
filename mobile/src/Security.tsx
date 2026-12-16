// Encryption inside a chat, the phone's counterparts of web/src/E2eeUi.tsx: the security sheet (what this chat's type
// means, and for an encrypted chat the safety number with its QR code and scanner), and the device notices the phone
// itself writes into a chat (keys changed, a new device waiting to be added).
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { MONO, Text } from './Text';
import type { Notice } from '../../core/e2ee-device/engine';
import type { CircleDetail } from './api';
import { onChatChange, useE2ee } from './e2ee';
import { iso, t, ltr } from './i18n';
import { Icon } from './icons';
import { QrImage, QrScanner } from './Qr';
import { Button, IconTile, Muted, Sheet, SheetRow, Txt } from './ui';
import { radius, space, usePalette } from './theme';

/** Five-digit groups, three to a row, the way the web lays the number out, so two people can read it to each other. */
const rows = (n: string) => n.split(' ').reduce<string[]>((acc, g, i) => { if (i % 3 === 0) acc.push(g); else acc[acc.length - 1] += ' ' + g; return acc; }, []);

export function ChatSecuritySheet({ open, onClose, circle, meId, encrypted }: { open: boolean; onClose: () => void; circle: CircleDetail | null; meId: number; encrypted: boolean }) {
  const p = usePalette();
  const { e2ee } = useE2ee();
  const others = (circle?.members ?? []).filter(m => m.id !== meId);
  const [pick, setPick] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [noDevice, setNoDevice] = useState(false);
  const [scan, setScan] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  // A one-to-one chat has one other person to compare with; a group picks one.
  useEffect(() => { if (open) setPick(circle?.kind === 'direct' ? others[0]?.id ?? null : null); }, [open, circle?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setNumber(null); setQr(null); setVerified(false); setMismatch(false); setNoDevice(false); setScan(false); setScanMsg('');
    if (!open || !encrypted || !e2ee || !circle || !pick) return;
    let on = true;
    e2ee.safetyNumber(circle.id, pick).then(n => { if (on) setNumber(n); })
      // Only a real key clash is the alarm. A person with no device in the chat yet (never opened Tamtim with encryption,
      // or every device removed) is 'not_ready': said plainly, not as "sending stopped" (T23).
      .catch((e: unknown) => { if (on) { if ((e as { code?: string })?.code === 'not_ready') setNoDevice(true); else setMismatch(true); } });
    e2ee.safetyQr(circle.id, pick).then(q => { if (on) setQr(q); }).catch(() => {});
    e2ee.isVerified(pick, circle.id).then(v => { if (on) setVerified(v); }).catch(() => {});
    return () => { on = false; };
  }, [open, encrypted, e2ee, circle, pick]);
  const name = others.find(m => m.id === pick)?.name ?? '';
  return (
    <>
      <Sheet open={open} onClose={onClose}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <IconTile name={encrypted ? 'lock' : 'heart'} tone={encrypted ? 'soft' : 'gold'} />
          <Txt size="title" weight="medium" style={{ flex: 1 }}>{t.e2ee.what}</Txt>
        </View>
        <Txt style={{ marginTop: space.md, lineHeight: 24 }}>{encrypted ? t.e2ee.whatPrivate : t.e2ee.whatCircle}</Txt>
        {encrypted && <Muted style={{ marginTop: space.sm }}>{t.e2ee.lost}</Muted>}
        {encrypted && (
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: `${p.gold}26` }}>
            <Icon name="alert" size={16} color={p.goldDark} />
            <Txt size="small" style={{ flex: 1, lineHeight: 19 }}>{t.e2ee.notAudited}</Txt>
          </View>
        )}
        {encrypted && circle?.kind !== 'direct' && (
          <Pressable onPress={() => setPicking(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: picking }}
            style={{ marginTop: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, flexDirection: 'row', alignItems: 'center' }}>
            <Txt style={{ flex: 1 }} color={name ? 'ink' : 'muted'}>{name || t.e2ee.safetyPickGroup}</Txt>
            <Icon name="down" size={18} color={p.muted} />
          </Pressable>
        )}
        {/* The members to choose from, opened in place under the row: a second sheet on top of this one never opens on an
            iPhone (iOS shows one at a time), so the choice could not be made there (T37). */}
        {encrypted && circle?.kind !== 'direct' && picking && (
          <View style={{ marginTop: space.xs, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, paddingVertical: space.xs }}>
            {others.map(m => <SheetRow key={m.id} label={m.name} selected={m.id === pick} onPress={() => { setPick(m.id); setPicking(false); }} />)}
          </View>
        )}
        {encrypted && !!pick && (
          <View style={{ marginTop: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: p.line, backgroundColor: p.fill, gap: space.sm }}>
            <Txt weight="medium">{t.e2ee.safetyTitle}</Txt>
            {noDevice ? <Muted>{t.e2ee.noDeviceYet.replace('{name}', iso(name))}</Muted> : mismatch ? <Txt size="small" color="danger">{t.e2ee.keysMismatch}</Txt> : (
              <>
                <Muted>{t.e2ee.safetyHelp.replace('{name}', iso(name))}</Muted>
                <View accessibilityLabel={t.e2ee.safetyTitle} style={{ paddingVertical: space.md, borderRadius: radius.md, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }}>
                  {number ? rows(number).map((r, i) => (
                    <Text key={i} style={{ fontFamily: MONO, fontSize: 19, letterSpacing: 1.5, lineHeight: 30, textAlign: 'center', color: p.ink, writingDirection: 'ltr' }}>{ltr(r)}</Text>
                  )) : <Text style={{ textAlign: 'center', color: p.muted }}>…</Text>}
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
                  {verified && <Icon name="check" size={16} color={p.green} />}
                  <Txt size="small" color={verified ? 'green' : 'muted'} style={{ textAlign: 'center' }}>{verified ? t.e2ee.safetyVerified.replace('{name}', iso(name)) : t.e2ee.safetyNot}</Txt>
                </View>
                {!!qr && !!number && !scan && (
                  <View style={{ gap: space.sm, marginTop: space.sm }}>
                    <QrImage text={qr} label={t.e2ee.safetyQr} />
                    <Muted style={{ textAlign: 'center' }}>{t.e2ee.safetyQrHelp.replace('{name}', iso(name))}</Muted>
                  </View>
                )}
                {!!number && !scan && <Button label={t.e2ee.safetyScan} kind="ghost" icon="camera" onPress={() => { setScanMsg(''); setScan(true); }} />}
                {scan && circle && (
                  <QrScanner onClose={() => setScan(false)} onText={async text => {
                    setScan(false);
                    try { const ok = await e2ee!.checkSafetyQr(circle.id, pick, text); if (ok) setVerified(true); setScanMsg(ok ? t.e2ee.safetyScanOk.replace('{name}', iso(name)) : t.e2ee.safetyScanBad); }
                    catch { setScanMsg(t.e2ee.safetyScanBad); }
                  }} />
                )}
                {!!scanMsg && <Txt size="small" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{scanMsg}</Txt>}
                {!verified && !!number && circle && (
                  <Button label={t.e2ee.safetyVerify} onPress={async () => { await e2ee!.verify(pick, circle.id); setVerified(true); }} />
                )}
              </>
            )}
          </View>
        )}
        <Button label={t.close} kind="ghost" onPress={onClose} style={{ marginTop: space.md, marginBottom: space.sm }} />
      </Sheet>
    </>
  );
}

/** The notices the phone itself wrote into this chat (keys changed, a device added), drawn like system lines. */
export function useNotices(circle: number, enabled: boolean): Notice[] {
  const { e2ee } = useE2ee();
  const [list, setList] = useState<Notice[]>([]);
  useEffect(() => {
    if (!enabled || !e2ee) return;
    let on = true;
    const load = () => { e2ee.notices(circle).then(l => { if (on) setList(l); }).catch(() => {}); };
    load();
    const off = onChatChange(c => { if (c === circle || c === null) load(); });
    return () => { on = false; off(); };
  }, [circle, enabled, e2ee]);
  return list;
}

export function NoticeLine({ n, names, me, circle, onCompare }: { n: Notice; names: Map<number, string>; me: number; circle: number; onCompare?: () => void }) {
  const p = usePalette();
  const { e2ee } = useE2ee();
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'waiting' | 'dismissed' | 'added' | 'gone' | null>(null);
  const [unconf, setUnconf] = useState<boolean | null>(null);
  const still = state === 'waiting' || state === 'dismissed';
  useEffect(() => {
    if ((n.kind !== 'new_device_waiting' && n.kind !== 'new_device_unconfirmed') || !e2ee) return;
    let on = true;
    const look = () => (n.kind === 'new_device_unconfirmed'
      ? e2ee.unconfirmedDevices().then(l => { if (on) setUnconf(l.some(x => x.circle === circle && x.userId === n.userId && x.deviceId === n.detail?.deviceId)); })
      : e2ee.deviceState(circle, n.userId, n.detail?.deviceId ?? 0).then(st => { if (on) setState(st); })).catch(() => {});
    void look();
    const off = onChatChange(c => { if (c === circle || c === null) void look(); });
    return () => { on = false; off(); };
  }, [n, e2ee, circle]);
  const name = names.get(n.userId) ?? '…';

  const pill = (icon: 'lock' | 'key', text: string, extra?: React.ReactNode) => (
    <View accessibilityRole="text" accessibilityLiveRegion="polite" style={{ alignSelf: 'center', maxWidth: '92%', flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: space.sm, paddingVertical: 6, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }}>
      <Icon name={icon} size={14} color={p.goldDark} />
      <Txt size="caption" style={{ color: p.goldDark, flexShrink: 1, textAlign: 'center' }}>{text}{extra}</Txt>
    </View>
  );
  // A warning is a small card with its buttons under the words, not a pill.
  const card = (text: string, buttons: React.ReactNode) => (
    <View accessibilityLiveRegion="polite" style={{ alignSelf: 'center', width: '92%', marginVertical: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, gap: space.sm }}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Icon name="alert" size={16} color={p.goldDark} />
        <Txt size="small" style={{ flex: 1, lineHeight: 19 }}>{text}</Txt>
      </View>
      {!!n.detail?.code && <Text style={{ marginStart: 24, fontFamily: MONO, fontSize: 12, color: p.muted }}>{t.e2ee.deviceCode.replace('{code}', ltr(n.detail.code))}</Text>}
      {buttons && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginStart: 24 }}>{buttons}</View>}
    </View>
  );
  const small = (label: string, onPress: () => void, kind: 'primary' | 'ghost' = 'ghost') => (
    <Button key={label} label={label} kind={kind} onPress={onPress} style={{ minHeight: 40, paddingHorizontal: space.md }} />
  );

  if (n.kind === 'gone') return pill('lock', t.e2ee.goneNote);
  if (n.kind === 'new_device_waiting' && state === 'gone') return null;
  if (n.kind === 'new_device_unconfirmed') {
    if (unconf === false) return null;
    return card(t.e2ee.unconfirmedNote.replace('{name}', iso(name)), unconf && e2ee && n.detail?.deviceId ? <>
      {small(t.e2ee.unconfirmedKeep, () => { e2ee.acceptDevice(circle, n.userId, n.detail!.deviceId!).catch(() => {}); }, 'primary')}
      {onCompare && small(t.e2ee.newDeviceCompare, onCompare)}
      {small(t.e2ee.unconfirmedRemove, () => { e2ee.removeDevice(circle, n.userId, n.detail!.deviceId!).catch(() => {}); })}
    </> : null);
  }
  if (n.kind === 'new_device_waiting') {
    return card((state === 'added' ? t.e2ee.newDeviceAdded : t.e2ee.newDeviceWaiting).replace('{name}', iso(name)), still && e2ee && n.detail?.deviceId ? <>
      {small(t.e2ee.newDeviceAdd, () => { e2ee.acceptDevice(circle, n.userId, n.detail!.deviceId!).catch(() => {}); }, 'primary')}
      {onCompare && small(t.e2ee.newDeviceCompare, onCompare)}
      {state === 'waiting' && small(t.e2ee.newDeviceNotNow, () => { e2ee.dismissWaiting(circle, n.detail!.deviceId!).catch(() => {}); })}
    </> : null);
  }
  if (n.kind === 'own_device_added' || n.userId === me) return pill('key', t.e2ee.ownDeviceAdded);
  return (
    <>
      {pill('key', t.e2ee.keysChanged.replace('{name}', iso(name)) + ' ', <Text onPress={() => setMore(true)} style={{ textDecorationLine: 'underline' }}>{t.e2ee.learnMore}</Text>)}
      <Sheet open={more} onClose={() => setMore(false)} title={t.e2ee.keysWhyTitle}>
        <Txt style={{ lineHeight: 24 }}>{t.e2ee.keysWhy.split('{name}').join(iso(name))}</Txt>
        <Button label={t.close} onPress={() => setMore(false)} style={{ marginTop: space.md, marginBottom: space.sm }} />
      </Sheet>
    </>
  );
}
