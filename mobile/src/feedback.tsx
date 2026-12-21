// The app's own confirm sheet and toast, the counterparts of the web's askConfirm / tellUser (web/src/confirm.tsx).
// Callable from anywhere (a handler, an async function) with one line; <FeedbackHost /> in the root layout draws them.
//
//   if (await askConfirm({ title, body, ok: t.delete, danger: true })) …
//   toast(t.copied)
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Dimensions, Easing, Keyboard, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Button, Sheet, Txt, setSheetExtras } from './ui';
import { t } from './i18n';
import { NATIVE_DRIVER, dur, elevation, font, radius, space, usePalette } from './theme';

interface Confirm { title: string; body?: string; ok: string; cancel?: string; danger?: boolean }
type Pending = Confirm & { resolve: (yes: boolean) => void };

// One host at the root, and one inside each open sheet (see setSheetExtras below). The newest is the one in front, so it answers:
// on iOS a root window cannot appear over an open sheet, and a confirm asked from inside a sheet would never show.
const confirmHosts: Array<(c: Pending) => void> = [];
const toastHosts: Array<(text: string) => void> = [];
const front = <T,>(list: T[]): T | undefined => list[list.length - 1];
const drop = <T,>(list: T[], x: T) => { const i = list.lastIndexOf(x); if (i >= 0) list.splice(i, 1); };

/** Ask before something that cannot be undone. Resolves true on the confirming button, false on cancel or dismiss. */
export function askConfirm(c: Confirm): Promise<boolean> {
  return new Promise(resolve => {
    const host = front(confirmHosts);
    if (!host) { resolve(false); return; }   // no host mounted: never act without an answer
    host({ ...c, resolve });
  });
}

/** A short note that something happened ("Copied", "Saved"). Also read out by the screen reader. */
export function toast(text: string): void {
  // Chosen a moment later, not now: a toast sent from a sheet's own button as that sheet closes ("Archived" from the chat
  // menu, "Forwarded") would otherwise go to the closing sheet's host and vanish with it. By then that host has let go.
  setTimeout(() => front(toastHosts)?.(text), 0);
  AccessibilityInfo.announceForAccessibility(text);
}

/** `active`: a sheet's own host takes work only while that sheet is open, not while it is leaving (a toast sent as a sheet closes belongs to the screen). */
export function FeedbackHost({ active = true, inSheet = false }: { active?: boolean; inSheet?: boolean }) {
  return <><ConfirmSheet active={active} /><Toast active={active} inSheet={inSheet} /></>;
}
setSheetExtras(open => <FeedbackHost active={open} inSheet />);

function ConfirmSheet({ active }: { active: boolean }) {
  const [cur, setCur] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);
  const answered = useRef(false);
  useEffect(() => {
    if (!active) return;
    const show = (c: Pending) => {
      answered.current = false;
      setCur(c); setOpen(true);
      if (c.danger) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    };
    confirmHosts.push(show);
    return () => drop(confirmHosts, show);
  }, [active]);
  // The answer is handed back once the sheet has fully gone: iOS shows one sheet at a time, so whatever the caller opens
  // next (a viewer, another sheet) would otherwise be refused while this one is still closing.
  const chosen = useRef<boolean | null>(null);
  const answer = (yes: boolean) => {
    if (!cur || answered.current) return;
    answered.current = true;
    chosen.current = yes;
    setOpen(false);
  };
  const closed = () => {
    const c = cur, yes = chosen.current ?? false;
    chosen.current = null;
    setCur(null);
    c?.resolve(yes);
  };
  // Android: WhatsApp for Android asks in a dialog in the middle of the screen, its answers as green words at the bottom
  // right (Cancel, then the action), not in a sheet from the bottom.
  const p = usePalette();
  useEffect(() => {
    if (Platform.OS !== 'android' || open || !cur) return;
    const h = setTimeout(closed, 120);   // the dialog fades out first
    return () => clearTimeout(h);
  }, [open, cur]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (Platform.OS === 'android') {
    return (
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => answer(false)} statusBarTranslucent navigationBarTranslucent>
        <Pressable onPress={() => answer(false)} accessibilityLabel={t.cancel}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
          <Pressable accessibilityRole="alert" style={[{ width: '100%', maxWidth: 400, borderRadius: 28, backgroundColor: p.menu, paddingTop: 24, paddingHorizontal: 24, paddingBottom: 12 }, elevation(p, 3)]}>
            {!!cur?.title && <Txt style={{ fontSize: 20, lineHeight: 27, ...font.regular, color: p.ink, marginBottom: cur?.body ? 14 : 20 }}>{cur.title}</Txt>}
            {!!cur?.body && <Txt style={{ fontSize: 15, lineHeight: 22, color: p.muted, marginBottom: 20 }}>{cur.body}</Txt>}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: space.xs }}>
              {[[cur?.cancel ?? t.cancel, false], [cur?.ok ?? '', true]].map(([label, yes]) => (
                <Pressable key={String(yes)} onPress={() => answer(yes as boolean)} accessibilityRole="button" accessibilityLabel={label as string}
                  style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 14, borderRadius: 22, justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
                  <Txt style={{ fontSize: 15, ...font.medium, color: yes && cur?.danger ? p.danger : p.green }}>{label as string}</Txt>
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    );
  }
  return (
    <Sheet bare open={open} onClose={() => answer(false)} onClosed={closed} title={cur?.title}>
      {!!cur?.body && <Txt color="muted" style={{ marginBottom: space.lg, lineHeight: 24 }}>{cur.body}</Txt>}
      <View style={{ gap: space.sm, paddingBottom: space.sm }}>
        <Button label={cur?.ok ?? ''} kind={cur?.danger ? 'danger' : 'primary'} onPress={() => answer(true)} />
        <Button label={cur?.cancel ?? t.cancel} kind="ghost" onPress={() => answer(false)} />
      </View>
    </Sheet>
  );
}

function Toast({ active, inSheet }: { active: boolean; inSheet: boolean }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [text, setText] = useState<string | null>(null);
  // Inside a sheet, above the keyboard when it is up: "Saved" after editing a field was drawn behind it. (A sheet's window
  // does not shrink for the keyboard; the app's own window does, so the root host needs nothing.)
  const [kb, setKb] = useState(0);
  useEffect(() => {
    if (!inSheet) return;
    // From the keyboard's top edge on the screen: its height leaves out Android's navigation bar, which the sheet's window reaches under.
    const a = Keyboard.addListener('keyboardDidShow', e => setKb(Math.max(e.endCoordinates.height, Dimensions.get('screen').height - e.endCoordinates.screenY)));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, [inSheet]);
  const v = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!active) return;
    const show = (s: string) => {
      setText(s);
      if (timer.current) clearTimeout(timer.current);
      AccessibilityInfo.isReduceMotionEnabled().then(still => {
        v.stopAnimation();
        Animated.timing(v, { toValue: 1, duration: still ? 0 : dur.quick, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE_DRIVER }).start();
        timer.current = setTimeout(() => {
          Animated.timing(v, { toValue: 0, duration: still ? 0 : dur.quick, easing: Easing.in(Easing.quad), useNativeDriver: NATIVE_DRIVER })
            .start(({ finished }) => { if (finished) setText(null); });
        }, 2200);
      }).catch(() => {});
    };
    toastHosts.push(show);
    return () => { drop(toastHosts, show); if (timer.current) clearTimeout(timer.current); };
  }, [v, active]);
  if (!text) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityLiveRegion="polite"
      style={{ position: 'absolute', left: 0, right: 0, bottom: (kb ? kb + space.md : Math.max(inset.bottom, space.md) + 72), alignItems: 'center', opacity: v,
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }}>
      <View style={[{ backgroundColor: p.ink, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: space.sm + 2, maxWidth: '86%' }, elevation(p, 2)]}>
        <Txt size="small" weight="medium" style={{ color: p.paper, textAlign: 'center' }}>{text}</Txt>
      </View>
    </Animated.View>
  );
}
