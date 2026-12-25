import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Animated, I18nManager, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { File as FsFile, Paths } from 'expo-file-system';
import { ApiError } from './api';
import { enqueue } from './uploads';
import { getE2ee } from './e2ee';
import { preparePhoto, readQuality, saveQuality, toPlainFile, videoThumb, type Quality } from './media';
import { CropEditor, type Crop } from './CropEditor';
import { MarkupEditor, type Tool } from './MarkupEditor';
import { canTrim, trimVideo } from './videoTrim';
import { GrowIn } from './GrowIn';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEvent } from 'expo';
import { askConfirm, toast } from './feedback';
import { useLightStatusBar } from './immersive';
import { ltr, t } from './i18n';
import { Icon, type IconName } from './icons';
import { elevation, font, space, usePalette } from './theme';
import { JOINING, queueEncrypted } from './encQueue';

const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

// Isolated left-to-right: in Arabic "126 KB" otherwise came out as "KB 126".
const fmtBytes = (n: number) => ltr(n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export type Picked = { uri: string; name: string; type: string; blob?: Blob; isVideo: boolean; isFile?: boolean; size?: number; w?: number; h?: number; /** A video's length, in milliseconds. */ ms?: number };

/** A send on its way, as the chat shows it: how far it is, and the person's ways to stop or try again. */
export interface UploadState { items: Picked[]; caption: string; progress: number; failed?: boolean; cancel: () => void; retry: () => void;
  /** The sending bubble's key, kept by the upload that follows it, so the same bubble carries on and its picture is not drawn again (grey first). */ cid?: string }

/** Turn what the picker returned into what the upload needs. */
async function toPicked(a: ImagePicker.ImagePickerAsset): Promise<Picked> {
  const isVideo = a.type === 'video';
  const type = a.mimeType ?? (isVideo ? 'video/mp4' : 'image/jpeg');
  // The name follows the real type: a converted photo keeps "IMG_0111.HEIC" as its file name.
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov' } as Record<string, string>)[type] ?? (isVideo ? 'mp4' : 'jpg');
  const base = (a.fileName ?? `${isVideo ? 'video' : 'photo'}-${Date.now()}`).replace(/\.[^.]+$/, '');
  const name = `${base}.${ext}`;
  console.log('[attach] picked', type, name, a.fileSize ?? '');
  // In a browser the picker hands back a blob URL; on a phone the upload reads the file itself.
  const blob = Platform.OS === 'web' ? await (await fetch(a.uri)).blob() : undefined;
  return { uri: a.uri, name, type, blob, isVideo, w: a.width || undefined, h: a.height || undefined, size: a.fileSize || undefined, ms: a.duration || undefined };
}

export type Source = 'camera' | 'images' | 'videos' | 'files' | 'library';

/**
 * Whether this phone can take a picture. The iOS Simulator has no camera; its app storage lives
 * under the Mac's CoreSimulator folder, which a real phone's never does.
 */
export function hasCamera(): boolean {
  if (Platform.OS !== 'ios') return Platform.OS === 'android';
  try { return !Paths.document.uri.includes('/CoreSimulator/'); } catch { return true; }
}

/**
 * Open the camera or the library. Returns [] when the person cancels; throws ApiError-like
 * codes the menu turns into a message: 'denied' (permission off), 'no_camera' (a simulator).
 */
export async function pickMedia(kind: Source): Promise<Picked[]> {
  if (kind === 'camera') {
    // Checked BEFORE asking iOS: on a device without a camera, iOS's picker throws a native
    // exception ([UIImagePickerController setSourceType:]) that crashes the app outright.
    if (!hasCamera()) throw new Error('no_camera');
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('denied');
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: Platform.OS === 'android' ? 1 : 0.8, videoMaxDuration: 120 })
      .catch((e: Error) => { throw new Error(/simulator|not available|unavailable/i.test(String(e?.message)) ? 'no_camera' : String(e?.message ?? e)); });
    if (r.canceled) return [];
    return Promise.all(r.assets.map(toPicked));
  }
  if (kind === 'files') {
    // Any document (a PDF, a Word file, a spreadsheet…), up to ten, as the server allows.
    const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: '*/*' });
    if (r.canceled) return [];
    return r.assets.slice(0, 10).map(a => ({ uri: a.uri, name: a.name, type: a.mimeType ?? 'application/octet-stream', isVideo: false, isFile: true, size: a.size ?? undefined }));
  }
  // The library needs no permission on iOS 14+ (the system picker shows only what is chosen).
  const r = await ImagePicker.launchImageLibraryAsync({
    // Android: the file as it is (quality 1 only copies it). Below 1 the picker decoded and re-encoded every photo before
    // handing it over (1.4 s on the Oppo for a small one), and preparePhoto() re-draws it before sending anyway, which also
    // leaves its EXIF and GPS behind. The iPhone keeps 0.8 with "compatible" below (HEIC to JPEG).
    mediaTypes: kind === 'library' ? ['images', 'videos'] : [kind], quality: Platform.OS === 'android' ? 1 : 0.8,
    // iPhones keep photos as HEIC, which no browser shows and the server files as a document:
    // "compatible" makes iOS hand back a JPEG (and an H.264 video), smaller as well.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    // A family sends the four photos from the wedding, not one at a time.
    allowsMultipleSelection: kind !== 'videos', selectionLimit: 10,
    // Not the iPhone's system trim screen (allowsEditing): tried 3 Dec on the iOS 26 simulator, every video came back as
    // "cancelled", trimmed or not (the picker's editing session ends with an error). Until it is seen working on a real
    // iPhone it stays off, because a video that cannot be sent at all is worse than one sent untrimmed.
  });
  if (r.canceled) return [];
  return Promise.all(r.assets.map(toPicked));
}

/**
 * The photos picked in a chat, kept outside the chat screen's own state. Held there, picking a photo redrew every message
 * of the chat (0.6 s on the Oppo) before the preview could even start to open; now only the preview hears of it.
 */
export type PickedBox = { get: () => Picked[]; set: (next: Picked[] | ((cur: Picked[]) => Picked[])) => void; on: (f: () => void) => () => void };
export function pickedBox(): PickedBox {
  let items: Picked[] = [];
  const subs = new Set<() => void>();
  return {
    get: () => items,
    set: next => { items = typeof next === 'function' ? next(items) : next; subs.forEach(f => f()); },
    on: f => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
/** The preview of what is in `box`, redrawn by itself when something is picked or thrown away. */
export function PickedTray({ box, ...rest }: { box: PickedBox } & Omit<Parameters<typeof AttachTray>[0], 'items'>) {
  const items = useSyncExternalStore(box.on, box.get);
  return <AttachTray {...rest} items={items} />;
}

/**
 * What was picked, before it is sent.
 *
 * The web lets you write a caption with an attachment and the phone did not, so a photo
 * arrived with no word about what it is. Everything picked is shown first, each with its own
 * caption as on WhatsApp, and can still be thrown away.
 */
export function AttachTray(
  { circleId, items, replyTo, onClose, onSent, enc = false, onUploading, chatName, onAdd, onRemove }:
  { circleId: number; items: Picked[]; replyTo?: number; onClose: () => void; onSent: () => void; enc?: boolean; chatName?: string; onAdd?: (more: Picked[]) => void;
    /** Take one picked item out (WhatsApp: tap the chosen thumbnail, then its bin). */ onRemove?: (i: number) => void;
    /** What is on its way (shown as a sending bubble), then null when it has arrived; `failed` if it did not. */
    onUploading?: (u: UploadState | null) => void },
) {
  const inset = useSafeAreaInsets();
  // A caption per item: the box shows the caption of the one on screen.
  const [captions, setCaptions] = useState<string[]>([]);
  const [once, setOnce] = useState(false);
  // Each photo's turn (degrees) from the Rotate button, and Standard / HD for this send (the last choice is remembered).
  const [turns, setTurns] = useState<number[]>([]);
  const [crops, setCrops] = useState<Array<Crop | undefined>>([]);
  const [cropping, setCropping] = useState<number | null>(null);
  // Hide / Draw replace a photo with an edited copy (rotation and crop are burnt in first, so the editor shows it as it will go).
  const [edited, setEdited] = useState<Array<Picked | undefined>>([]);
  const [marking, setMarking] = useState<{ i: number; tool: Tool; photo: { uri: string; w: number; h: number } } | null>(null);
  const [quality, setQuality] = useState<Quality>(readQuality);
  useEffect(() => { if (!items.length) { setOnce(false); setTurns([]); setCrops([]); setEdited([]); } }, [items]);
  // A fresh tray starts with an empty caption. Clearing it on send is not enough on iOS: closing the keyboard can commit the
  // pending autocorrect text AFTER the field was emptied, and the last caption came back on the next photo.
  const wasOpen = useRef(false);
  useEffect(() => { const open = items.length > 0; if (open && !wasOpen.current) setCaptions([]); wasOpen.current = open; }, [items]);

  // What the tray shows: kept while it slides away, so the count never reads 0 as it closes.
  const [shownBase, setShownBase] = useState(items);
  useEffect(() => { if (items.length) setShownBase(items); }, [items]);
  const shownItems = shownBase.map((it, i) => edited[i] ?? it);
  async function startMarkup(i: number, tool: Tool) {
    const it = shownItems[i];
    let base = it;
    if (turns[i] || crops[i]) {
      base = await preparePhoto(it, 'original', turns[i] ?? 0, crops[i]);
      setEdited(cur => { const n = [...cur]; n[i] = base; return n; });
      setTurns(cur => { const n = [...cur]; n[i] = 0; return n; });
      setCrops(cur => { const n = [...cur]; n[i] = undefined; return n; });
    }
    if (!base.w || !base.h) return;
    setMarking({ i, tool, photo: { uri: base.uri, w: base.w, h: base.h } });
  }
  // Send closes the tray at once, like any messenger; the upload finishes in the background
  // (the photo appears through the live update) and only a failure comes back as a message.
  async function send() {
    if (!items.length) return;
    const all = items.map((it, i) => edited[i] ?? it), caps = items.map((_, i) => (once ? '' : (captions[i] ?? '').trim())), viewOnce = once, q = quality;
    const rots = turns, cuts = crops;
    Keyboard.dismiss();
    setCaptions([]);
    onClose();
    // One caption or none: everything goes as one message, as before. Two or more captions: as WhatsApp, each captioned
    // item is a message of its own with its words, and the uncaptioned ones between them go together.
    const groups: Array<{ idx: number[]; text: string }> = [];
    if (caps.filter(Boolean).length <= 1) groups.push({ idx: all.map((_, i) => i), text: caps.find(Boolean) ?? '' });
    else all.forEach((_, i) => {
      const last = groups[groups.length - 1];
      if (!caps[i] && last && !last.text) last.idx.push(i); else groups.push({ idx: [i], text: caps[i] });
    });
    // In order, one after the other, so they arrive in the order chosen; a reply quotes with the first.
    for (let g = 0; g < groups.length; g++) {
      const { idx, text } = groups[g];
      await sendGroup(idx.map(i => all[i]), idx.map(i => rots[i] ?? 0), idx.map(i => cuts[i]), text, g === 0 ? replyTo : undefined, viewOnce, q);
    }
  }
  async function sendGroup(picked: Picked[], rot: number[], cut: Array<Crop | undefined>, text: string, reply: number | undefined, viewOnce: boolean, q: Quality) {
    // Prepared once (resized, rotated, cropped): a retry sends the same files again without asking for them.
    let prepared: Promise<Awaited<ReturnType<typeof preparePhoto>>[]> | null = null;
    // One after the other: several image saves at once on the phone gave a file that read back empty (#11).
    const prepare = () => (prepared ??= (async () => { const out = []; for (let i = 0; i < picked.length; i++) out.push(await preparePhoto(picked[i], q, rot[i] ?? 0, cut[i])); return out; })());
    const attempt = async () => {
      const stop = new AbortController();
      let shown = -1;
      const upCid = `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const base = { items: picked, caption: text, cid: upCid, cancel: () => stop.abort(), retry: () => { void attempt(); } };
      // The first report always goes through: it puts the photo in the chat at once, before it is prepared (QA #4).
      const report = (f: number) => { const n = Math.floor(f * 100); if (shown < 0 || n - shown >= 2 || n === 100) { shown = n; onUploading?.({ ...base, progress: f }); } };
      report(0);
      try {
        const batch = await prepare();
        if (stop.signal.aborted) throw new ApiError('cancelled', 0);
        if (enc) {
          // An encrypted chat: each file is read and encrypted on this phone (with a preview made here), then uploaded in pieces.
          const e2ee = getE2ee();
          if (!e2ee) throw new Error('not_ready');
          const files = await Promise.all(batch.map(toPlainFile));
          const cid = newCid();
          try { await e2ee.sendMedia(circleId, files, text, { cid, replyTo: reply ?? null, viewOnce, progress: report, signal: stop.signal }); }
          catch (e) {
            // This phone is still joining the chat: the photos wait in it with a clock and go by themselves (encQueue.ts).
            if (!JOINING.has((e as { code?: string })?.code ?? '')) throw e;
            queueEncrypted({ cid, circle: circleId, body: text, replyTo: reply ?? null, mentions: [], files, viewOnce,
              shown: batch.map(x => ({ kind: x.isFile ? 'file' as const : x.isVideo ? 'video' as const : 'image' as const, uri: x.isFile ? undefined : x.uri, name: x.name, w: x.w ?? null, h: x.h ?? null })) });
          }
        } else {
          // A plain chat: into the resumable outbox (uploads.ts), which shows its own progress in the chat, survives the app
          // closing and continues after a lost connection. This placeholder goes as soon as it is queued.
          await enqueue(circleId, batch.map(x => ({ uri: x.uri, name: x.name, type: x.type, w: x.w, h: x.h, isVideo: x.isVideo, isFile: x.isFile, ms: x.ms })), { caption: text, replyTo: reply ?? null, viewOnce, cid: upCid });
        }
        onSent();
        onUploading?.(null);
      } catch (e) {
        if ((e as { code?: string })?.code === 'cancelled') { onUploading?.(null); toast(t.upl.cancelled); return; }
        console.warn('[attach] send failed', (e as Error)?.message);
        // Kept on screen with Retry and Discard: the photos are still here, nobody has to choose them again.
        onUploading?.({ ...base, progress: 0, failed: true, cancel: () => onUploading?.(null) });
      }
    };
    await attempt();
  }

  const [sel, setSel] = useState(0);
  useEffect(() => { if (sel >= shownItems.length) setSel(0); }, [shownItems.length, sel]);
  const cur = shownItems[sel] ?? shownItems[0];
  const caption = captions[sel] ?? '';
  const setCaption = (v: string) => setCaptions(c => { const n = [...c]; n[sel] = v; return n; });
  // A video's big preview is a frame taken from it: drawn straight from the video file, Android showed an empty box.
  const [frames, setFrames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!cur?.isVideo || frames[cur.uri]) return;
    let on = true;
    const uri = cur.uri;
    videoThumb(uri).then(f => { if (on && f) setFrames(x => ({ ...x, [uri]: f })); }).catch(() => {});
    return () => { on = false; };
  }, [cur?.uri, cur?.isVideo]);   // eslint-disable-line react-hooks/exhaustive-deps
  const isPhoto = (x?: Picked) => !!x && !x.isFile && !x.isVideo;
  const total = shownItems.reduce((n, x) => n + (x.size ?? 0), 0);
  const turn = turns[sel] ?? 0, turned = turn % 180 !== 0;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const canAdd = !!onAdd && shownItems.length < 10 && !shownItems.some(x => x.isFile);
  async function addMore() {
    try { const more = await pickMedia('library'); if (more.length) onAdd?.(more); }
    catch (e) { console.warn('[attach] add failed', (e as Error)?.message); }
  }
  const droid = Platform.OS === 'android';
  const barGone = useLightStatusBar(items.length > 0);
  // Android, as WhatsApp: closing after cropping, turning or drawing asks first, so the edits are not lost by a slip.
  function leave() {
    if (!droid || ![...crops, ...edited].some(Boolean) && !turns.some(Boolean)) { onClose(); return; }
    void askConfirm({ title: '', body: shownItems.length > 1 ? t.discardPhotos : t.discardPhoto, ok: t.upl.discard }).then(yes => { if (yes) onClose(); });
  }
  const tools: Array<{ icon: IconName; label: string; on?: boolean; run: () => void }> = [
    // Android, as WhatsApp: one crop-and-turn tool (the turn is on the crop screen), and drawing holds the mosaic brush too.
    { icon: droid ? 'crop-rotate' : 'crop', label: t.crop, on: !!crops[sel] || (droid && !!turn), run: () => setCropping(sel) },
    ...(droid ? [] : [{ icon: 'refresh' as IconName, label: t.rotate, on: !!turn, run: () => { setTurns(c => { const n = [...c]; n[sel] = ((n[sel] ?? 0) + 90) % 360; return n; });
      // The crop turns with the photo, as on WhatsApp (it is in the turned photo's pixels: a quarter turn clockwise takes
      // a point x,y of a photo `tall` high to tall - y, x).
      const tall = (turn % 180 !== 0 ? cur?.w : cur?.h) ?? 0;
      setCrops(c => { const n = [...c], k = n[sel]; n[sel] = k && tall ? { x: tall - (k.y + k.h), y: k.x, w: k.h, h: k.w } : undefined; return n; }); } }]),
    { icon: 'pen', label: t.draw, run: () => { void startMarkup(sel, 'draw'); } },
    { icon: 'text', label: t.photoText, run: () => { void startMarkup(sel, 'text'); } },
    ...(droid ? [] : [{ icon: 'mosaic' as IconName, label: t.hide, run: () => { void startMarkup(sel, 'hide'); } }]),
  ];

  // Trim the video shown (always from the one picked, so trimming again starts from the whole video).
  async function trimCur() {
    const i = sel, base = shownBase[i];
    if (!base?.isVideo) return;
    const r = await trimVideo(base.uri);
    if (!r) return;
    let size: number | undefined;
    try { size = new FsFile(r.uri).size || undefined; } catch { size = undefined; }
    setEdited(cur => { const n = [...cur]; n[i] = { ...base, uri: r.uri, size, type: 'video/mp4', name: base.name.replace(/\.[^.]+$/, '') + '.mp4', ms: r.ms, blob: undefined }; return n; });
  }

  const oneShot = shownItems.length === 1 && !shownItems[0].isFile;
  // The room under the bar is for the navigation bar; the keyboard covers that bar, so as it rises the room goes, and the
  // caption box sits right on the keyboard as in WhatsApp (it kept the room and floated a finger's width above it).
  const kb = useReanimatedKeyboardAnimation();
  const restPad = Math.max(inset.bottom, space.md);
  const barPad = useAnimatedStyle(() => ({ paddingBottom: interpolate(kb.progress.value, [0, 1], [restPad, space.sm]) }));
  // Android, as WhatsApp: the picture fills the screen and never moves; the tools float over its top, and the caption with the
  // send strip floats over its bottom, sitting on the navigation bar and riding up on the keyboard (glued to it every frame).
  // A sideways swipe over the picture goes to the next or the one before, following the finger (the photo viewer's way; not
  // a horizontal list, which mirrors itself on Android in Arabic).
  const slide = useRef(new Animated.Value(0)).current;
  const forward = I18nManager.isRTL ? 1 : -1;
  const go = (step: number) => {
    const next = sel + step, w = box.w || 360;
    if (next < 0 || next >= shownItems.length) { Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(); return; }
    Animated.timing(slide, { toValue: step * forward * w, duration: 150, useNativeDriver: true }).start(() => {
      setSel(next); slide.setValue(-step * forward * w);
      Animated.timing(slide, { toValue: 0, duration: 150, useNativeDriver: true }).start();
    });
  };
  const swipe = Gesture.Pan().enabled(shownItems.length > 1 && cropping === null && !marking).activeOffsetX([-15, 15]).failOffsetY([-25, 25]).runOnJS(true)
    .onUpdate(e => slide.setValue(e.translationX))
    .onEnd(e => {
      const far = Math.abs(e.translationX) > (box.w || 360) * 0.22 || Math.abs(e.velocityX) > 600;
      if (!far) { Animated.spring(slide, { toValue: 0, useNativeDriver: true }).start(); return; }
      go(Math.sign(e.translationX) === forward ? 1 : -1);
    });
  function removeAt(i: number) {
    const cut = <T,>(a: T[]) => { const n = [...a]; n.splice(i, 1); return n; };
    setTurns(cut); setCrops(cut); setEdited(cut); setCaptions(cut);
    setShownBase(cut);
    setSel(Math.max(0, Math.min(i, shownItems.length - 2)));
    onRemove?.(i);
  }
  const ride = useAnimatedStyle(() => ({ transform: [{ translateY: Math.min(0, kb.height.value + inset.bottom) }] }));
  const roundTool = droid
    ? { width: 48, height: 48, alignItems: 'center' as const, justifyContent: 'center' as const }
    : { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const };
  /** WhatsApp for Android's round dark disc behind each top tool. */
  const disc = (on?: boolean) => ({ width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: on ? '#ffffff' : 'rgba(9,14,17,0.92)' });
  return (
    <Modal visible={items.length > 0 && barGone} animationType={droid ? 'fade' : 'slide'} onRequestClose={leave} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView behavior="padding" enabled={!droid} style={{ flex: 1, backgroundColor: '#000' }}>
        {/* The way out, and what can be done to this picture. */}
        <View style={droid
          ? { position: 'absolute', top: 0, start: 0, end: 0, zIndex: 2, paddingTop: inset.top + 5, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center' }
          : { paddingTop: inset.top + 4, paddingHorizontal: space.sm, flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: inset.top + 52 }}>
          <Pressable onPress={leave} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6} style={droid ? roundTool : [roundTool, { backgroundColor: 'rgba(255,255,255,0.14)' }]}>
            {droid ? <View style={disc()}><Icon name="x" size={22} color="#fff" /></View> : <Icon name="x" size={22} color="#fff" />}
          </Pressable>
          <View style={{ flex: 1 }} />
          {shownItems.some(isPhoto) && (
            <Pressable onPress={() => { const q: Quality = quality === 'original' ? 'standard' : 'original'; setQuality(q); saveQuality(q); toast(q === 'original' ? t.qualityHd : t.qualityStandard); }}
              accessibilityRole="switch" accessibilityState={{ checked: quality === 'original' }} accessibilityLabel={`${t.uploadQuality}: ${t.qualityHd}`} style={[roundTool, !droid && quality === 'original' && { backgroundColor: '#fff' }]}>
              {droid
                ? <View style={disc(quality === 'original')}><View style={{ borderWidth: 1.6, borderColor: quality === 'original' ? '#000' : '#fff', borderRadius: 3, paddingHorizontal: 2, opacity: quality === 'original' ? 1 : 0.8 }}><Text style={{ ...font.heavy, fontSize: 10, lineHeight: 13, color: quality === 'original' ? '#000' : '#fff' }}>HD</Text></View></View>
                : <Text style={{ ...font.heavy, fontSize: 15, color: quality === 'original' ? '#000' : '#fff' }}>HD</Text>}
            </Pressable>
          )}
          {/* A video: trim it first, as WhatsApp's video editor (TAM-12). */}
          {!!cur?.isVideo && canTrim() && (
            <Pressable onPress={() => { void trimCur(); }} accessibilityRole="button" accessibilityLabel={t.trimVideo} accessibilityState={{ selected: !!edited[sel] }}
              style={({ pressed }) => [roundTool, !droid && (pressed || !!edited[sel]) && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              {({ pressed }) => droid
                ? <View style={[disc(), (pressed || !!edited[sel]) && { backgroundColor: '#2c3439' }]}><Icon name="scissors" size={21} color={edited[sel] ? '#21c063' : '#fff'} /></View>
                : <Icon name="scissors" size={23} color="#fff" />}
            </Pressable>
          )}
          {isPhoto(cur) && !!cur?.w && !!cur.h && tools.map(x => (
            <Pressable key={x.icon} onPress={x.run} accessibilityRole="button" accessibilityLabel={x.label} accessibilityState={{ selected: !!x.on }} style={({ pressed }) => [roundTool, !droid && (pressed || x.on) && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              {({ pressed }) => droid
                ? <View style={[disc(), (pressed || x.on) && { backgroundColor: '#2c3439' }]}><Icon name={x.icon} size={21} color={x.on ? '#21c063' : '#fff'} /></View>
                : <Icon name={x.icon} size={23} color="#fff" />}
            </Pressable>
          ))}
        </View>

        {/* The chosen item, whole. */}
        <View onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={droid ? { position: 'absolute', top: 0, start: 0, end: 0, bottom: inset.bottom, overflow: 'hidden' } : { flex: 1, overflow: 'hidden' }}>
          <GestureDetector gesture={swipe}>
          <Animated.View style={{ flex: 1, transform: [{ translateX: slide }] }}>
          {cur?.isFile ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl }}>
              <Icon name="file" size={72} color="#fff" strokeWidth={1.2} />
              <Text numberOfLines={3} style={{ ...font.medium, fontSize: 17, color: '#fff', textAlign: 'center' }}>{cur.name}</Text>
              {!!total && <Text style={{ ...font.regular, fontSize: 14, color: 'rgba(255,255,255,0.65)' }}>{fmtBytes(total)}</Text>}
            </View>
          ) : cur && (
            cur.isVideo ? <TrayVideo key={cur.uri} item={cur} top={inset.top + 5 + 48 + 10} /> :
            crops[sel] && cur.w && cur.h && box.w ? <Cropped item={cur} crop={crops[sel]!} turn={turn} box={box} /> :
            <Image source={{ uri: cur.uri }} accessibilityLabel={cur.name} resizeMode="contain"
              style={turned && box.w
                ? { position: 'absolute', width: box.h, height: box.w, left: (box.w - box.h) / 2, top: (box.h - box.w) / 2, transform: [{ rotate: `${turn}deg` }] }
                : { width: '100%', height: '100%', transform: [{ rotate: `${turn}deg` }] }} />
          )}
          </Animated.View>
          </GestureDetector>
        </View>

        <Reanimated.View style={droid ? [{ position: 'absolute', start: 0, end: 0, bottom: inset.bottom }, ride] : undefined}>
        {/* Every item picked (tap to choose which one is shown). */}
        {shownItems.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={droid ? { flexGrow: 1, justifyContent: 'center', gap: 5, paddingHorizontal: space.sm, paddingTop: 4, paddingBottom: 8 } : { flexGrow: 1, justifyContent: 'center', gap: 4, padding: space.sm }}>
            {shownItems.map((it, i) => {
              // Android, as WhatsApp: the chosen one has a white edge and a bin over it; tapping it again takes it out.
              const bin = droid && i === sel && !!onRemove;
              return (
              <Pressable key={`${it.uri}-${i}`} onPress={() => { if (bin) removeAt(i); else setSel(i); }} accessibilityRole="button" accessibilityLabel={bin ? `${t.removePicked}: ${it.name}` : it.name} accessibilityState={{ selected: i === sel }}
                style={droid
                  ? { width: 48, height: 48, borderRadius: 4, overflow: 'hidden' }
                  : { width: 52, height: 52, borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: i === sel ? '#21c063' : 'transparent' }}>
                {it.isFile ? <View style={{ flex: 1, backgroundColor: '#242626', alignItems: 'center', justifyContent: 'center' }}><Icon name="file" size={20} color="#fff" /></View>
                  : !it.isVideo && crops[i] && it.w && it.h ? <Cropped item={it} crop={crops[i]!} turn={turns[i] ?? 0} box={{ w: 48, h: 48 }} fill />
                  : <Image source={{ uri: it.isVideo ? frames[it.uri] ?? it.uri : it.uri }} style={{ flex: 1, transform: [{ rotate: `${turns[i] ?? 0}deg` }] }} resizeMode="cover" />}
                {bin && <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }]}><Icon name="trash" size={24} color="#fff" /></View>}
                {droid && i === sel && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 4, borderWidth: 2, borderColor: '#ffffff' }]} />}
              </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Add more · the words · view once; under it who it goes to, and send. */}
        <Reanimated.View style={droid ? { gap: 8 } : [{ paddingHorizontal: space.sm, paddingTop: space.sm, gap: space.sm }, barPad]}>
          <View style={droid
            ? { flexDirection: 'row', alignItems: 'flex-end', minHeight: 48, marginHorizontal: 8, borderRadius: 24, backgroundColor: '#12181c' }
            : { flexDirection: 'row', alignItems: 'flex-end', minHeight: 46, borderRadius: 23, backgroundColor: '#242626', paddingHorizontal: 3, paddingVertical: 3 }}>
            {canAdd && <Pressable onPress={() => { void addMore(); }} accessibilityRole="button" accessibilityLabel={t.addMore} style={roundTool}><Icon name="album" size={droid ? 24 : 22} color="#fff" /></Pressable>}
            {once ? <Text style={{ flex: 1, alignSelf: 'center', paddingHorizontal: space.sm, fontSize: 16, ...font.regular, color: 'rgba(255,255,255,0.75)' }}>{t.priv.viewOnce}</Text> : (
              <TextInput value={caption} onChangeText={setCaption} placeholder={t.addCaption} placeholderTextColor="rgba(255,255,255,0.6)" selectionColor="#21c063"
                accessibilityLabel={t.addCaption} multiline maxLength={4000} autoComplete="off" textContentType="none" importantForAutofill="no"
                style={{ flex: 1, minHeight: droid ? 48 : 40, maxHeight: 110, paddingHorizontal: canAdd ? 4 : space.md, paddingTop: droid ? 12 : 9, paddingBottom: droid ? 12 : 9, fontSize: droid ? 17 : 16.5, lineHeight: 21, ...font.regular, color: '#fff', textAlignVertical: 'center' }} />
            )}
            {oneShot && <Pressable onPress={() => setOnce(v => !v)} accessibilityRole="switch" accessibilityLabel={t.priv.viewOnce} accessibilityState={{ checked: once }} style={[roundTool, !droid && once && { backgroundColor: '#21c063' }]}>
              {/* Drawn afresh when it switches: Android kept the corners square when the colour came on later. */}
              {droid ? <View key={once ? 'on' : 'off'} style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: once ? '#21c063' : 'transparent' }}><Icon name="once" size={24} color={once ? '#0a0a0a' : '#fff'} /></View>
                : <Icon name="once" size={23} color={once ? '#0a0a0a' : '#fff'} />}
            </Pressable>}
          </View>
          <View style={droid
            ? { flexDirection: 'row', alignItems: 'center', height: 64, paddingHorizontal: 8, backgroundColor: 'rgba(17,27,34,0.6)' }
            : { flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              {!!chatName && <View style={droid
                ? { alignSelf: 'flex-start', maxWidth: '90%', height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: '#20272b' }
                : { alignSelf: 'flex-start', maxWidth: '90%', height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: '#242626' }}>
                <Text numberOfLines={1} style={{ fontSize: droid ? 14 : 14.5, ...(droid ? font.regular : font.medium), color: '#fff' }}>{chatName}</Text></View>}
            </View>
            <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t.send} style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: droid ? '#1daa61' : '#21c063', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
              <Icon name={droid ? 'send-fill' : 'send'} size={droid ? 24 : 22} color={droid ? '#ffffff' : '#0a0a0a'} />
            </Pressable>
          </View>
        </Reanimated.View>
        </Reanimated.View>
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
      {marking && (
        <MarkupEditor tool={marking.tool} photo={marking.photo} onCancel={() => setMarking(null)}
          onDone={ph => { const i = marking.i; setEdited(cur => { const n = [...cur]; n[i] = { ...shownItems[i], uri: ph.uri, w: ph.w, h: ph.h, type: 'image/jpeg', name: shownItems[i].name.replace(/\.[^.]+$/, '') + '.jpg' }; return n; }); setMarking(null); }} />
      )}
      {cropping !== null && shownItems[cropping] && (
        <CropEditor uri={shownItems[cropping].uri} imgW={shownItems[cropping].w ?? 1} imgH={shownItems[cropping].h ?? 1} rotate={turns[cropping] ?? 0} start={crops[cropping]}
          onCancel={() => setCropping(null)}
          onDone={(c, r) => { setCrops(cur => { const n = [...cur]; n[cropping] = c; return n; }); setTurns(cur => { const n = [...cur]; n[cropping] = r; return n; }); setCropping(null); }} />
      )}
    </Modal>
  );
}

/** A cropped photo in the tray, as it will be sent (WhatsApp shows the crop at once, not the whole photo). The crop is in
 *  the turned photo's own pixels: the turned photo is drawn at the scale that fits the crop into the box, shifted so only
 *  the crop shows through a window of the crop's shape. */
function Cropped({ item, crop, turn, box, fill }: { item: Picked; crop: Crop; turn: number; box: { w: number; h: number }; fill?: boolean }) {
  const w = item.w ?? 1, h = item.h ?? 1, turned = turn % 180 !== 0;
  const pw = turned ? h : w, ph = turned ? w : h;
  // `fill` (a thumbnail): the crop covers the box, as a cover-sized picture would.
  const s = (fill ? Math.max : Math.min)(box.w / crop.w, box.h / crop.h);
  const win = fill ? box : { w: crop.w * s, h: crop.h * s };
  // The image before its turn, centred on where the turned photo's centre falls inside the window.
  const cx = (pw / 2 - crop.x) * s - (crop.w * s - win.w) / 2, cy = (ph / 2 - crop.y) * s - (crop.h * s - win.h) / 2;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: win.w, height: win.h, overflow: 'hidden' }}>
        <Image source={{ uri: item.uri }} accessibilityLabel={item.name}
          style={{ position: 'absolute', width: w * s, height: h * s, left: cx - (w * s) / 2, top: cy - (h * s) / 2, transform: [{ rotate: `${turn}deg` }] }} />
      </View>
    </View>
  );
}

/**
 * A picked video, as WhatsApp shows it before sending: it plays right there (tap to play or pause, a big play mark while
 * stopped), with a sound switch and its length and size in a dark tag under the tools.
 */
function TrayVideo({ item, top }: { item: Picked; top: number }) {
  const player = useVideoPlayer(item.uri, pl => { pl.loop = true; });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const [muted, setMuted] = useState(false);
  const [ms, setMs] = useState(item.ms ?? 0);
  useEffect(() => {
    if (ms) return;
    const sub = player.addListener('sourceLoad', e => { if (e.duration) setMs(Math.round(e.duration * 1000)); });
    return () => sub.remove();
  }, [player, ms]);
  const secs = Math.round(ms / 1000);
  const tag = [ms ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : '', item.size ? fmtBytes(item.size) : ''].filter(Boolean).join(' • ');
  return (
    <View style={{ flex: 1 }}>
      <Pressable onPress={() => { if (player.playing) player.pause(); else player.play(); }} accessibilityRole="button" accessibilityLabel={isPlaying ? t.pause : t.play} style={{ flex: 1 }}>
        <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="contain" nativeControls={false} />
        {!isPlaying && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={30} color="#fff" /></View>
          </View>
        )}
      </Pressable>
      <View style={{ position: 'absolute', top, start: 16, flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={() => { const m = !muted; setMuted(m); player.muted = m; }} accessibilityRole="switch" accessibilityState={{ checked: !muted }} accessibilityLabel={t.videoSound} hitSlop={6}
          style={{ height: 28, minWidth: 40, paddingHorizontal: 10, borderRadius: 14, backgroundColor: 'rgba(9,14,17,0.7)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={muted ? 'speaker-off' : 'speaker'} size={16} color="#fff" />
        </Pressable>
        {!!tag && <View style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: 'rgba(9,14,17,0.7)', justifyContent: 'center' }}>
          <Text style={{ ...font.medium, fontSize: 13, color: '#fff' }}>{ltr(tag)}</Text>
        </View>}
      </View>
    </View>
  );
}

/** Pick from one source and hand over what came back, with the same plain answers everywhere when the camera is off or missing. */
export function usePick(onPick: (items: Picked[]) => void) {
  const busy = useRef(false);
  return async (kind: Source) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const got = await pickMedia(kind);
      console.log('[attach]', kind, got.length ? `${got.length} picked` : 'cancelled');
      // iOS will not open the preview while its picker is still sliding away.
      if (got.length) setTimeout(() => onPick(got), Platform.OS === 'ios' ? 450 : 0);
    } catch (e) {
      const code = (e as Error)?.message;
      console.warn('[attach]', kind, code);
      if (code === 'denied') {
        Alert.alert(t.cameraOffTitle, t.cameraOffBody, [
          { text: t.cancel, style: 'cancel' },
          { text: t.openSettings, onPress: () => { void Linking.openSettings(); } },
        ]);
      } else Alert.alert(code === 'no_camera' ? t.noCamera : t.failed);
    } finally { busy.current = false; }
  };
}

/**
 * The choice of what to attach, in the keyboard's place under the message box, so the chat stays in view (as in
 * WhatsApp). White tiles with the icon in its own colour: round on the iPhone, rounded squares on Android.
 */
export function AttachPanel({ height, onChoose, onPoll, onLocation, onContact, floating }: { height: number; onChoose: (kind: Source) => void;
  /** Android: WhatsApp's sheet under the message box (outlined pills, four to a row); `height` is the room kept under it. */ floating?: boolean;
  /** A group: a poll is offered too. */ onPoll?: () => void; onLocation?: () => void; onContact?: () => void }) {
  const p = usePalette();
  const ios = Platform.OS !== 'android';
  const tiles: Array<[string, IconName, string, string, () => void]> = [
    ['library', 'image-fill', t.attachPhoto, '#007bfc', () => onChoose('library')],
    ['camera', 'camera', t.attachCamera, ios ? p.ink : '#ff2e74', () => onChoose('camera')],
    ...(onLocation ? [['location', 'location', t.shareLocation, ios ? '#02a698' : '#06cf9c', onLocation] as [string, IconName, string, string, () => void]] : []),
    ...(onContact ? [['contact', 'you', t.shareContact, ios ? p.muted : '#009de2', onContact] as [string, IconName, string, string, () => void]] : []),
    ['files', 'file-fill', t.attachFile, ios ? '#009de2' : '#7f66ff', () => onChoose('files')],
    ...(onPoll ? [['poll', 'chart', t.attachPoll, '#ffb938', onPoll] as [string, IconName, string, string, () => void]] : []),
  ];
  if (floating) {
    // Current WhatsApp for Android: a sheet in the keyboard's place under the message box, a grab handle on top, then the
    // choices four to a row, each a coloured mark in an outlined pill with its name under it.
    const order = ['library', 'camera', 'location', 'contact', 'files', 'poll'];
    return (
      <GrowIn>
        <View style={{ backgroundColor: p.menu, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: height }}>
          <View style={{ alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: '#8d9599', marginTop: 7, marginBottom: 15 }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 }}>
            {order.map(k => tiles.find(x => x[0] === k)).filter((x): x is typeof tiles[number] => !!x).map(([key, icon, label0, tint, go]) => {
              const label = key === 'library' ? t.attachGallery : key === 'files' ? t.attachDocument : label0;
              return (
                <Pressable key={key} onPress={go} accessibilityRole="button" accessibilityLabel={label} style={{ width: '25%', alignItems: 'center', gap: 6 }}>
                  {({ pressed }) => (<>
                    <View style={{ width: 64, height: 32, borderRadius: 16, borderWidth: 1, borderColor: p.chipLine, backgroundColor: pressed ? p.pressed : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={icon} size={22} color={tint} cut={p.menu} strokeWidth={2.1} />
                    </View>
                    <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 18, ...font.regular, color: p.muted }}>{label}</Text>
                  </>)}
                </Pressable>
              );
            })}
          </View>
        </View>
      </GrowIn>
    );
  }
  return (
    <View style={{ minHeight: height, backgroundColor: p.tray, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start', paddingTop: space.lg, paddingHorizontal: space.sm, rowGap: space.lg }}>
      {tiles.map(([key, icon, label, tint, go]) => (
        <Pressable key={key} onPress={go} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ width: '25%', alignItems: 'center', gap: 7, opacity: pressed ? 0.6 : 1 })}>
          <View style={{ width: 60, height: 60, borderRadius: ios ? 30 : 18, backgroundColor: p.composer, alignItems: 'center', justifyContent: 'center', borderWidth: ios ? 0 : StyleSheet.hairlineWidth, borderColor: p.line }}>
            <Icon name={icon} size={27} color={tint} strokeWidth={2.2} />
          </View>
          <Text numberOfLines={1} style={{ fontSize: 12.5, ...font.regular, color: p.ink }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
