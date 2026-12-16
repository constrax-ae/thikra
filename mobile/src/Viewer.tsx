// The full-screen photo viewer, the phone's counterpart of the web's viewer: one photo at a time, a sideways swipe to the
// next or the one before (it follows the finger), pinch or double-tap to zoom (the system's own zooming scroll view), a tap to
// hide everything but the photo, a pull down to close, who sent it and when, and the chat's other photos in a strip. Photos of an encrypted chat show the decrypted original from this phone's cache.
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { useImmersive } from './immersive';
import { ActivityIndicator, Alert, Animated, FlatList, I18nManager, Image, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { mediaSource, openFile, type Attachment } from './api';
import { decryptedUri, openEncryptedFile } from './media';
import { isRtl, ltr, t, locale } from './i18n';
import { Icon, type IconName } from './icons';
import { font } from './theme';
import { toDate } from './Bubble';

const ios = Platform.OS !== 'android';

export interface ViewerItem { att: Attachment; author: string | null; createdAt: string; msgId?: number }

function Photo({ item, width, height, onZoom, onTap }: { item: ViewerItem; width: number; height: number; onZoom: (zoomed: boolean) => void; onTap: () => void }) {
  const [uri, setUri] = useState<string | null>(item.att.enc ? null : null);
  const zoom = useRef<ComponentRef<typeof ScrollView>>(null);
  const zoomed = useRef(false);
  useEffect(() => {
    let on = true;
    if (item.att.enc) decryptedUri(item.att).then(u => { if (on) setUri(u); }).catch(() => {});
    return () => { on = false; };
  }, [item.att.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const source = item.att.enc ? (uri ? { uri } : null) : mediaSource(`/api/media/${item.att.id}`);
  if (Platform.OS === 'android') return <ZoomAndroid source={source} name={item.att.name} width={width} height={height} onZoom={onZoom} onTap={onTap} />;
  // Double tap: in to 2.5×, or back out (the zooming scroll view's own scale, so pinching keeps working from there).
  // A native double-tap recogniser: the scroll view holds single touches too long for a Pressable to count two.
  const [scale, setScale] = useState(1);
  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(250).runOnJS(true)
    .onEnd(() => { setScale(zoomed.current ? 1 : 2.5); zoomed.current = !zoomed.current; onZoom(zoomed.current); });
  const tap = Gesture.Tap().maxDuration(600).runOnJS(true).onEnd((_e, ok) => { if (ok) onTap(); });
  return (
    <ScrollView ref={zoom} style={{ width, height }} contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}
      zoomScale={scale} maximumZoomScale={4} minimumZoomScale={1} alwaysBounceVertical={false} alwaysBounceHorizontal={false} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
      onScrollEndDrag={() => {}} onScroll={e => { const z = (e.nativeEvent.zoomScale ?? 1) > 1.01; if (z !== zoomed.current) { zoomed.current = z; onZoom(z); } }} scrollEventThrottle={64}>
      <GestureDetector gesture={Gesture.Exclusive(doubleTap, tap)}>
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
function ZoomAndroid({ source, name, width, height, onZoom, onTap }: { source: { uri: string } | null | ReturnType<typeof mediaSource>; name?: string | null; width: number; height: number; onZoom: (zoomed: boolean) => void; onTap: () => void }) {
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
  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(250).runOnJS(true).onEnd(() => settle(at.current.s > 1.01 ? 1 : 2.5));
  const tap = Gesture.Tap().maxDuration(600).runOnJS(true).onEnd((_e, ok) => { if (ok) onTap(); });
  return (
    <GestureDetector gesture={Gesture.Exclusive(Gesture.Simultaneous(pinch, pan), doubleTap, tap)}>
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {source
          ? <Animated.Image source={source} resizeMode="contain" accessibilityLabel={name ?? t.photo}
              style={{ width, height, transform: [{ translateX: tx }, { translateY: ty }, { scale }] }} />
          : <ActivityIndicator color="#fff" size="large" />}
      </View>
    </GestureDetector>
  );
}

/** One small picture of the strip. An encrypted photo shows the preview its sender's phone made. */
function Small({ item, on, onPress }: { item: ViewerItem; on: boolean; onPress: () => void }) {
  const enc = item.att.enc;
  const [uri, setUri] = useState<string | null>(enc?.thumb ?? null);
  useEffect(() => {
    if (!enc || enc.thumb) return;
    let live = true;
    decryptedUri(item.att).then(u => { if (live) setUri(u); }).catch(() => {});
    return () => { live = false; };
  }, [item.att.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const source = enc ? (uri ? { uri } : null) : mediaSource(`/api/media/${item.att.thumb ?? item.att.id}`);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t.photo} accessibilityState={{ selected: on }}
      style={{ width: STRIP, height: STRIP, borderRadius: 6, overflow: 'hidden', backgroundColor: '#222', borderWidth: on ? 2 : 0, borderColor: '#fff', opacity: on ? 1 : 0.65 }}>
      {source && <Image source={source} style={{ width: '100%', height: '100%' }} resizeMode="cover" />}
    </Pressable>
  );
}
const STRIP = 46, STRIP_GAP = 4;

export function Viewer({ items, start, onClose, onShowInChat, onReply, onStar, starred }: { items: ViewerItem[]; start: number; onClose: () => void; onShowInChat?: (msgId: number) => void;
  onReply?: (msgId: number) => void; onStar?: (msgId: number, on: boolean) => void; starred?: Set<number> }) {
  const { width, height } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [index, setIndex] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const [bare, setBare] = useState(false);
  const full = useImmersive(items.length > 0 && start >= 0);
  const slide = useRef(new Animated.Value(0)).current;
  const drop = useRef(new Animated.Value(0)).current;
  const strip = useRef<FlatList<ViewerItem>>(null);
  useEffect(() => setIndex(start), [start]);
  useEffect(() => { drop.setValue(0); setBare(false); }, [start, drop]);
  const cur = items[index];
  const day = cur ? toDate(cur.createdAt) : null;
  const when = day ? day.toLocaleString(locale(), { day: 'numeric', month: 'short', ...(day.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }) : '';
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
  // Pulled down, the photo comes away from the black and lets the viewer go.
  const pull = Gesture.Pan().enabled(!zoomed).activeOffsetY([-1000, 18]).failOffsetX([-20, 20]).runOnJS(true)
    .onUpdate(e => drop.setValue(Math.max(0, e.translationY)))
    .onEnd(e => {
      if (e.translationY > height * 0.16 || e.velocityY > 900) Animated.timing(drop, { toValue: height, duration: 180, useNativeDriver: true }).start(() => onClose());
      else Animated.spring(drop, { toValue: 0, useNativeDriver: true }).start();
    });
  const fade = drop.interpolate({ inputRange: [0, height * 0.6], outputRange: [1, 0], extrapolate: 'clamp' });
  const bars = !bare && !zoomed;
  useEffect(() => {
    if (items.length > 1 && index >= 0 && index < items.length) strip.current?.scrollToOffset({ offset: index * (STRIP + STRIP_GAP), animated: true });
  }, [index, items.length, bars]);
  const id = cur?.msgId;
  const isStarred = id !== undefined && !!starred?.has(id);
  const title = { color: '#fff', ...font.bold, fontSize: 16.5, textAlign: ios ? 'center' : 'auto' } as const;
  return (
    <Modal visible={full && items.length > 0 && start >= 0} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait', 'landscape']}>
      <StatusBar barStyle="light-content" hidden={bare} />
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: fade }]} />
        {/* One photo at a time, moved by a sideways swipe. Not a horizontal list: on Android in Arabic the native scroll view
            mirrors itself, and the photo shown, the one named above it and the counter came apart (and it could not scroll back). */}
        <GestureDetector gesture={Gesture.Race(swipe, pull)}>
          <Animated.View style={{ flex: 1, transform: [{ translateX: slide }, { translateY: drop }] }}>
            {cur && <Photo key={cur.att.id} item={cur} width={width} height={height} onZoom={setZoomed} onTap={() => setBare(b => !b)} />}
          </Animated.View>
        </GestureDetector>
        {/* The way back, who and when, over the picture. */}
        {bars && (
          <Animated.View style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: inset.top, paddingHorizontal: 8, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.55)', opacity: fade }}>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              {ios ? <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={28} color="#fff" strokeWidth={2} /></View> : <Icon name="arrow-back" size={24} color="#fff" />}
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={title}>{cur?.author ?? ''}</Text>
              <Text numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)', ...font.regular, fontSize: 12.5, textAlign: title.textAlign }}>{when}</Text>
            </View>
            <View style={{ minWidth: 44, alignItems: 'center' }}>
              {items.length > 1 && <Text style={{ color: 'rgba(255,255,255,0.85)', ...font.medium, fontSize: 13, fontVariant: ['tabular-nums'] }}>{ltr(`${index + 1} / ${items.length}`)}</Text>}
            </View>
          </Animated.View>
        )}
        {/* The chat's other photos, then: share (the system sheet: save it, send it to another app), reply, star, back to the message. */}
        {cur && bars && (
          <Animated.View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: Math.max(inset.bottom, 8), backgroundColor: 'rgba(0,0,0,0.55)', opacity: fade }}>
            {items.length > 1 && (
              <FlatList ref={strip} horizontal data={items} keyExtractor={x => String(x.att.id)} showsHorizontalScrollIndicator={false} style={{ paddingTop: 10 }}
                contentContainerStyle={{ gap: STRIP_GAP, paddingHorizontal: (width - STRIP) / 2 }} initialScrollIndex={Math.min(Math.max(index, 0), items.length - 1)}
                getItemLayout={(_d, i) => ({ length: STRIP + STRIP_GAP, offset: i * (STRIP + STRIP_GAP), index: i })}
                renderItem={({ item, index: i }) => <Small item={item} on={i === index} onPress={() => setIndex(i)} />} />
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 6 }}>
              <ViewerAction icon={ios ? 'upload' : 'arrow-out'} label={t.share} onPress={() => {
                const name = cur.att.name || `tamtim-${cur.att.id}.jpg`;
                (cur.att.enc ? openEncryptedFile(cur.att, name) : openFile(cur.att.id, name)).catch(() => Alert.alert(t.failed));
              }} />
              {onReply && id !== undefined && <ViewerAction icon="reply" label={t.reply} onPress={() => { onClose(); onReply(id); }} />}
              {onStar && id !== undefined && <ViewerAction icon={isStarred ? 'star-fill' : 'star'} label={isStarred ? t.unstar : t.star} onPress={() => onStar(id, !isStarred)} />}
              {onShowInChat && id !== undefined && <ViewerAction icon="chats" label={t.showInChat} onPress={() => { onClose(); onShowInChat(id); }} />}
            </View>
          </Animated.View>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

/** A plain white icon; the words are for the screen reader. */
function ViewerAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
      style={({ pressed }) => ({ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Icon name={icon} size={25} color="#fff" />
    </Pressable>
  );
}
