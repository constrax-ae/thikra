// "Encryption and devices", the phone's counterpart of the web's EncryptionPanel (web/src/E2eeUi.tsx): this person's
// devices (approve a new one, remove one), linking a new phone or browser by QR code or typed code, the new-device
// policy, the recovery code, and forgetting this phone. Same engine, same words, same rules as the web.
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { MONO, Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DeviceInfo } from '../../core/e2ee-device/engine';
import { e2eeProblem, forgetDevice, restoreDevice, startFreshDevice, stopE2ee, useE2ee } from './e2ee';
import { askConfirm, toast } from './feedback';
import { t, ltr } from './i18n';
import { Icon } from './icons';
import { QrImage, QrScanner } from './Qr';
import { useMe, useSession } from './session';
import { Button, Card, Field, IconButton, IconTile, ListSkeleton, Muted, Picker, Txt } from './ui';
import { radius, space, usePalette } from './theme';

const mono = { fontFamily: MONO, writingDirection: 'ltr' as const };

export function Devices({ onBack }: { onBack: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const me = useMe();
  const { signedOut } = useSession();
  const { on, e2ee } = useE2ee();
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [mine, setMine] = useState('');
  const [bk, setBk] = useState<boolean | null>(null);
  const [shown, setShown] = useState('');
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [mineLink, setMineLink] = useState<{ code: string; qr: string; expiresAt: number } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [left, setLeft] = useState(0);
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<DeviceInfo | null>(null);
  const [policy, setPolicy] = useState<'ask' | 'auto'>('ask');
  const [policyOpen, setPolicyOpen] = useState(false);

  const reload = () => {
    if (!e2ee) return;
    e2ee.devices().then(setDevices).catch(() => setDevices([]));
    e2ee.myCode().then(setMine).catch(() => {});
    e2ee.backup.enabled().then(setBk).catch(() => {});
  };
  useEffect(reload, [e2ee]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!e2ee) return;
    // A pairing left open: the old device may already have confirmed and sent the history while this screen was closed or the
    // countdown ran out. Collect it first; asking for a new code would reset the pairing on the server and strand what was sent.
    e2ee.linkPending().then(async c => {
      if (!c) return;
      const got = await e2ee.receiveHistory().catch(() => null);
      if (got) { setMsg(t.e2ee.linkReceived); reload(); e2ee.syncAll().catch(() => {}); return; }
      if (c.expiresAt <= Date.now() / 1000) { await e2ee.linkForget(); return; }   // ran out long ago: do not start a new one unasked
      e2ee.linkRequest().then(setMineLink).catch(() => {});
    }).catch(() => {});
    e2ee.newDevicePolicy().then(setPolicy).catch(() => {});
  }, [e2ee]);
  // This (new) phone waits for an older device to confirm and hand the history over.
  useEffect(() => {
    if (!e2ee || !mineLink) return;
    let live = true;
    const tick = async () => {
      const r = await e2ee.receiveHistory().catch(e => { if (live && e?.code === 'bad_transfer') { setMineLink(null); setMsg(t.e2ee.linkBad); } return null; });
      if (r && live) { setMineLink(null); setMsg(t.e2ee.linkReceived); reload(); e2ee.syncAll().catch(() => {}); }
    };
    const id = setInterval(tick, 3000); void tick();
    return () => { live = false; clearInterval(id); };
  }, [e2ee, mineLink]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // the pairing runs out after a few minutes: say so, and show a fresh one only when asked
    if (!mineLink) return;
    const tickLeft = () => {
      const s = Math.round(mineLink.expiresAt - Date.now() / 1000); setLeft(s);
      if (s > 0) return;
      // Time is up on this screen, but the old device may have confirmed in the last seconds: one last look before saying so.
      setMineLink(null);
      e2ee?.receiveHistory().then(r => { if (r) { setMsg(t.e2ee.linkReceived); reload(); e2ee.syncAll().catch(() => {}); } else { setMsg(t.e2ee.linkExpired); e2ee.linkForget().catch(() => {}); } }).catch(() => setMsg(t.e2ee.linkExpired));
    };
    tickLeft();
    const id = setInterval(tickLeft, 1000);
    return () => clearInterval(id);
  }, [mineLink]);
  const fail = (e: any) => setMsg(e?.code === 'bad_recovery_code' ? t.e2ee.recoveryWrong : e?.code === 'no_backup' ? t.e2ee.recoveryNone : t.e2ee.setupFailed);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { fail(e); } finally { setBusy(false); } };

  const others = (devices ?? []).filter(d => !d.mine);
  const myId = devices?.find(d => d.mine)?.deviceId ?? 0;
  const needsMe = (d: DeviceInfo) => !d.mine && !d.approved && d.deviceId > myId;   // only a device made after this one waits for this one's yes
  // An OLDER device of mine is not waiting for this one, but chats started here leave it out until approved here too.
  const olderUnapproved = (d: DeviceInfo) => !d.mine && !d.approved && d.deviceId < myId;

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: inset.top + 4, paddingHorizontal: space.sm, minHeight: 56 + inset.top, backgroundColor: p.fill }}>
      <IconButton name="arrow-back" label={t.back} onPress={onBack} />
      <Txt size="bodyLg" weight="medium" style={{ flex: 1 }} numberOfLines={1}>{t.e2ee.devicesTitle}</Txt>
    </View>
  );
  const warn = (text: string) => (
    <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: `${p.gold}26` }}>
      <Icon name="alert" size={16} color={p.goldDark} />
      <Txt size="small" style={{ flex: 1, lineHeight: 19 }}>{text}</Txt>
    </View>
  );
  // Removed on another device: the engine refuses to start, so this is the only way on (it was out of reach behind
  // "setting up…" before).
  if (!e2ee && e2eeProblem() === 'device_revoked') {
    return (
      <View style={{ flex: 1, backgroundColor: p.inset }}>
        {header}
        <View style={{ padding: space.lg, gap: space.md }}>
          {warn(t.e2ee.thisRemoved)}
          {!!msg && <Txt size="small" color="danger">{msg}</Txt>}
          <Button label={t.e2ee.startFresh} busy={busy} disabled={busy}
            onPress={async () => { if (await askConfirm({ title: t.e2ee.startFresh, body: t.e2ee.startFreshConfirm, ok: t.e2ee.startFresh, danger: true })) await run(async () => { await startFreshDevice(); }); }} />
        </View>
      </View>
    );
  }
  if (!on || !e2ee) {
    return <View style={{ flex: 1, backgroundColor: p.inset }}>{header}<Muted style={{ padding: space.lg }}>{t.encSetup}</Muted><ListSkeleton rows={3} /></View>;
  }
  return (
    <View style={{ flex: 1, backgroundColor: p.inset }}>
      {header}
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: inset.bottom + space.xxl, gap: space.lg }} keyboardShouldPersistTaps="handled">
        {/* The devices. */}
        <Card style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <IconTile name="lock" />
            <Muted style={{ flex: 1 }}>{t.e2ee.devicesHelp}</Muted>
          </View>
          {warn(t.e2ee.notAudited)}
          {/* Removed from another device: this phone is no longer on the list. Until it starts fresh it can neither read nor be linked. */}
          {!!devices?.length && !devices.some(d => d.mine) && (
            <View style={{ gap: space.sm }}>
              {warn(t.e2ee.thisRemoved)}
              <Button label={t.e2ee.startFresh} busy={busy} disabled={busy}
                onPress={async () => { if (await askConfirm({ title: t.e2ee.startFresh, body: t.e2ee.startFreshConfirm, ok: t.e2ee.startFresh, danger: true })) await run(async () => { await e2ee.startFresh(); reload(); }); }} />
            </View>
          )}
          {devices === null ? <ListSkeleton rows={2} /> : devices.map((d, i) => (
            <View key={d.deviceId} style={{ paddingVertical: space.sm, borderTopWidth: i ? 1 : 0, borderTopColor: p.line, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Txt weight="medium" style={{ flexShrink: 1 }}>{d.label ?? '—'}</Txt>
                {d.mine && <Txt size="caption" color="green">{t.e2ee.thisDevice}</Txt>}
              </View>
              {!!d.code && <Text style={[mono, { fontSize: 12, color: p.muted }]}>{t.e2ee.deviceCode.replace('{code}', ltr(d.code))}</Text>}
              {needsMe(d) && <Txt size="caption" style={{ color: p.goldDark }}>{t.e2ee.awaiting} — {t.e2ee.approveHelp}</Txt>}
              {olderUnapproved(d) && <Txt size="caption" style={{ color: p.goldDark }}>{t.e2ee.olderUnapproved}</Txt>}
              {!d.mine && (
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: 4 }}>
                  {(needsMe(d) || olderUnapproved(d)) && <Button label={t.e2ee.approve} busy={busy} disabled={busy} onPress={() => run(async () => { await e2ee.approveDevice(d.deviceId); reload(); })} style={{ minHeight: 40, paddingHorizontal: space.md }} />}
                  <Button label={t.e2ee.revoke} kind="ghost" disabled={busy} style={{ minHeight: 40, paddingHorizontal: space.md }}
                    onPress={async () => { if (await askConfirm({ title: t.e2ee.revoke, body: t.e2ee.revokeConfirm, ok: t.e2ee.revoke, danger: true })) await run(async () => { await e2ee.revokeDevice(d.deviceId); reload(); }); }} />
                </View>
              )}
            </View>
          ))}
          {others.length === 0 && !!mine && !devices?.some(d => d.mine && d.code) && <Text style={[mono, { fontSize: 12, color: p.muted }]}>{t.e2ee.deviceCode.replace('{code}', ltr(mine))}</Text>}
        </Card>

        {/* Linking. */}
        <View style={{ gap: space.sm }}>
          <Txt size="bodyLg" weight="medium">{t.e2ee.linkTitle}</Txt>
          {warn(t.e2ee.lostWarn)}
          <Card style={{ gap: space.sm }}>
            <Txt weight="medium">{t.e2ee.linkNewTitle}</Txt>
            <Muted>{t.e2ee.linkNewHelp}</Muted>
            {mineLink ? (
              <View style={{ gap: space.sm, marginTop: space.sm }}>
                <QrImage text={mineLink.qr} label={t.e2ee.linkQr} />
                <Muted style={{ textAlign: 'center' }}>{t.e2ee.linkOrType}</Muted>
                <Text selectable accessibilityLabel={t.e2ee.linkCode} style={[mono, { fontSize: 18, letterSpacing: 3, textAlign: 'center', color: p.ink }]}>{ltr(mineLink.code)}</Text>
                <Muted style={{ textAlign: 'center' }}>{t.e2ee.linkWaiting} · {t.e2ee.linkExpiresIn.replace('{s}', String(Math.max(0, left)))}</Muted>
              </View>
            ) : <Button label={t.e2ee.linkShow} busy={busy} disabled={busy} onPress={() => run(async () => { setMineLink(await e2ee.linkRequest()); })} />}
          </Card>
          <Card style={{ gap: space.sm }}>
            <Txt weight="medium">{t.e2ee.linkOldTitle}</Txt>
            <Muted>{t.e2ee.linkOldHelp}</Muted>
            {!found && scanning && (
              <QrScanner onClose={() => setScanning(false)} onText={text => {
                setScanning(false);
                void run(async () => { const d = await e2ee.findLink(text); if (d) { setTyped(text); setFound(d); } else setMsg(t.e2ee.linkNotFound); });
              }} />
            )}
            {!found && !scanning && (
              <>
                <Button label={t.e2ee.scanLink} icon="camera" onPress={() => { setMsg(''); setScanning(true); }} />
                <Field value={typed} onChange={setTyped} placeholder={t.e2ee.linkPlaceholder} label={t.e2ee.linkType} autoCapitalize="characters" autoCorrect={false} />
                <Button label={t.e2ee.linkFind} kind="soft" disabled={busy || typed.trim().length < 16}
                  onPress={() => run(async () => { const d = await e2ee.findLink(typed); if (d) setFound(d); else setMsg(t.e2ee.linkNotFound); })} />
              </>
            )}
            {found && (
              <View style={{ gap: space.sm }} accessibilityLabel={t.e2ee.linkConfirmTitle}>
                <Txt weight="medium">{t.e2ee.linkConfirmTitle}</Txt>
                <Txt size="small">{t.e2ee.linkConfirmText.replace('{label}', found.label ?? '—').replace('{code}', found.code ?? '')}</Txt>
                <Button label={t.e2ee.linkConfirm} busy={busy} disabled={busy} onPress={() => run(async () => {
                  const r = await e2ee.confirmLink(found.deviceId, typed);
                  setMsg(t.e2ee.linkDone.replace('{chats}', String(r.chats)).replace('{messages}', String(r.messages)));
                  setFound(null); setTyped(''); reload();
                })} />
                <Button label={t.e2ee.linkNo} kind="ghost" disabled={busy} onPress={() => setFound(null)} />
              </View>
            )}
          </Card>
        </View>

        {/* Who may add a new device of yours to your chats. */}
        <Card style={{ gap: space.sm }}>
          <Txt weight="medium">{t.e2ee.policyTitle}</Txt>
          <Button label={policy === 'auto' ? t.e2ee.policyAuto : t.e2ee.policyAsk} kind="soft" onPress={() => setPolicyOpen(true)} />
          <Muted>{t.e2ee.policyHelp}</Muted>
        </Card>

        {/* The recovery code. */}
        <View style={{ gap: space.sm }}>
          <Txt size="bodyLg" weight="medium">{t.e2ee.recoveryTitle}</Txt>
          {warn(t.e2ee.lostWarn)}
          <Card style={{ gap: space.sm }}>
            <Muted>{t.e2ee.recoveryHelp}</Muted>
            <Muted>{t.e2ee.recoveryWarn}</Muted>
            {/* Group by group, so a line can only break between groups (whole, it broke inside one: "…-X2" / "DEJ", easy to
                copy down wrong; shrinking to one line clipped it on Android). Left to right in every language. */}
            {!!shown && (
              <View accessible accessibilityLabel={`${t.e2ee.recoveryShown} ${shown.split('').join(' ')}`}
                style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', direction: 'ltr', rowGap: 4, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: p.line, backgroundColor: p.fill }}>
                {shown.split('-').map((g, i, all) => (
                  <Text key={i} selectable style={[mono, { fontSize: 18, color: p.ink }]}>{ltr(g + (i < all.length - 1 ? '-' : ''))}</Text>
                ))}
              </View>
            )}
            {bk && !shown && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="check" size={16} color={p.green} /><Txt size="small" color="green">{t.e2ee.recoveryOn}</Txt></View>
            )}
            {bk === false && <Button label={t.e2ee.recoveryEnable} busy={busy} disabled={busy} onPress={() => run(async () => { setShown(await e2ee.backup.enable()); setBk(true); })} />}
            {bk && <Button label={t.e2ee.recoveryDisable} kind="ghost" onPress={async () => { if (await askConfirm({ title: t.e2ee.recoveryDisable, body: t.e2ee.recoveryDisableConfirm, ok: t.e2ee.recoveryDisable, danger: true })) await run(async () => { await e2ee.backup.disable(); setBk(false); setShown(''); }); }} />}
            {bk === false && (
              <>
                <Field value={code} onChange={setCode} placeholder={t.e2ee.recoveryPlaceholder} label={t.e2ee.recoveryRestore} autoCapitalize="characters" autoCorrect={false} />
                <Button label={t.e2ee.recoveryRestore} kind="soft" disabled={busy || code.trim().length < 25}
                  onPress={() => run(async () => { await restoreDevice(me.id, code); setMsg(t.e2ee.recoveryDone); setCode(''); })} />
              </>
            )}
          </Card>
        </View>

        {!!msg && <Txt accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{msg}</Txt>}

        <Button label={t.e2ee.forget} kind="ghost" onPress={async () => {
          if (!(await askConfirm({ title: t.e2ee.forget, body: t.e2ee.forgetConfirm, ok: t.e2ee.forget, danger: true }))) return;
          stopE2ee(); await forgetDevice(me.id); toast(t.e2ee.forget);
          await signedOut();   // the web reloads; the phone starts over at sign-in, with a new device next time
        }} />
      </ScrollView>
      <Picker open={policyOpen} onClose={() => setPolicyOpen(false)} title={t.e2ee.policyTitle} value={policy}
        options={[{ value: 'ask', label: t.e2ee.policyAsk }, { value: 'auto', label: t.e2ee.policyAuto }]}
        onPick={v => { setPolicy(v); void e2ee.setNewDevicePolicy(v); }} />
    </View>
  );
}
