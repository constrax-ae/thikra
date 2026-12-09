// The full-screen photo viewer, the phone's counterpart of the web's viewer: one photo at a time, a sideways swipe to the
// next or the one before (it follows the finger), pinch or double-tap to zoom (the system's own zooming scroll view), who sent it and when, and a close
// button. Photos of an encrypted chat show the decrypted original from this phone's cache.
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { useImmersive } from './immersive';
import { ActivityIndicator, Alert, Animated, I18nManager, Image, Modal, Platform, Pressable, ScrollView, StatusBar, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { mediaSource, openFile, type Attachment } from './api';
import { decryptedUri, openEncryptedFile } from './media';
import { ltr, t, locale } from './i18n';
import { Icon } from './icons';
import { font } from './theme';
import { toDate } from './Bubble';

export interface ViewerItem { att: Attachment; author: string | null; createdAt: string; msgId?: number }

function Photo({ item, width, height, onZoom }: { item: ViewerItem; width: number; height: number; onZoom: (zoomed: boolean) => void }) {
  const [uri, setUri] = useState<string | null>(item.att.enc ? null : null);
  const zoom = useRef<ComponentRef<typeof ScrollView>>(null);
  const zoomed = useRef(false);
  useEffect(() => {
    let on = true;
    if (item.att.enc) decryptedUri(item.att).then(u => { if (on) setUri(u); }).catch(() => {});
    return () => { on = false; };
  }, [item.att.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const source = item.att.enc ? (uri ? { uri } : null) : mediaSource(`/api/media/${item.att.id}`);
  if (Platform.OS === 'android') return <ZoomAndroid source={source} name={item.att.name} width={width} height={height} onZoom={onZoom} />;
  // Double tap: in to 2.5×, or back out (the zooming scroll view's own scale, so pinching keeps working from there).
  // A native double-tap recogniser: the scroll view holds single touches too long for a Pressable to count two.
  const [scale, setScale] = useState(1);
  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(300).runOnJS(true)
    .onEnd(() => { setScale(zoomed.current ? 1 : 2.5); zoomed.current = !zoomed.current; onZoom(zoomed.current); });
  return (
    <ScrollView ref={zoom} style={{ width, height }} contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}
      zoomScale={scale} maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
      onScrollEndDrag={() => {}} onScroll={e => { const z = (e.nativeEvent.zoomScale ?? 1) > 1.01; if (z !== zoomed.current) { zoomed.current = z; onZoom(z); } }} scrollEventThrottle={64}>
      <GestureDetector gesture={doubleTap}>
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
        {source
          ? <Image source={source} style={{ width, height }} resizeMode="contain" accessibilityLabel={item.att.name ?? t.photo} />
          : <ActivityIndicator color="#fff" size="large" />}
      </View>
      </GestureDetector>
    </ScrollView>
  );
}

/**
 * Zoom on Android: its scroll view has no pinch zoom (zoomScale is iOS only), so pinch, double tap and dragging the zoomed
 * photo are gestures here. Above 1× the parent's swipe is off (onZoom), so a drag moves the photo instead of changing it.
 */
function ZoomAndroid({ source, name, width, height, onZoom }: { source: { uri: string } | null | ReturnType<typeof mediaSource>; name?: string | null; width: number; height: number; onZoom: (zoomed: boolean) => void }) {
  const scale = useRef(new Animated.Value(1)).current, tx = useRef(new Animated.Value(0)).current, ty = useRef(new Animated.Value(0)).current;
  const at = useRef({ s: 1, x: 0, y: 0 });
  const [isZoomed, setIsZoomed] = useState(false);
  const clampXY = (x: number, y: number, s: number) => {
    const mx = (width * (s - 1)) / 2, my = (height * (s - 1)) / 2;
    return { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) };
  };
  const settle = (s: number, x = 0, y = 0) => {
    const c = clampXY(x, y, s);
    at.current = { s, x: c.x, y: c.y };
    setIsZoomed(s > 1.01); onZoom(s > 1.01);
    Animated.parallel([Animated.spring(scale, { toValue: s, useNativeDriver: true }), Animated.spring(tx, { toValue: c.x, useNativeDriver: true }), Animated.spring(ty, { toValue: c.y, useNativeDriver: true })]).start();
  };
  const pinch = Gesture.Pinch().runOnJS(true)
    .onUpdate(e => scale.setValue(Math.max(1, Math.min(4, at.current.s * e.scale))))
    .onEnd(e => { const s = Math.max(1, Math.min(4, at.current.s * e.scale)); settle(s < 1.05 ? 1 : s, s < 1.05 ? 0 : at.current.x, s < 1.05 ? 0 : at.current.y); });
  const pan = Gesture.Pan().enabled(isZoomed).minPointers(1).averageTouches(true).runOnJS(true)
    .onUpdate(e => { if (at.current.s <= 1.01) return; const c = clampXY(at.current.x + e.translationX, at.current.y + e.translationY, at.current.s); tx.setValue(c.x); ty.setValue(c.y); })
    .onEnd(e => { if (at.current.s > 1.01) settle(at.current.s, at.current.x + e.translationX, at.current.y + e.translationY); });
  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(300).runOnJS(true).onEnd(() => settle(at.current.s > 1.01 ? 1 : 2.5));
  return (
    <GestureDetector gesture={Gesture.Exclusive(doubleTap, Gesture.Simultaneous(pinch, pan))}>
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {source
          ? <Animated.Image source={source} resizeMode="contain" accessibilityLabel={name ?? t.photo}
              style={{ width, height, transform: [{ translateX: tx }, { translateY: ty }, { scale }] }} />
          : <ActivityIndicator color="#fff" size="large" />}
      </View>
    </GestureDetector>
  );
}

export function Viewer({ items, start, onClose, onShowInChat }: { items: ViewerItem[]; start: number; onClose: () => void; onShowInChat?: (msgId: number) => void }) {
  const { width, height } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [index, setIndex] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const full = useImmersive(items.length > 0 && start >= 0);
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => setIndex(start), [start]);
  const cur = items[index];
  const when = cur ? toDate(cur.createdAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  // Forward is towards the end of the reading line: a swipe to the left in English, to the right in Arabic.
  const forward = I18nManager.isRTL ? 1 : -1;
  const go = (step: number) => {
    const next = index + step;
    if (next < 0 || next >= items.length) { Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(); return; }
    Animated.timing(slide, { toValue: step * forward * width, duration: 160, useNativeDriver: true }).start(() => {
      setIndex(next); slide.setValue(-step * forward * width);
      Animated.timing(slide, { toValue: 0, duration: 160, useNativeDriver: true }).start();
    });
  };
  const swipe = Gesture.Pan().enabled(!zoomed && items.length > 1).activeOffsetX([-15, 15]).failOffsetY([-25, 25]).runOnJS(true)
    .onUpdate(e => slide.setValue(e.translationX))
    .onEnd(e => {
      const far = Math.abs(e.translationX) > width * 0.22 || Math.abs(e.velocityX) > 600;
      if (!far) { Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(); return; }
      go(Math.sign(e.translationX) === forward ? 1 : -1);
    });
  return (
    <Modal visible={full && items.length > 0 && start >= 0} animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait', 'landscape']}>
      <StatusBar barStyle="light-content" />
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000' }}>
        {/* One photo at a time, moved by a sideways swipe. Not a horizontal list: on Android in Arabic the native scroll view
            mirrors itself, and the photo shown, the one named above it and the counter came apart (and it could not scroll back). */}
        <GestureDetector gesture={swipe}>
          <Animated.View style={{ flex: 1, transform: [{ translateX: slide }] }}>
            {cur && <Photo key={cur.att.id} item={cur} width={width} height={height} onZoom={setZoomed} />}
          </Animated.View>
        </GestureDetector>
        {/* Who and when, and the way out, over the picture. */}
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: inset.top + 4, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.35)' }}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={10} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={24} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: '#fff', fontFamily: font.medium, fontSize: 15 }}>{cur?.author ?? ''}</Text>
            <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)', fontFamily: font.regular, fontSize: 12 }}>{when}</Text>
          </View>
          {items.length > 1 && <Text style={{ color: '#fff', fontFamily: font.medium, fontSize: 13, paddingHorizontal: 8 }}>{ltr(`${index + 1} / ${items.length}`)}</Text>}
        </View>
        {/* Share (the system sheet: save to the phone, send to another app) and back to the message in the chat. */}
        {cur && !zoomed && (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: inset.bottom + 8, paddingTop: 8, paddingHorizontal: 16,
            flexDirection: 'row', justifyContent: 'space-around', backgroundColor: 'rgba(0,0,0,0.35)' }}>
            <ViewerAction icon="arrow-out" label={t.share} onPress={() => {
              const name = cur.att.name || `tamtim-${cur.att.id}.jpg`;
              (cur.att.enc ? openEncryptedFile(cur.att, name) : openFile(cur.att.id, name)).catch(() => Alert.alert(t.failed));
            }} />
            {onShowInChat && cur.msgId !== undefined && <ViewerAction icon="chats" label={t.showInChat} onPress={() => { const id = cur.msgId!; onClose(); onShowInChat(id); }} />}
          </View>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

function ViewerAction({ icon, label, onPress }: { icon: 'arrow-out' | 'chats'; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => ({ minWidth: 88, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 2, opacity: pressed ? 0.6 : 1 })}>
      <Icon name={icon} size={22} color="#fff" />
      <Text style={{ color: '#fff', fontFamily: font.medium, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}
