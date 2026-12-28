// Words on a photo before it is sent, as WhatsApp's "T" tool: type them, pick a colour and a size, drag them to their
// place; "Add the text" paints them into the photo itself (photoEdits.addText). The place and the size are fractions of
// the photo, so what was set on the small preview lands in the same place on the full photo.
import React, { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Dimensions, Image, Keyboard, Modal, PanResponder, Platform, Pressable, StatusBar, Text as RNText, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { toast } from './feedback';
import { t } from './i18n';
import { Icon } from './icons';
import { addText, TEXT_WIDTH } from './photoEdits';
import { Text } from './Text';
import { font, radius, space } from './theme';

type Photo = { uri: string; w: number; h: number };
/** White first (it reads on most photos), then WhatsApp-like inks. */
const COLOURS = ['#FFFFFF', '#111827', '#E11D48', '#F59E0B', '#22C55E', '#3B82F6'] as const;
/** The letters' height as a fraction of the photo's shorter side. */
const SIZES = [0.05, 0.075, 0.11] as const;

export function PhotoText({ photo, onDone, onCancel }: { photo: Photo; onDone: (p: Photo) => void; onCancel: () => void }) {
  const { width: sw, height: sh } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [words, setWords] = useState('');
  const [colour, setColour] = useState<string>(COLOURS[0]);
  const [size, setSize] = useState(1);
  const [at, setAt] = useState({ x: 0.5, y: 0.5 });   // the words' middle, as fractions of the photo
  const [busy, setBusy] = useState(false);
  const [kb, setKb] = useState(0);
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    // Android: this page covers the navigation bar (navigationBarTranslucent) but the keyboard's height leaves that bar out,
    // so the tools sat one bar too low, Cancel and Add behind the keys. Measured from the keyboard's top edge instead.
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', e => setKb(Platform.OS === 'android'
      ? Math.max(e.endCoordinates.height, Dimensions.get('screen').height - e.endCoordinates.screenY) : e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0));
    const tm = setTimeout(() => box.current?.focus(), 350);
    return () => { show.remove(); hide.remove(); clearTimeout(tm); };
  }, []);

  // The photo fitted between the title and the tools. The tools ride on the keyboard, and the photo shrinks into the room
  // left above them, so the words being typed are always in sight on it.
  const area = { x: space.lg, y: inset.top + 78, w: sw - space.lg * 2, h: Math.max(120, sh - inset.top - 78 - 200 - (kb || inset.bottom)) };
  const scale = Math.min(area.w / photo.w, area.h / photo.h);
  const shown = { w: photo.w * scale, h: photo.h * scale };
  const origin = { x: area.x + (area.w - shown.w) / 2, y: area.y + (area.h - shown.h) / 2 };
  const px = SIZES[size] * Math.min(shown.w, shown.h);
  const lineW = shown.w * TEXT_WIDTH;
  const [tall, setTall] = useState(0);

  const atRef = useRef(at); atRef.current = at;
  const begin = useRef(at);
  const drag = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { begin.current = atRef.current; },
    onPanResponderMove: (_e, g) => setAt({
      x: Math.min(0.95, Math.max(0.05, begin.current.x + g.dx / shown.w)),
      y: Math.min(0.95, Math.max(0.05, begin.current.y + g.dy / shown.h)),
    }),
  }), [shown.w, shown.h]);

  const ready = words.trim().length > 0;
  async function done() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const out = await addText(photo.uri, { text: words.trim(), x: at.x, y: at.y, size: SIZES[size], colour });
      if (out) onDone(out); else { toast(t.failed); setBusy(false); }
    } catch (e) { console.warn('[edit] text failed', (e as Error)?.message); toast(t.failed); setBusy(false); }
  }

  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ position: 'absolute', top: inset.top + 10, left: space.lg, right: space.lg, alignItems: 'center', gap: 4 }}>
          <Text style={{ color: '#fff', ...font.medium, fontSize: 16 }}>{t.photoText}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.7)', ...font.regular, fontSize: 12, textAlign: 'center' }}>{t.photoTextHelp}</Text>
        </View>
        {/* Laid out left to right always, as the other photo tools: the finger is not mirrored in Arabic. */}
        <Pressable onPress={Keyboard.dismiss} accessible={false} style={{ position: 'absolute', left: origin.x, top: origin.y, width: shown.w, height: shown.h, direction: 'ltr', overflow: 'hidden' }}>
          <Image source={{ uri: photo.uri }} style={{ width: shown.w, height: shown.h }} resizeMode="stretch" />
          {ready && (
            <View {...drag.panHandlers} onLayout={e => setTall(e.nativeEvent.layout.height)} accessibilityRole="adjustable" accessibilityLabel={`${t.photoText}: ${words.trim()}`}
              style={{ position: 'absolute', width: lineW, left: at.x * shown.w - lineW / 2, top: at.y * shown.h - tall / 2, opacity: tall ? 1 : 0 }}>
              {/* The phone's own bold letters, the ones painted into the photo (the app's font is not in the painter). */}
              <RNText style={{ color: colour, fontSize: px, lineHeight: Math.round(px * 1.25), fontWeight: '700', textAlign: 'center',
                textShadowColor: 'rgba(0,0,0,0.55)', textShadowRadius: px * 0.12, textShadowOffset: { width: 0, height: px * 0.04 } }}>{words.trim()}</RNText>
            </View>
          )}
          {busy && <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' }}><ActivityIndicator color="#fff" /></View>}
        </Pressable>

        <View style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: (kb ? kb : inset.bottom) + space.md, gap: space.sm }}>
          <View style={{ minHeight: 46, borderRadius: 23, backgroundColor: '#242626', paddingHorizontal: space.lg, justifyContent: 'center' }}>
            <TextInput ref={box} value={words} onChangeText={setWords} placeholder={t.photoTextType} placeholderTextColor="rgba(255,255,255,0.6)" selectionColor="#21c063"
              accessibilityLabel={t.photoTextType} multiline maxLength={200} autoComplete="off" textContentType="none" importantForAutofill="no"
              style={{ maxHeight: 88, paddingTop: 11, paddingBottom: 11, fontSize: 16.5, lineHeight: 21, ...font.regular, color: '#fff' }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <View accessibilityRole="radiogroup" accessibilityLabel={t.inkColour} style={{ flexDirection: 'row', gap: 4, flex: 1 }}>
              {COLOURS.map(c => (
                <Pressable key={c} onPress={() => setColour(c)} accessibilityRole="radio" accessibilityState={{ checked: colour === c }} accessibilityLabel={c} hitSlop={4}
                  style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colour === c ? '#fff' : 'transparent' }}>
                  <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' }} />
                </Pressable>
              ))}
            </View>
            {/* One button steps the size: small, medium, large. The letter on it grows with it. */}
            <Pressable onPress={() => setSize(s => (s + 1) % SIZES.length)} accessibilityRole="button" accessibilityLabel={t.photoTextSize} hitSlop={4}
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}>
              <RNText style={{ color: '#fff', fontWeight: '700', fontSize: [14, 18, 23][size] }}>A</RNText>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Pressable onPress={onCancel} disabled={busy} accessibilityRole="button" style={btn(false)}><Text style={label}>{t.cancel}</Text></Pressable>
            <Pressable onPress={() => { void done(); }} disabled={busy || !ready} accessibilityRole="button" style={[btn(true), { opacity: ready ? 1 : 0.5 }]}>
              <Icon name="check" size={18} color="#fff" /><Text style={label}>{t.photoTextAdd}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const btn = (primary: boolean) => ({ flex: 1, flexDirection: 'row' as const, gap: 8, minHeight: 48, borderRadius: radius.pill, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: primary ? '#1daa61' : 'rgba(255,255,255,0.16)' });
const label = { color: '#fff', ...font.medium, fontSize: 15 };
