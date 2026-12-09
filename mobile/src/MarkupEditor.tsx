// Hide and Draw on a photo before it is sent (the web's HideBox / MarkupPad in ImageEdit.tsx).
//  - Hide: a frame over a face or a number; "Hide what is inside" paints a coarse mosaic into the photo itself (the
//    preview then shows the real result), and it can be done again for another area.
//  - Draw: a finger draws in one of four inks; Undo, Clear all; "Add the drawing" burns it into the photo.
// Boxes and lines are fractions of the photo (core/edit.ts), so the result lands in the same place at full size.
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, PanResponder, Pressable, StatusBar, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addPoint, dragBox, INKS, PEN, type Box, type DragMode, type Stroke } from '../../core/edit';
import { applyEdits } from './photoEdits';
import { toast } from './feedback';
import { t } from './i18n';
import { Icon } from './icons';
import { font, radius, space } from './theme';

export type Tool = 'hide' | 'draw';
type Photo = { uri: string; w: number; h: number };

export function MarkupEditor({ tool, photo, onDone, onCancel }: { tool: Tool; photo: Photo; onDone: (p: Photo) => void; onCancel: () => void }) {
  const { width: sw, height: sh } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [cur, setCur] = useState<Photo>(photo);
  const [busy, setBusy] = useState(false);
  const changed = cur.uri !== photo.uri;
  // The photo fitted between the title and the tools.
  const area = { x: space.lg, y: inset.top + 84, w: sw - space.lg * 2, h: sh - inset.top - inset.bottom - 84 - (tool === 'draw' ? 190 : 150) };
  const scale = Math.min(area.w / cur.w, area.h / cur.h);
  const shown = { w: cur.w * scale, h: cur.h * scale };
  const origin = { x: area.x + (area.w - shown.w) / 2, y: area.y + (area.h - shown.h) / 2 };

  // ---- hide ----
  const [box, setBox] = useState<Box>({ x: 0.3, y: 0.3, w: 0.4, h: 0.3 });
  const boxRef = useRef(box); boxRef.current = box;
  const begin = useRef(box);
  const make = (mode: DragMode) => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { begin.current = boxRef.current; },
    onPanResponderMove: (_e, g) => setBox(dragBox(begin.current, mode, g.dx / shown.w, g.dy / shown.h)),
  });
  const pans = useMemo(() => ({ move: make('move'), nw: make('nw'), ne: make('ne'), sw: make('sw'), se: make('se') }), [shown.w, shown.h]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function hideNow() {
    setBusy(true);
    try {
      const out = await applyEdits(cur.uri, { hides: [box], strokes: [] }, 0.92);
      if (out) setCur(out);
    } catch (e) { console.warn('[edit] hide failed', (e as Error)?.message); toast(t.failed); }
    finally { setBusy(false); }
  }

  // ---- draw ----
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [live, setLive] = useState<Stroke | null>(null);
  const liveRef = useRef<Stroke | null>(null);
  const [ink, setInk] = useState<string>(INKS[0]);
  const inkRef = useRef(ink); inkRef.current = ink;
  const drawPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const { locationX: x, locationY: y } = e.nativeEvent;
      liveRef.current = addPoint({ colour: inkRef.current, width: PEN, points: [] }, x / shown.w, y / shown.h);
      setLive(liveRef.current);
    },
    onPanResponderMove: e => {
      if (!liveRef.current) return;
      const { locationX: x, locationY: y } = e.nativeEvent;
      liveRef.current = addPoint(liveRef.current, x / shown.w, y / shown.h);
      setLive(liveRef.current);
    },
    onPanResponderRelease: () => { const s = liveRef.current; liveRef.current = null; setLive(null); if (s?.points.length) setStrokes(cur => [...cur, s]); },
    onPanResponderTerminate: () => { const s = liveRef.current; liveRef.current = null; setLive(null); if (s?.points.length) setStrokes(cur => [...cur, s]); },
  }), [shown.w, shown.h]);

  async function drawDone() {
    if (!strokes.length) return;
    setBusy(true);
    try {
      const out = await applyEdits(cur.uri, { hides: [], strokes }, 0.92);
      onDone(out ?? cur);
    } catch (e) { console.warn('[edit] draw failed', (e as Error)?.message); toast(t.failed); setBusy(false); }
  }

  const unit = Math.min(shown.w, shown.h);
  const strokePath = (s: Stroke, i: number) => s.points.length === 1
    ? <Circle key={i} cx={s.points[0][0] * shown.w} cy={s.points[0][1] * shown.h} r={(s.width * unit) / 2} fill={s.colour} />
    : <Path key={i} d={s.points.map(([px, py], j) => `${j ? 'L' : 'M'}${px * shown.w} ${py * shown.h}`).join(' ')} stroke={s.colour} strokeWidth={Math.max(1, s.width * unit)} strokeLinecap="round" strokeLinejoin="round" fill="none" />;

  const corner = (k: 'nw' | 'ne' | 'sw' | 'se') => (
    <View {...pans[k].panHandlers} accessibilityLabel={t.hideFrame}
      style={{ position: 'absolute', width: 44, height: 44, [k[0] === 'n' ? 'top' : 'bottom']: -22, [k[1] === 'w' ? 'left' : 'right']: -22, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', borderWidth: 2, borderColor: '#1f4d3f' }} />
    </View>
  );

  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ position: 'absolute', top: inset.top + 10, left: space.lg, right: space.lg, alignItems: 'center', gap: 4 }}>
          <Text style={{ color: '#fff', fontFamily: font.medium, fontSize: 16 }}>{tool === 'hide' ? t.hide : t.draw}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontFamily: font.regular, fontSize: 12, textAlign: 'center' }}>{tool === 'hide' ? t.hideHelp : t.drawHelp}</Text>
        </View>
        {/* Always laid out left to right (as the crop editor): in Arabic "left" is mirrored and the finger is not, so the
            frame's handles moved the wrong way, and the squares shown could sit on the mirror of what gets hidden. */}
        <View style={{ position: 'absolute', left: origin.x, top: origin.y, width: shown.w, height: shown.h, direction: 'ltr' }}>
          <Image source={{ uri: cur.uri }} style={{ width: shown.w, height: shown.h }} resizeMode="stretch" />
          {tool === 'hide' ? (
            <View {...pans.move.panHandlers} accessibilityRole="adjustable" accessibilityLabel={t.hideFrame}
              style={{ position: 'absolute', left: box.x * shown.w, top: box.y * shown.h, width: box.w * shown.w, height: box.h * shown.h,
                borderWidth: 2, borderColor: '#fff', borderStyle: 'dashed', backgroundColor: 'rgba(255,255,255,0.12)' }}>
              {corner('nw')}{corner('ne')}{corner('sw')}{corner('se')}
            </View>
          ) : (
            <View {...drawPan.panHandlers} accessibilityLabel={t.drawArea} style={{ position: 'absolute', left: 0, top: 0, width: shown.w, height: shown.h }}>
              <Svg width={shown.w} height={shown.h} pointerEvents="none">
                {strokes.map(strokePath)}
                {live && strokePath(live, -1)}
              </Svg>
            </View>
          )}
          {busy && <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' }}><ActivityIndicator color="#fff" /></View>}
        </View>

        <View style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: inset.bottom + space.lg, gap: space.sm }}>
          {tool === 'draw' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <View accessibilityRole="radiogroup" accessibilityLabel={t.inkColour} style={{ flexDirection: 'row', gap: space.sm, flex: 1 }}>
                {INKS.map(c => (
                  <Pressable key={c} onPress={() => setInk(c)} accessibilityRole="radio" accessibilityState={{ checked: ink === c }} accessibilityLabel={c} hitSlop={4}
                    style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: ink === c ? '#fff' : 'transparent' }}>
                    <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' }} />
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => setStrokes(s => s.slice(0, -1))} disabled={!strokes.length} accessibilityRole="button" accessibilityLabel={t.undo} style={[chip, { opacity: strokes.length ? 1 : 0.4 }]}>
                <Icon name="undo" size={16} color="#fff" /><Text style={labelSmall}>{t.undo}</Text>
              </Pressable>
              <Pressable onPress={() => setStrokes([])} disabled={!strokes.length} accessibilityRole="button" style={[chip, { opacity: strokes.length ? 1 : 0.4 }]}>
                <Text style={labelSmall}>{t.clearDrawing}</Text>
              </Pressable>
            </View>
          )}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Pressable onPress={onCancel} disabled={busy} accessibilityRole="button" style={btn(false)}><Text style={label}>{t.cancel}</Text></Pressable>
            {tool === 'hide'
              ? <Pressable onPress={() => onDone(cur)} disabled={busy || !changed} accessibilityRole="button" style={[btn(false), { opacity: changed ? 1 : 0.5 }]}><Text style={label}>{t.done}</Text></Pressable>
              : null}
          </View>
          {tool === 'hide'
            ? <Pressable onPress={() => { void hideNow(); }} disabled={busy} accessibilityRole="button" style={btn(true)}><Icon name="mosaic" size={18} color="#fff" /><Text style={label}>{t.applyHide}</Text></Pressable>
            : <Pressable onPress={() => { void drawDone(); }} disabled={busy || !strokes.length} accessibilityRole="button" style={[btn(true), { opacity: strokes.length ? 1 : 0.5 }]}><Icon name="check" size={18} color="#fff" /><Text style={label}>{t.applyDraw}</Text></Pressable>}
        </View>
      </View>
    </Modal>
  );
}
const btn = (primary: boolean) => ({ flex: 1, flexDirection: 'row' as const, gap: 8, minHeight: 48, borderRadius: radius.pill, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: primary ? '#1f4d3f' : 'rgba(255,255,255,0.16)' });
const chip = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, minHeight: 36, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.16)' };
const label = { color: '#fff', fontFamily: font.medium, fontSize: 15 };
const labelSmall = { color: '#fff', fontFamily: font.medium, fontSize: 13 };
