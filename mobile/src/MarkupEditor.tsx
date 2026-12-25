// Hide and Draw on a photo before it is sent (the web's HideBox / MarkupPad in ImageEdit.tsx).
//  - Hide: a frame over a face or a number; "Hide what is inside" paints a coarse mosaic into the photo itself (the
//    preview then shows the real result), and it can be done again for another area.
//  - Draw: a finger draws in one of four inks; Undo, Clear all; "Add the drawing" burns it into the photo.
// Boxes and lines are fractions of the photo (core/edit.ts), so the result lands in the same place at full size.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Modal, PanResponder, Platform, Pressable, StatusBar, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import Svg, { Circle, Defs, Image as SvgImage, LinearGradient, Mask, Path, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addPoint, dragBox, INKS, PEN, type Box, type DragMode, type Stroke } from '../../core/edit';
import { applyEdits, MOSAIC, mosaicCopy } from './photoEdits';
import { PhotoText } from './PhotoText';
import { toast } from './feedback';
import { t } from './i18n';
import { Icon } from './icons';
import { font, radius, space } from './theme';

export type Tool = 'hide' | 'draw' | 'text';
type Photo = { uri: string; w: number; h: number };

export function MarkupEditor(props: { tool: Tool; photo: Photo; onDone: (p: Photo) => void; onCancel: () => void }) {
  if (props.tool === 'text') return <PhotoText photo={props.photo} onDone={props.onDone} onCancel={props.onCancel} />;
  return Platform.OS === 'android' && props.tool === 'draw' ? <DroidDraw {...props} /> : <WebMarkup {...props} />;
}

function WebMarkup({ tool, photo, onDone, onCancel }: { tool: Tool; photo: Photo; onDone: (p: Photo) => void; onCancel: () => void }) {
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
      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', borderWidth: 2, borderColor: '#1daa61' }} />
    </View>
  );

  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ position: 'absolute', top: inset.top + 10, left: space.lg, right: space.lg, alignItems: 'center', gap: 4 }}>
          <Text style={{ color: '#fff', ...font.medium, fontSize: 16 }}>{tool === 'hide' ? t.hide : t.draw}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.7)', ...font.regular, fontSize: 12, textAlign: 'center' }}>{tool === 'hide' ? t.hideHelp : t.drawHelp}</Text>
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
const btn = (primary: boolean) => ({ flex: 1, flexDirection: 'row' as const, gap: 8, minHeight: 48, borderRadius: radius.pill, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: primary ? '#1daa61' : 'rgba(255,255,255,0.16)' });
const chip = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, minHeight: 36, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.16)' };
const label = { color: '#fff', ...font.medium, fontSize: 15 };
const labelSmall = { color: '#fff', ...font.medium, fontSize: 13 };

// ---- Android: WhatsApp for Android's drawing screen ----
// The photo stays where the preview showed it. Top: "Done" in a dark pill on the start side; on the end side undo (once
// there is something to undo) and a round button in the pen's colour, with a rainbow slider under it to pick the colour.
// Bottom: three pen sizes and the mosaic brush (what it passes over becomes coarse squares, as Hide does on the iPhone).

const SIZES = [PEN * 0.5, PEN, PEN * 2] as const;
const MOSAIC_W = PEN * 7;
const SLIDER = { right: 27, top: 71, w: 10, h: 215 };

/** The slider's colour at t (0 at the top, 1 at the bottom): black to white, white to red, then once round the hues. */
export function sliderColour(t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  if (k < 0.1) { const v = (k / 0.1) * 255; return hex(v, v, v); }
  if (k < 0.24) { const f = (k - 0.1) / 0.14; return hex(255, 255 - f * 204, 255 - f * 204); }
  const hue = ((k - 0.24) / 0.76) * 360, s = 0.8;
  const c = s * 255, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = 255 - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return hex(r + m, g + m, b + m);
}
const START_T = 0.559;   // WhatsApp's starting green

/** A loose squiggle, drawn thin, medium or thick: the three pen sizes. */
function Squiggle({ width }: { width: number }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Path d="M4 9.5c1.6-2.6 3.6-3.4 4.4-2.2.9 1.4-2.6 4.6-1.4 6 1.1 1.3 3.7-2.9 5.2-1.7 1.4 1.1-2.2 4.4-1 5.7 1.1 1.2 3.3-2.1 4.5-1.2 1 .7.1 2.3-.3 3.4M15.5 7.4c.9.2 1.5.9 1.7 1.8" stroke="#fff" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/** WhatsApp's mosaic brush: a small chequerboard. */
function Checker({ size = 24 }: { size?: number }) {
  const n = 5, c = 18 / n;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {Array.from({ length: n * n }, (_, i) => [i % n, Math.floor(i / n)]).filter(([x, y]) => (x + y) % 2 === 0)
        .map(([x, y]) => <Rect key={`${x}-${y}`} x={3 + x * c} y={3 + y * c} width={c} height={c} fill="#fff" />)}
    </Svg>
  );
}

function DroidDraw({ photo, onDone, onCancel }: { photo: Photo; onDone: (p: Photo) => void; onCancel: () => void }) {
  const { width: sw, height: sh } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  // Fitted as the preview fits it: the whole width, between the top of the screen and the navigation bar.
  const area = { w: sw, h: sh - inset.bottom };
  const scale = Math.min(area.w / photo.w, area.h / photo.h);
  const shown = { w: photo.w * scale, h: photo.h * scale };
  const origin = { x: (area.w - shown.w) / 2, y: (area.h - shown.h) / 2 };

  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [live, setLive] = useState<Stroke | null>(null);
  const liveRef = useRef<Stroke | null>(null);
  const [pick, setPick] = useState(START_T);
  const [picking, setPicking] = useState(false);
  const [brush, setBrush] = useState<number>(1);   // 0..2 pen sizes, 3 the mosaic
  const ink = sliderColour(pick);
  const pen = useRef({ ink, brush }); pen.current = { ink, brush };
  const [squares, setSquares] = useState<string | null>(null);
  const hasMosaic = brush === 3 || strokes.some(s => s.colour === MOSAIC);
  useEffect(() => {
    if (!hasMosaic || squares) return;
    let on = true;
    mosaicCopy(photo.uri, shown.w * 2, shown.h * 2).then(u => { if (on) setSquares(u); }).catch(e => console.warn('[edit] squares failed', (e as Error)?.message));
    return () => { on = false; };
  }, [hasMosaic]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onCancel(); return true; });
    return () => sub.remove();
  }, [onCancel]);

  const drawPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const { locationX: x, locationY: y } = e.nativeEvent, { ink: c, brush: b } = pen.current;
      liveRef.current = addPoint({ colour: b === 3 ? MOSAIC : c, width: b === 3 ? MOSAIC_W : SIZES[b], points: [] }, x / shown.w, y / shown.h);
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
  // The rainbow: touching or dragging along it picks the colour there (and goes back to a pen from the mosaic).
  const slide = useMemo(() => {
    const at = (y: number) => { setPick(Math.max(0, Math.min(1, y / SLIDER.h))); setBrush(b => (b === 3 ? 1 : b)); };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => { setPicking(true); at(e.nativeEvent.locationY - 10); },
      onPanResponderMove: (_e, g) => at(g.moveY - (inset.top + SLIDER.top)),
      onPanResponderRelease: () => setPicking(false),
      onPanResponderTerminate: () => setPicking(false),
    });
  }, [inset.top]);

  async function done() {
    if (!strokes.length) { onCancel(); return; }
    setBusy(true);
    try {
      const out = await applyEdits(photo.uri, { hides: [], strokes }, 0.92);
      onDone(out ?? photo);
    } catch (e) { console.warn('[edit] draw failed', (e as Error)?.message); toast(t.failed); setBusy(false); }
  }

  const unit = Math.min(shown.w, shown.h);
  const line = (s: Stroke, i: number, colour = s.colour) => s.points.length === 1
    ? <Circle key={i} cx={s.points[0][0] * shown.w} cy={s.points[0][1] * shown.h} r={(s.width * unit) / 2} fill={colour} />
    : <Path key={i} d={s.points.map(([px, py], j) => `${j ? 'L' : 'M'}${px * shown.w} ${py * shown.h}`).join(' ')} stroke={colour} strokeWidth={Math.max(1, s.width * unit)} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
  const all = live ? [...strokes, live] : strokes;
  // Light inks get a dark pen on the round button, as a white pen would vanish on them.
  const light = (() => { const n = parseInt(ink.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 200; })();
  const thumbY = pick * SLIDER.h;

  return (
    <Modal visible animationType="fade" onRequestClose={onCancel} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {/* Always laid out left to right, as the other editors: the finger is not mirrored in Arabic. */}
        <View style={{ position: 'absolute', left: origin.x, top: origin.y, width: shown.w, height: shown.h, direction: 'ltr' }}>
          <Image source={{ uri: photo.uri }} style={{ width: shown.w, height: shown.h }} resizeMode="stretch" />
          <View {...drawPan.panHandlers} accessibilityLabel={t.drawArea} style={{ position: 'absolute', left: 0, top: 0, width: shown.w, height: shown.h }}>
            <Svg width={shown.w} height={shown.h} pointerEvents="none">
              {/* Lines and squares in the order they were drawn: each mosaic line shows the squared copy through itself. */}
              {all.map((s, i) => s.colour === MOSAIC
                ? (squares
                  ? <React.Fragment key={i}>
                      <Defs><Mask id={`m${i}`} maskUnits="userSpaceOnUse" x={0} y={0} width={shown.w} height={shown.h}>{line(s, i, '#ffffff')}</Mask></Defs>
                      <SvgImage href={{ uri: squares }} x={0} y={0} width={shown.w} height={shown.h} preserveAspectRatio="none" mask={`url(#m${i})`} />
                    </React.Fragment>
                  : line(s, i, 'rgba(128,128,128,0.6)'))
                : line(s, i))}
            </Svg>
          </View>
          {busy && <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' }}><ActivityIndicator color="#fff" /></View>}
        </View>

        {/* Done, on the start side. */}
        <Pressable onPress={() => { void done(); }} disabled={busy} accessibilityRole="button" hitSlop={8}
          style={({ pressed }) => ({ position: 'absolute', start: 12, top: inset.top + 16, height: 29, paddingHorizontal: 18, borderRadius: 15, justifyContent: 'center', backgroundColor: pressed ? '#1f272b' : '#090e11' })}>
          <Text style={{ color: '#fff', ...font.medium, fontSize: 14 }}>{t.done}</Text>
        </Pressable>
        {/* Undo and the pen's colour, on the end side. */}
        <View style={{ position: 'absolute', end: 12, top: inset.top + 8, flexDirection: 'row', gap: 6 }}>
          {strokes.length > 0 && (
            <Pressable onPress={() => setStrokes(s => s.slice(0, -1))} accessibilityRole="button" accessibilityLabel={t.undo} hitSlop={4}
              style={({ pressed }) => ({ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? '#1f272b' : '#090e11' })}>
              <Icon name="undo" size={20} color="#fff" />
            </Pressable>
          )}
          <View accessibilityLabel={t.inkColour} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: brush === 3 ? '#090e11' : ink }}>
            {brush === 3 ? <Checker size={22} /> : <Icon name="pen" size={20} color={light ? '#0a0a0a' : '#fff'} />}
          </View>
        </View>
        {/* The rainbow, under the pen's colour. */}
        <View {...slide.panHandlers} accessibilityRole="adjustable" accessibilityLabel={t.inkColour}
          style={{ position: 'absolute', end: SLIDER.right - 14, top: inset.top + SLIDER.top - 10, width: SLIDER.w + 28, height: SLIDER.h + 20, alignItems: 'center', justifyContent: 'center' }}>
          <View pointerEvents="none" style={{ width: SLIDER.w, height: SLIDER.h, borderRadius: SLIDER.w / 2, overflow: 'hidden' }}>
            <Svg width={SLIDER.w} height={SLIDER.h}>
              <Defs>
                <LinearGradient id="rainbow" x1="0" y1="0" x2="0" y2="1">
                  {[0, 0.1, 0.24, 0.3, 0.37, 0.43, 0.49, 0.56, 0.62, 0.68, 0.75, 0.81, 0.87, 0.94, 1].map(k => <Stop key={k} offset={k} stopColor={sliderColour(k)} />)}
                </LinearGradient>
              </Defs>
              <Rect x={0} y={0} width={SLIDER.w} height={SLIDER.h} fill="url(#rainbow)" />
            </Svg>
          </View>
          {/* While picking, the colour under the finger, bigger, beside the rainbow. */}
          {picking && <View pointerEvents="none" style={{ position: 'absolute', top: 10 + thumbY - 16, end: SLIDER.w + 28, width: 32, height: 32, borderRadius: 16, backgroundColor: ink, borderWidth: 2, borderColor: '#fff' }} />}
        </View>

        {/* The pen sizes and the mosaic brush. */}
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: inset.bottom, height: 66, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 }}>
          {[0, 1, 2, 3].map(b => (
            <View key={b} style={{ flex: 1, alignItems: 'center' }}>
              <Pressable onPress={() => setBrush(b)} accessibilityRole="radio" accessibilityState={{ checked: brush === b }} accessibilityLabel={b === 3 ? t.hide : `${t.draw} ${b + 1}`}
                style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: brush === b ? '#4f5051' : 'transparent' }}>
                {b === 3 ? <Checker /> : <Squiggle width={[1.4, 2.4, 3.6][b]} />}
              </Pressable>
            </View>
          ))}
        </View>
      </View>
    </Modal>
  );
}
