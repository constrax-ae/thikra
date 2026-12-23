// The chat lock's screens (the web's PinGate and "Locked chats" folder, web/src/Privacy.tsx + ChatList.tsx), for a phone:
//  - LockGate: Face ID first when the phone has it (offered at once), the PIN as the way in or the fallback; the first
//    time, a 6-digit PIN is chosen (typed twice) and stays on this phone.
//  - LockedFolder: once open, the locked chats; tap one to open it; "Lock now" closes them again.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Keyboard, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mediaSource, type Chat } from './api';
import { chatLock } from './chatLock';
import { CodeBoxes } from './CodeBoxes';
import { t } from './i18n';
import { FORWARD, Icon } from './icons';
import { Avatar, IconButton, Muted, Sheet, Txt } from './ui';
import { font, space, usePalette } from './theme';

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
  // The PIN places stay on screen while the system's Face ID window is up (an empty sheet behind it looked stuck); when
  // Face ID gives way (no match, or cancelled) the keyboard comes up for them.
  const [bioBusy, setBioBusy] = useState(false);
  const [focusKey, setFocusKey] = useState(0);

  useEffect(() => {
    if (!open) { setPin(''); setFirst(null); setError(''); setBioBusy(false); return; }
    if (chatLock.isUnlocked()) { onDone(); return; }
    let gone = false;
    void (async () => {
      const [has, b] = await Promise.all([chatLock.hasPin(), chatLock.biometrics()]);
      if (gone) return;
      setHasPin(has); setBio(b);
      // Face ID straight away when there is a PIN to fall back on (the web's rule: a PIN always exists behind the lock).
      if (has && b) { setBioBusy(true); setTimeout(() => { void tryBio(); }, 450); }
    })();
    return () => { gone = true; };
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps

  // iOS gives an app no way to take its Face ID window down (Android's cancel only works there), so the sheet stays while
  // it is up: closing the sheet under it left the window alone on the chat list. A match that comes after the sheet was
  // closed anyway opens nothing.
  const openRef = useRef(open); openRef.current = open;
  async function tryBio() {
    // The keyboard goes down while the Face ID window is up (it sat behind the window and looked jammed); it comes back
    // for the PIN if Face ID gives way.
    Keyboard.dismiss();
    setBioBusy(true);
    const ok = await chatLock.withBiometrics(t.priv.lockedChats);
    setBioBusy(false);
    if (!openRef.current) { if (ok) chatLock.lock(); return; }
    if (ok) onDone(); else setFocusKey(k => k + 1);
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
        if (!(await chatLock.chooseWithOwner(v, t.priv.confirmOwner))) { setError(t.priv.confirmOwnerFailed); setFirst(null); setPin(''); return; }
        onDone();
      }
    } finally { setBusy(false); }
  }

  const title = hasPin ? t.priv.pinEnter : first === null ? t.priv.pinCreate : t.priv.pinRepeat;
  return (
    <Sheet open={open} onClose={() => { if (!bioBusy) onClose(); }}>
      <View style={{ alignItems: 'center', gap: space.md, paddingBottom: space.md }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={26} color={p.onBrand} /></View>
        <Txt size="title" weight="medium" style={{ textAlign: 'center', alignSelf: 'stretch' }}>{hasPin === null ? t.priv.lockedChats : title}</Txt>
        {hasPin === false && <Muted style={{ textAlign: 'center' }}>{otherDevice ? t.priv.pinOtherDevice : t.lockPinNote}</Muted>}
        {hasPin !== null && <View style={{ alignSelf: 'stretch' }}><CodeBoxes value={pin} onChange={v => { void entered(v); }} label={title} secure invalid={!!error} focusKey={focusKey} disabled={bioBusy}
          // The fingerprint / Face ID prompt comes up by itself here, so no keyboard behind it; tapping the boxes brings it.
          autoFocus={!(hasPin && bio)} /></View>}
        {/* A native spinner: it keeps turning while the PIN check holds the JS thread. */}
        {busy && <ActivityIndicator color={p.green} accessibilityLabel={t.loading} />}
        {!!error && <Text accessibilityRole="alert" style={{ ...font.medium, fontSize: 14, color: p.danger, textAlign: 'center' }}>{error}</Text>}
        {hasPin && bio && (
          <Pressable onPress={() => { if (!bioBusy) void tryBio(); }} accessibilityRole="button"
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

/**
 * Before a chat is locked, as WhatsApp asks: what locking does, in one sheet with a picture, and one green button.
 * Continue goes on to Face ID or the PIN (choosing the PIN the first time), then "This chat is locked".
 */
export function LockIntro({ open, onClose, onContinue, onClosed }: { open: boolean; onClose: () => void; onContinue: () => void; onClosed?: () => void }) {
  const p = usePalette();
  return (
    <Sheet open={open} onClose={onClose} onClosed={onClosed}>
      <View style={{ alignItems: 'center', gap: space.lg, paddingHorizontal: space.sm, paddingTop: space.xs }}>
        {/* In the corner, over the picture's row: it takes no height of its own. */}
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={8}
          style={({ pressed }) => ({ position: 'absolute', top: 0, end: 0, zIndex: 1, width: 32, height: 32, borderRadius: 16, backgroundColor: pressed ? p.line : p.fill, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={16} color={p.muted} />
        </Pressable>
        <LockArt />
        <Txt weight="bold" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 28, textAlign: 'center' }}>{t.lockIntroTitle}</Txt>
        <Muted style={{ fontSize: 16, lineHeight: 23, textAlign: 'center' }}>{t.lockIntroBody}</Muted>
        <Pressable onPress={onContinue} accessibilityRole="button" accessibilityLabel={t.continueWord}
          style={({ pressed }) => ({ alignSelf: 'stretch', height: 50, borderRadius: 25, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', marginTop: space.sm, opacity: pressed ? 0.85 : 1 })}>
          <Text style={{ ...font.bold, fontSize: 17, color: p.onBrand }}>{t.continueWord}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

/** The sheet's picture: a chat card inside a pale green circle, with a lock on it. */
function LockArt() {
  const p = usePalette();
  return (
    <View style={{ width: 132, height: 132, borderRadius: 66, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 84, height: 70, borderRadius: 16, backgroundColor: p.card, padding: 12, gap: 8, justifyContent: 'center' }}>
        <View style={{ height: 11, width: '78%', borderRadius: 6, backgroundColor: p.brand }} />
        <View style={{ height: 11, width: '56%', borderRadius: 6, backgroundColor: p.brand, opacity: 0.45 }} />
      </View>
      <View style={{ position: 'absolute', right: 18, bottom: 20, width: 38, height: 38, borderRadius: 19, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: p.greenSoft }}>
        <Icon name="lock" size={17} color={p.onBrand} />
      </View>
    </View>
  );
}

/**
 * Locking a chat, the whole way through: the sheet above, then Face ID / the PIN when the locked chats are not open
 * (choosing a PIN the first time), then the lock itself and "This chat is locked". `start(x)` begins it for x.
 */
export function useLockFlow<T>(lock: (x: T) => Promise<void> | void) {
  const [intro, setIntro] = useState<T | null>(null);
  const [gate, setGate] = useState<T | null>(null);
  const next = useRef<T | null>(null);
  const finish = async (x: T) => { await lock(x); Alert.alert(t.lockedDoneTitle, t.lockedDoneBody, [{ text: t.ok }]); };
  const ui = (
    <>
      <LockIntro open={intro !== null} onClose={() => setIntro(null)} onContinue={() => { next.current = intro; setIntro(null); }}
        // iOS shows the next sheet (or Face ID) only once this one has fully gone.
        onClosed={() => { const x = next.current; next.current = null; if (x === null) return; if (chatLock.isUnlocked()) void finish(x); else setGate(x); }} />
      <LockGate open={gate !== null} onClose={() => setGate(null)} onDone={() => { const x = gate; setGate(null); if (x !== null) setTimeout(() => { void finish(x); }, 350); }} />
    </>
  );
  return { start: (x: T) => setIntro(x), ui };
}

/** The locked chats, once open. */
/**
 * The locked chats, once unlocked: a screen of its own, as WhatsApp opens it, with the chats drawn exactly as on the chat
 * list (last message, time, unread), a back arrow, and "Lock now" to close the folder again at once.
 */
export function LockedFolder({ open, chats, onClose, onOpen, renderRow, children }: { open: boolean; chats: Chat[]; onClose: () => void; onOpen: (c: Chat) => void;
  /** Drawn inside the folder (a locked chat's long-press menu), so nothing of a locked chat appears over the chat list. */ children?: ReactNode;
  /** The chat list's own row, so a locked chat looks like every other chat. */ renderRow?: (c: Chat) => ReactNode }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  return (
    // Leaving the folder (back, or the system's back) locks it again; only opening one of its chats keeps it open for that chat.
    <Modal visible={open} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { chatLock.lock(); onClose(); }}>
      <View style={{ flex: 1, backgroundColor: p.paper, paddingTop: inset.top }}>
        {/* WhatsApp's bar: back, the title in the middle, and "Lock now" as the corner word. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
          <View style={{ flex: 1, alignItems: 'flex-start' }}><IconButton name="arrow-back" label={t.back} onPress={() => { chatLock.lock(); onClose(); }} /></View>
          <Text accessibilityRole="header" numberOfLines={1} style={{ ...font.bold, fontSize: 17, color: p.ink }}>{t.priv.lockedChats}</Text>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Pressable onPress={() => { chatLock.lock(); onClose(); }} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ paddingHorizontal: space.sm, opacity: pressed ? 0.5 : 1 })}>
              <Text style={{ ...font.regular, fontSize: 17, color: p.ink }}>{t.priv.lockNow}</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: inset.bottom + space.xl }}>
          {chats.map(c => renderRow ? <View key={c.id}>{renderRow(c)}</View> : (
            <Pressable key={c.id} onPress={() => onOpen(c)} accessibilityRole="button" accessibilityLabel={c.name}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: pressed ? p.pressed : 'transparent' })}>
              <Avatar name={c.name} kind={c.kind} size={54} photo={c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{c.name}</Txt>
              <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {children}
    </Modal>
  );
}
