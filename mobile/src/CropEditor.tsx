// Cropping a photo before it is sent, the web's crop step: the photo full screen with a frame over it; drag inside the
// frame to move it, drag a corner to resize it; "Whole photo" resets it, "Crop photo" keeps it. The result is a rectangle
// in the photo's own pixels (after any rotation), which preparePhoto() applies when the photo is sent.
import { useMemo, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Pressable, StatusBar, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from './i18n';
import { font, radius, space } from './theme';

export interface Crop { x: number; y: number; w: number; h: number }
type Box = { x: number; y: number; w: number; h: number };
const MIN = 48;

export function CropEditor({ uri, imgW, imgH, rotate, start, onDone, onCancel }:
  { uri: string; imgW: number; imgH: number; rotate: number; start?: Crop; onDone: (c: Crop | undefined) => void; onCancel: () => void }) {
  const { width: sw, height: sh } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const turned = rotate % 180 !== 0;
  const pw = turned ? imgH : imgW, ph = turned ? imgW : imgH;   // the photo as it will be sent (after the turn)
  // Where the (turned) photo sits on screen: fitted into the area between the top and the buttons.
  const area = { x: space.lg, y: inset.top + 56, w: sw - space.lg * 2, h: sh - inset.top - inset.bottom - 56 - 120 };
  const scale = Math.min(area.w / pw, area.h / ph);
  const shown = { w: pw * scale, h: ph * scale };
  const origin = { x: area.x + (area.w - shown.w) / 2, y: area.y + (area.h - shown.h) / 2 };
  const whole: Box = { x: 0, y: 0, w: shown.w, h: shown.h };
  const [box, setBox] = useState<Box>(() => (start ? { x: start.x * scale, y: start.y * scale, w: start.w * scale, h: start.h * scale } : whole));
  const boxRef = useRef(box); boxRef.current = box;
  const begin = useRef<Box>(box);

  const clamp = (b: Box): Box => {
    const w = Math.max(MIN, Math.min(b.w, shown.w)), h = Math.max(MIN, Math.min(b.h, shown.h));
    return { w, h, x: Math.max(0, Math.min(b.x, shown.w - w)), y: Math.max(0, Math.min(b.y, shown.h - h)) };
  };
  /** One responder per handle: 'move' for the inside, or the corner it resizes from. */
  const make = (kind: 'move' | 'tl' | 'tr' | 'bl' | 'br') => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { begin.current = boxRef.current; },
    onPanResponderMove: (_e, g) => {
      const b = begin.current;
      if (kind === 'move') { setBox(clamp({ ...b, x: b.x + g.dx, y: b.y + g.dy })); return; }
      const left = kind === 'tl' || kind === 'bl', top = kind === 'tl' || kind === 'tr';
      let { x, y, w, h } = b;
      if (left) { const nx = Math.max(0, Math.min(b.x + g.dx, b.x + b.w - MIN)); w = b.w + (b.x - nx); x = nx; } else w = Math.min(shown.w - b.x, Math.max(MIN, b.w + g.dx));
      if (top) { const ny = Math.max(0, Math.min(b.y + g.dy, b.y + b.h - MIN)); h = b.h + (b.y - ny); y = ny; } else h = Math.min(shown.h - b.y, Math.max(MIN, b.h + g.dy));
      setBox({ x, y, w, h });
    },
  });
  const pans = useMemo(() => ({ move: make('move'), tl: make('tl'), tr: make('tr'), bl: make('bl'), br: make('br') }), [shown.w, shown.h]);   // eslint-disable-line react-hooks/exhaustive-deps
  const isWhole = box.x < 1 && box.y < 1 && Math.abs(box.w - shown.w) < 1 && Math.abs(box.h - shown.h) < 1;

  const corner = (k: 'tl' | 'tr' | 'bl' | 'br') => (
    <View {...pans[k].panHandlers} accessibilityLabel={t.cropFrame}
      style={{ position: 'absolute', width: 44, height: 44, [k[0] === 't' ? 'top' : 'bottom']: -22, [k[1] === 'l' ? 'left' : 'right']: -22, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 22, height: 22, borderColor: '#fff', [k[0] === 't' ? 'borderTopWidth' : 'borderBottomWidth']: 4, [k[1] === 'l' ? 'borderLeftWidth' : 'borderRightWidth']: 4 }} />
    </View>
  );
  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Text style={{ position: 'absolute', top: inset.top + 16, left: 0, right: 0, textAlign: 'center', color: '#fff', ...font.medium, fontSize: 16 }}>{t.crop}</Text>
        {/* Always laid out left to right: in Arabic "left" would be mirrored while the finger's movement is not, so a corner
            dragged inwards moved only up or down. The buttons below stay in the reading direction. */}
        <View style={{ position: 'absolute', left: origin.x, top: origin.y, width: shown.w, height: shown.h, direction: 'ltr' }}>
          {/* The photo, turned the way it will be sent. */}
          <Image source={{ uri }} style={{ position: 'absolute', width: turned ? shown.h : shown.w, height: turned ? shown.w : shown.h,
            left: turned ? (shown.w - shown.h) / 2 : 0, top: turned ? (shown.h - shown.w) / 2 : 0, transform: [{ rotate: `${rotate}deg` }] }} resizeMode="stretch" />
          {/* Outside the frame is dimmed. */}
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: box.y, backgroundColor: 'rgba(0,0,0,0.55)' }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: box.y + box.h, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, width: box.x, top: box.y, height: box.h, backgroundColor: 'rgba(0,0,0,0.55)' }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: box.x + box.w, right: 0, top: box.y, height: box.h, backgroundColor: 'rgba(0,0,0,0.55)' }} />
          <View {...pans.move.panHandlers} accessibilityRole="adjustable" accessibilityLabel={t.cropFrame}
            style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h, borderWidth: 1.5, borderColor: '#fff' }}>
            {/* Thirds, to line things up. */}
            {[1, 2].map(i => <View key={`v${i}`} pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: `${(i * 100) / 3}%`, width: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />)}
            {[1, 2].map(i => <View key={`h${i}`} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: `${(i * 100) / 3}%`, height: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />)}
            {corner('tl')}{corner('tr')}{corner('bl')}{corner('br')}
          </View>
        </View>
        <View style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: inset.bottom + space.lg, gap: space.sm }}>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Pressable onPress={onCancel} accessibilityRole="button" style={btn(false)}><Text style={label}>{t.cancel}</Text></Pressable>
            <Pressable onPress={() => setBox(whole)} disabled={isWhole} accessibilityRole="button" style={[btn(false), { opacity: isWhole ? 0.5 : 1 }]}><Text style={label}>{t.wholePhoto}</Text></Pressable>
          </View>
          <Pressable accessibilityRole="button" style={btn(true)}
            onPress={() => onDone(isWhole ? undefined : { x: Math.round(box.x / scale), y: Math.round(box.y / scale), w: Math.round(box.w / scale), h: Math.round(box.h / scale) })}>
            <Text style={[label, { color: '#fff' }]}>{t.applyCrop}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
const btn = (primary: boolean) => ({ flex: 1, minHeight: 48, borderRadius: radius.pill, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: primary ? '#1f4d3f' : 'rgba(255,255,255,0.16)' });
const label = { color: '#fff', ...font.medium, fontSize: 15 };
