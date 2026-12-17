// The top of Linked devices, as WhatsApp: a picture, one line, and "Link a device", which opens the camera on the QR
// code a browser (or another phone) shows, and links it as soon as the code is read. Linking hands that device this
// phone's chat history, so its encrypted chats open with their messages instead of locks.
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useE2ee } from './e2ee';
import { t } from './i18n';
import { Icon } from './icons';
import { QrScanner } from './Qr';
import { Button, Field, Muted, Txt } from './ui';
import { space, usePalette } from './theme';

export function LinkDevice({ onLinked }: { onLinked?: () => void }) {
  const p = usePalette();
  const { e2ee } = useE2ee();
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');

  async function linkScanned(text: string) {
    setScanning(false);
    if (!e2ee) { setMsg(t.encSetup); return; }
    setBusy(true); setMsg('');
    try {
      const d = await e2ee.findLink(text);
      if (!d) { setMsg(t.e2ee.linkNotFound); return; }
      await e2ee.confirmLink(d.deviceId, text);
      setMsg(t.ld.linked);
      onLinked?.();
    } catch { setMsg(t.e2ee.setupFailed); } finally { setBusy(false); }
  }

  return (
    <View style={{ gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm }}>
      <View style={{ alignItems: 'center', gap: space.md }}>
        <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="phone" size={42} color={p.green} />
        </View>
        <Muted style={{ textAlign: 'center', fontSize: 15 }}>{t.ld.intro}</Muted>
      </View>
      {scanning ? (
        <View style={{ gap: space.sm }}>
          <Muted style={{ textAlign: 'center' }}>{t.ld.scanHint}</Muted>
          <QrScanner onClose={() => setScanning(false)} onText={text => { void linkScanned(text); }} />
        </View>
      ) : <Button label={busy ? t.ld.linking : t.ld.link} busy={busy} disabled={busy} onPress={() => { setMsg(''); setScanning(true); }} />}
      {/* No camera, or a code that will not scan: the code under the QR picture, typed in (WhatsApp's other way in). */}
      {typing ? (
        <View style={{ gap: space.sm }}>
          <Field value={typed} onChange={setTyped} placeholder={t.e2ee.linkPlaceholder} label={t.e2ee.linkType} autoCapitalize="characters" autoCorrect={false} />
          <Button label={t.ld.link} kind="soft" busy={busy} disabled={busy || typed.trim().length < 16} onPress={() => { void linkScanned(typed.trim()); }} />
        </View>
      ) : !scanning && (
        <Pressable onPress={() => setTyping(true)} accessibilityRole="button" hitSlop={6} style={{ alignSelf: 'center', minHeight: 36, justifyContent: 'center' }}>
          <Txt weight="medium" color="green">{t.ld.typeInstead}</Txt>
        </Pressable>
      )}
      {!!msg && <Txt accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{msg}</Txt>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <Icon name="lock" size={13} color={p.muted} />
        <Muted style={{ fontSize: 12.5, textAlign: 'center', flexShrink: 1 }}>{t.ld.e2ee}</Muted>
      </View>
    </View>
  );
}
