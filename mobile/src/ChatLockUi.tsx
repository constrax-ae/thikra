// The chat lock's screens (the web's PinGate and "Locked chats" folder, web/src/Privacy.tsx + ChatList.tsx), for a phone:
//  - LockGate: Face ID first when the phone has it (offered at once), the PIN as the way in or the fallback; the first
//    time, a 6-digit PIN is chosen (typed twice) and stays on this phone.
//  - LockedFolder: once open, the locked chats; tap one to open it; "Lock now" closes them again.
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mediaSource, type Chat } from './api';
import { chatLock } from './chatLock';
import { CodeBoxes } from './CodeBoxes';
import { t } from './i18n';
import { FORWARD, Icon } from './icons';
import { Avatar, IconButton, Muted, Sheet, Txt } from './ui';
import { font, radius, space, usePalette } from './theme';

export function useChatLock() {
  const [, tick] = useState(0);
  useEffect(() => chatLock.onChange(() => tick(n => n + 1)), []);
  return { unlocked: chatLock.isUnlocked() };
}

/** Opens the locked chats (Face ID, or the PIN; choosing a PIN the first time). Calls onDone once they are open. */
export function LockGate({ open, onClose, onDone, otherDevice }: { open: boolean; onClose: () => void; onDone: () => void; otherDevice?: boolean }) {
  const p = usePalette();
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [bio, setBio] = useState<'face' | 'finger' | null>(null);
  const [pin, setPin] = useState('');
  const [first, setFirst] = useState<string | null>(null);   // choosing: the first entry, waiting for the repeat
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setPin(''); setFirst(null); setError(''); return; }
    if (chatLock.isUnlocked()) { onDone(); return; }
    let gone = false;
    void (async () => {
      const [has, b] = await Promise.all([chatLock.hasPin(), chatLock.biometrics()]);
      if (gone) return;
      setHasPin(has); setBio(b);
      // Face ID straight away when there is a PIN to fall back on (the web's rule: a PIN always exists behind the lock).
      if (has && b) setTimeout(() => { void tryBio(); }, 450);
    })();
    return () => { gone = true; };
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function tryBio() {
    if (await chatLock.withBiometrics(t.priv.lockedChats)) onDone();
  }
  async function entered(v: string) {
    if (busy) return;   // the six digits are being checked; the keyboard stays up, typing waits
    setPin(v); setError('');
    if (v.length < 6 || busy) return;
    setBusy(true);
    try {
      if (hasPin) {
        const r = await chatLock.unlock(v);
        if (r.ok) { onDone(); return; }
        setError(r.waitS ? t.priv.pinWait.replace('{s}', String(r.waitS)) : t.priv.pinWrong); setPin('');
      } else if (first === null) { setFirst(v); setPin(''); }
      else if (first !== v) { setError(t.priv.pinMismatch); setFirst(null); setPin(''); }
      else {
        if (!(await chatLock.confirmOwner(t.priv.confirmOwner))) { setError(t.priv.confirmOwnerFailed); setFirst(null); setPin(''); return; }
        await chatLock.setPin(v); onDone();
      }
    } finally { setBusy(false); }
  }

  const title = hasPin ? t.priv.pinEnter : first === null ? t.priv.pinCreate : t.priv.pinRepeat;
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ alignItems: 'center', gap: space.md, paddingBottom: space.md }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={26} color="#fff" /></View>
        <Txt size="title" weight="medium" style={{ textAlign: 'center', alignSelf: 'stretch' }}>{hasPin === null ? t.priv.lockedChats : title}</Txt>
        {hasPin === false && <Muted style={{ textAlign: 'center' }}>{otherDevice ? t.priv.pinOtherDevice : t.lockPinNote}</Muted>}
        {hasPin !== null && <View style={{ alignSelf: 'stretch' }}><CodeBoxes value={pin} onChange={v => { void entered(v); }} label={title} secure invalid={!!error}
          // The fingerprint / Face ID prompt comes up by itself here, so no keyboard behind it; tapping the boxes brings it.
          autoFocus={!(hasPin && bio)} /></View>}
        {/* A native spinner: it keeps turning while the PIN check holds the JS thread. */}
        {busy && <ActivityIndicator color={p.green} accessibilityLabel={t.loading} />}
        {!!error && <Text accessibilityRole="alert" style={{ ...font.medium, fontSize: 14, color: p.danger, textAlign: 'center' }}>{error}</Text>}
        {hasPin && bio && (
          <Pressable onPress={() => { void tryBio(); }} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.lg, borderRadius: 24, backgroundColor: pressed ? p.line : p.greenSoft })}>
            <Icon name="shield" size={19} color={p.green} />
            <Text style={{ ...font.heavy, fontSize: 15, color: p.green }}>{bio === 'face' ? t.useFaceId : t.useTouchId}</Text>
          </Pressable>
        )}
        {hasPin && <Muted style={{ textAlign: 'center', fontSize: 12.5 }}>{t.priv.pinForgot}</Muted>}
      </View>
    </Sheet>
  );
}

/** The locked chats, once open. */
/**
 * The locked chats, once unlocked: a screen of its own, as WhatsApp opens it, with the chats drawn exactly as on the chat
 * list (last message, time, unread), a back arrow, and "Lock now" to close the folder again at once.
 */
export function LockedFolder({ open, chats, onClose, onOpen, renderRow }: { open: boolean; chats: Chat[]; onClose: () => void; onOpen: (c: Chat) => void;
  /** The chat list's own row, so a locked chat looks like every other chat. */ renderRow?: (c: Chat) => ReactNode }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  return (
    // Leaving the folder (back, or the system's back) locks it again; only opening one of its chats keeps it open for that chat.
    <Modal visible={open} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { chatLock.lock(); onClose(); }}>
      <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, minHeight: 52 }}>
          <IconButton name="arrow-back" label={t.back} onPress={() => { chatLock.lock(); onClose(); }} />
          <View style={{ flex: 1 }} />
          <Pressable onPress={() => { chatLock.lock(); onClose(); }} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: space.md, borderRadius: 18, backgroundColor: p.card,
              borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, opacity: pressed ? 0.7 : 1, marginEnd: space.sm })}>
            <Icon name="lock" size={15} color={p.green} />
            <Text style={{ ...font.heavy, fontSize: 13.5, color: p.green }}>{t.priv.lockNow}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: inset.bottom + space.xl }}>
          <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: 4 }}>
            <Text accessibilityRole="header" style={{ ...font.heavy, fontSize: 32, lineHeight: 40, letterSpacing: -0.4, color: p.ink }}>{t.priv.lockedChats}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="lock" size={13} color={p.muted} />
              <Text style={{ ...font.regular, fontSize: 14, color: p.muted }}>{t.priv.lockedCount.replace('{n}', String(chats.length))}</Text>
            </View>
          </View>
          {chats.map(c => renderRow ? <View key={c.id}>{renderRow(c)}</View> : (
            <Pressable key={c.id} onPress={() => onOpen(c)} accessibilityRole="button" accessibilityLabel={c.name}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: pressed ? p.greenSoft : 'transparent' })}>
              <Avatar name={c.name} kind={c.kind} size={54} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{c.name}</Txt>
              <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
