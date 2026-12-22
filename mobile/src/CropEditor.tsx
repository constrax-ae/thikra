// Cropping a photo before it is sent: the photo with a frame over it; drag inside the frame to move it, drag a corner or
// an edge to resize it. The result is a rectangle in the photo's own pixels (after any rotation), which preparePhoto()
// applies when the photo is sent.
// iPhone: the web's crop step ("Whole photo" resets, "Crop photo" keeps). Android: WhatsApp for Android's crop screen — the
// photo on a dark panel with short white handles at the corners and edges, and Cancel · turn left · Done along the bottom;
// the turn is part of the crop screen there, and Cancel undoes it too.
import { useMemo, useRef, useState } from 'react';
import { Image, Modal, PanResponder, Platform, Pressable, StatusBar, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './icons';
import { t } from './i18n';
import { font, radius, space } from './theme';

export interface Crop { x: number; y: number; w: number; h: number }
type Box = { x: number; y: number; w: number; h: number };
type Grip = 'move' | 'tl' | 'tr' | 'bl' | 'br' | 't' | 'b' | 'l' | 'r';
const MIN = 48;
const droid = Platform.OS === 'android';
const GREEN = '#21c063';

export function CropEditor({ uri, imgW, imgH, rotate, start, onDone, onCancel }:
  { uri: string; imgW: number; imgH: number; rotate: number; start?: Crop; onDone: (c: Crop | undefined, rotate: number) => void; onCancel: () => void }) {
  const { width: sw, height: sh } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [turn, setTurn] = useState(rotate);
  const turned = turn % 180 !== 0;
  const pw = turned ? imgH : imgW, ph = turned ? imgW : imgH;   // the photo as it will be sent (after the turn)
  // Where the (turned) photo sits on screen. Android: fitted into WhatsApp's dark panel, 16 from the sides and the top,
  // down to the 64-high bar of buttons.
  const panel = droid ? { x: 16, y: inset.top + 16, w: sw - 32, h: sh - inset.bottom - 64 - inset.top - 16 } : null;
  const area = panel ?? { x: space.lg, y: inset.top + 56, w: sw - space.lg * 2, h: sh - inset.top - inset.bottom - 56 - 120 };
  const scale = Math.min(area.w / pw, area.h / ph);
  const shown = { w: pw * scale, h: ph * scale };
  const origin = { x: area.x + (area.w - shown.w) / 2, y: area.y + (area.h - shown.h) / 2 };
  // The frame, kept in the photo's own pixels so a turn (which changes the scale) keeps it where it was on the photo.
  const [rect, setRect] = useState<Box>(() => start ?? { x: 0, y: 0, w: pw, h: ph });
  const box: Box = { x: rect.x * scale, y: rect.y * scale, w: rect.w * scale, h: rect.h * scale };
  const live = useRef({ box, scale, shown }); live.current = { box, scale, shown };
  const begin = useRef<Box>(box);

  const clamp = (b: Box, s: { w: number; h: number }): Box => {
    const w = Math.max(MIN, Math.min(b.w, s.w)), h = Math.max(MIN, Math.min(b.h, s.h));
    return { w, h, x: Math.max(0, Math.min(b.x, s.w - w)), y: Math.max(0, Math.min(b.y, s.h - h)) };
  };
  const put = (b: Box) => { const k = live.current.scale; setRect({ x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k }); };
  /** One responder per handle: 'move' for the inside, or the corner or edge it resizes from. */
  const make = (kind: Grip) => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { begin.current = live.current.box; },
    onPanResponderMove: (_e, g) => {
      const b = begin.current, s = live.current.shown;
      if (kind === 'move') { put(clamp({ ...b, x: b.x + g.dx, y: b.y + g.dy }, s)); return; }
      const left = kind === 'tl' || kind === 'bl' || kind === 'l', right = kind === 'tr' || kind === 'br' || kind === 'r';
      const top = kind === 'tl' || kind === 'tr' || kind === 't', bottom = kind === 'bl' || kind === 'br' || kind === 'b';
      let { x, y, w, h } = b;
      if (left) { const nx = Math.max(0, Math.min(b.x + g.dx, b.x + b.w - MIN)); w = b.w + (b.x - nx); x = nx; }
      if (right) w = Math.min(s.w - b.x, Math.max(MIN, b.w + g.dx));
      if (top) { const ny = Math.max(0, Math.min(b.y + g.dy, b.y + b.h - MIN)); h = b.h + (b.y - ny); y = ny; }
      if (bottom) h = Math.min(s.h - b.y, Math.max(MIN, b.h + g.dy));
      put({ x, y, w, h });
    },
  });
  const pans = useMemo(() => ({ move: make('move'), tl: make('tl'), tr: make('tr'), bl: make('bl'), br: make('br'), t: make('t'), b: make('b'), l: make('l'), r: make('r') }), []);   // eslint-disable-line react-hooks/exhaustive-deps
  const isWhole = rect.x < 1 && rect.y < 1 && Math.abs(rect.w - pw) < 1 && Math.abs(rect.h - ph) < 1;
  /** A quarter turn to the left, as WhatsApp's crop screen turns: the frame turns with the photo. A point x,y of a photo
   *  `pw` wide lands at y, pw - x. */
  function turnLeft() {
    setRect(r => ({ x: r.y, y: pw - (r.x + r.w), w: r.h, h: r.w }));
    setTurn(v => (v + 270) % 360);
  }
  const finish = () => onDone(isWhole ? undefined : { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }, turn);

  // iPhone: an L at each corner, astride the frame. Android: WhatsApp's 26-long, 2-thick white strokes just inside the frame
  // at the corners and the middle of each edge.
  const corner = (k: 'tl' | 'tr' | 'bl' | 'br') => (
    <View key={k} {...pans[k].panHandlers} accessibilityLabel={t.cropFrame}
      style={{ position: 'absolute', width: 44, height: 44, [k[0] === 't' ? 'top' : 'bottom']: droid ? -8 : -22, [k[1] === 'l' ? 'left' : 'right']: droid ? -8 : -22, alignItems: droid ? (k[1] === 'l' ? 'flex-start' : 'flex-end') : 'center', justifyContent: droid ? (k[0] === 't' ? 'flex-start' : 'flex-end') : 'center', padding: droid ? 9 : 0 }}>
      <View style={{ width: droid ? 26 : 22, height: droid ? 26 : 22, borderColor: '#fff', [k[0] === 't' ? 'borderTopWidth' : 'borderBottomWidth']: droid ? 2 : 4, [k[1] === 'l' ? 'borderLeftWidth' : 'borderRightWidth']: droid ? 2 : 4 }} />
    </View>
  );
  const edge = (k: 't' | 'b' | 'l' | 'r') => {
    const across = k === 't' || k === 'b';
    return (
      <View key={k} {...pans[k].panHandlers} accessibilityLabel={t.cropFrame}
        style={{ position: 'absolute',
          ...(across
            ? { left: '50%', marginLeft: -22, width: 44, height: 40, [k === 't' ? 'top' : 'bottom']: -18, alignItems: 'center', justifyContent: k === 't' ? 'flex-start' : 'flex-end' }
            : { top: '50%', marginTop: -22, height: 44, width: 40, [k === 'l' ? 'left' : 'right']: -18, justifyContent: 'center', alignItems: k === 'l' ? 'flex-start' : 'flex-end' }) }}>
        {/* 1 inside the frame, as WhatsApp draws them. */}
        <View style={{ backgroundColor: '#fff', ...(across ? { width: 26, height: 2, [k === 't' ? 'marginTop' : 'marginBottom']: 19 } : { width: 2, height: 26, [k === 'l' ? 'marginLeft' : 'marginRight']: 19 }) }} />
      </View>
    );
  };
  const dim = droid ? 'rgba(5,8,10,0.6)' : 'rgba(0,0,0,0.55)';
  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: droid ? '#0a1014' : '#000' }}>
        {droid ? (
          <>
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: inset.top, backgroundColor: '#000' }} />
            <View style={{ position: 'absolute', left: panel!.x, top: panel!.y, width: panel!.w, height: panel!.h, backgroundColor: '#05080a' }} />
          </>
        ) : <Text style={{ position: 'absolute', top: inset.top + 16, left: 0, right: 0, textAlign: 'center', color: '#fff', ...font.medium, fontSize: 16 }}>{t.crop}</Text>}
        {/* Always laid out left to right: in Arabic "left" would be mirrored while the finger's movement is not, so a corner
            dragged inwards moved only up or down. The buttons below stay in the reading direction. */}
        <View style={{ position: 'absolute', left: origin.x, top: origin.y, width: shown.w, height: shown.h, direction: 'ltr' }}>
          {/* The photo, turned the way it will be sent. */}
          <Image source={{ uri }} style={{ position: 'absolute', width: turned ? shown.h : shown.w, height: turned ? shown.w : shown.h,
            left: turned ? (shown.w - shown.h) / 2 : 0, top: turned ? (shown.h - shown.w) / 2 : 0, transform: [{ rotate: `${turn}deg` }] }} resizeMode="stretch" />
          {/* Outside the frame is dimmed. */}
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: box.y, backgroundColor: dim }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: box.y + box.h, bottom: 0, backgroundColor: dim }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, width: box.x, top: box.y, height: box.h, backgroundColor: dim }} />
          <View pointerEvents="none" style={{ position: 'absolute', left: box.x + box.w, right: 0, top: box.y, height: box.h, backgroundColor: dim }} />
          <View {...pans.move.panHandlers} accessibilityRole="adjustable" accessibilityLabel={t.cropFrame}
            style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h, borderWidth: droid ? 0.5 : 1.5, borderColor: droid ? 'rgba(255,255,255,0.45)' : '#fff' }}>
            {/* Thirds, to line things up. */}
            {[1, 2].map(i => <View key={`v${i}`} pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: `${(i * 100) / 3}%`, width: droid ? 0.5 : 1, backgroundColor: droid ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.35)' }} />)}
            {[1, 2].map(i => <View key={`h${i}`} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: `${(i * 100) / 3}%`, height: droid ? 0.5 : 1, backgroundColor: droid ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.35)' }} />)}
            {corner('tl')}{corner('tr')}{corner('bl')}{corner('br')}
            {droid && <>{edge('t')}{edge('b')}{edge('l')}{edge('r')}</>}
          </View>
        </View>
        {droid ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: inset.bottom, height: 64, paddingTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 28 }}>
            <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 20, backgroundColor: pressed ? 'rgba(255,255,255,0.08)' : 'transparent' })}>
              <Text style={{ color: GREEN, ...font.medium, fontSize: 15 }}>{t.cancel}</Text>
            </Pressable>
            <Pressable onPress={turnLeft} accessibilityRole="button" accessibilityLabel={t.rotate} hitSlop={8} style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? 'rgba(255,255,255,0.08)' : 'transparent' })}>
              <Icon name="rotate-left" size={24} color="#fff" />
            </Pressable>
            <Pressable onPress={finish} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 20, backgroundColor: pressed ? 'rgba(255,255,255,0.08)' : 'transparent' })}>
              <Text style={{ color: GREEN, ...font.medium, fontSize: 15 }}>{t.done}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: inset.bottom + space.lg, gap: space.sm }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Pressable onPress={onCancel} accessibilityRole="button" style={btn(false)}><Text style={label}>{t.cancel}</Text></Pressable>
              <Pressable onPress={() => setRect({ x: 0, y: 0, w: pw, h: ph })} disabled={isWhole} accessibilityRole="button" style={[btn(false), { opacity: isWhole ? 0.5 : 1 }]}><Text style={label}>{t.wholePhoto}</Text></Pressable>
            </View>
            <Pressable accessibilityRole="button" style={btn(true)} onPress={finish}>
              <Text style={[label, { color: '#fff' }]}>{t.applyCrop}</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  );
}
const btn = (primary: boolean) => ({ flex: 1, minHeight: 48, borderRadius: radius.pill, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: primary ? '#1f4d3f' : 'rgba(255,255,255,0.16)' });
const label = { color: '#fff', ...font.medium, fontSize: 15 };
