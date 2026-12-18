import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Paths } from 'expo-file-system';
import { ApiError } from './api';
import { enqueue } from './uploads';
import { getE2ee } from './e2ee';
import { preparePhoto, readQuality, saveQuality, toPlainFile, videoThumb, type Quality } from './media';
import { CropEditor, type Crop } from './CropEditor';
import { MarkupEditor, type Tool } from './MarkupEditor';
import { toast } from './feedback';
import { ltr, t } from './i18n';
import { Icon, type IconName } from './icons';
import { elevation, font, space, usePalette } from './theme';
import { JOINING, queueEncrypted } from './encQueue';

const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

// Isolated left-to-right: in Arabic "126 KB" otherwise came out as "KB 126".
const fmtBytes = (n: number) => ltr(n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export type Picked = { uri: string; name: string; type: string; blob?: Blob; isVideo: boolean; isFile?: boolean; size?: number; w?: number; h?: number };

/** A send on its way, as the chat shows it: how far it is, and the person's ways to stop or try again. */
export interface UploadState { items: Picked[]; caption: string; progress: number; failed?: boolean; cancel: () => void; retry: () => void }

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
  return { uri: a.uri, name, type, blob, isVideo, w: a.width || undefined, h: a.height || undefined, size: a.fileSize || undefined };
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
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: 0.8, videoMaxDuration: 120 })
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
    mediaTypes: kind === 'library' ? ['images', 'videos'] : [kind], quality: 0.8,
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
 * What was picked, before it is sent.
 *
 * The web lets you write a caption with an attachment and the phone did not, so a photo
 * arrived with no word about what it is. Everything picked is shown first, with one caption
 * for the batch, and can still be thrown away.
 */
export function AttachTray(
  { circleId, items, replyTo, onClose, onSent, enc = false, onUploading, chatName, onAdd }:
  { circleId: number; items: Picked[]; replyTo?: number; onClose: () => void; onSent: () => void; enc?: boolean; chatName?: string; onAdd?: (more: Picked[]) => void;
    /** What is on its way (shown as a sending bubble), then null when it has arrived; `failed` if it did not. */
    onUploading?: (u: UploadState | null) => void },
) {
  const inset = useSafeAreaInsets();
  const [caption, setCaption] = useState('');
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
  useEffect(() => { const open = items.length > 0; if (open && !wasOpen.current) setCaption(''); wasOpen.current = open; }, [items]);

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
    const picked = items.map((it, i) => edited[i] ?? it), text = once ? '' : caption, viewOnce = once, rot = turns, cut = crops, q = quality;
    Keyboard.dismiss();
    setCaption('');
    onClose();
    // Prepared once (resized, rotated, cropped): a retry sends the same files again without asking for them.
    let prepared: Promise<Awaited<ReturnType<typeof preparePhoto>>[]> | null = null;
    // One after the other: several image saves at once on the phone gave a file that read back empty (#11).
    const prepare = () => (prepared ??= (async () => { const out = []; for (let i = 0; i < picked.length; i++) out.push(await preparePhoto(picked[i], q, rot[i] ?? 0, cut[i])); return out; })());
    const attempt = async () => {
      const stop = new AbortController();
      let shown = -1;
      const base = { items: picked, caption: text, cancel: () => stop.abort(), retry: () => { void attempt(); } };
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
          try { await e2ee.sendMedia(circleId, files, text, { cid, replyTo: replyTo ?? null, viewOnce, progress: report, signal: stop.signal }); }
          catch (e) {
            // This phone is still joining the chat: the photos wait in it with a clock and go by themselves (encQueue.ts).
            if (!JOINING.has((e as { code?: string })?.code ?? '')) throw e;
            queueEncrypted({ cid, circle: circleId, body: text, replyTo: replyTo ?? null, mentions: [], files, viewOnce,
              shown: batch.map(x => ({ kind: x.isFile ? 'file' as const : x.isVideo ? 'video' as const : 'image' as const, uri: x.isFile ? undefined : x.uri, name: x.name, w: x.w ?? null, h: x.h ?? null })) });
          }
        } else {
          // A plain chat: into the resumable outbox (uploads.ts), which shows its own progress in the chat, survives the app
          // closing and continues after a lost connection. This placeholder goes as soon as it is queued.
          await enqueue(circleId, batch.map(x => ({ uri: x.uri, name: x.name, type: x.type, w: x.w, h: x.h, isVideo: x.isVideo, isFile: x.isFile })), { caption: text, replyTo: replyTo ?? null, viewOnce });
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
  const tools: Array<{ icon: IconName; label: string; on?: boolean; run: () => void }> = [
    { icon: 'crop', label: t.crop, on: !!crops[sel], run: () => setCropping(sel) },
    { icon: 'refresh', label: t.rotate, on: !!turn, run: () => { setTurns(c => { const n = [...c]; n[sel] = ((n[sel] ?? 0) + 90) % 360; return n; }); setCrops(c => { const n = [...c]; n[sel] = undefined; return n; }); } },
    { icon: 'pen', label: t.draw, run: () => { void startMarkup(sel, 'draw'); } },
    { icon: 'mosaic', label: t.hide, run: () => { void startMarkup(sel, 'hide'); } },
  ];

  const oneShot = shownItems.length === 1 && !shownItems[0].isFile;
  const roundTool = { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const };
  return (
    <Modal visible={items.length > 0} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: '#000' }}>
        {/* The way out, and what can be done to this picture. */}
        <View style={{ paddingTop: inset.top + 4, paddingHorizontal: space.sm, flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: inset.top + 52 }}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6} style={[roundTool, { backgroundColor: 'rgba(255,255,255,0.14)' }]}><Icon name="x" size={22} color="#fff" /></Pressable>
          <View style={{ flex: 1 }} />
          {shownItems.some(isPhoto) && (
            <Pressable onPress={() => { const q: Quality = quality === 'original' ? 'standard' : 'original'; setQuality(q); saveQuality(q); toast(q === 'original' ? t.qualityHd : t.qualityStandard); }}
              accessibilityRole="switch" accessibilityState={{ checked: quality === 'original' }} accessibilityLabel={`${t.uploadQuality}: ${t.qualityHd}`} style={[roundTool, quality === 'original' && { backgroundColor: '#fff' }]}>
              <Text style={{ ...font.heavy, fontSize: 15, color: quality === 'original' ? '#000' : '#fff' }}>HD</Text>
            </Pressable>
          )}
          {isPhoto(cur) && !!cur?.w && !!cur.h && tools.map(x => (
            <Pressable key={x.icon} onPress={x.run} accessibilityRole="button" accessibilityLabel={x.label} accessibilityState={{ selected: !!x.on }} style={({ pressed }) => [roundTool, (pressed || x.on) && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              <Icon name={x.icon} size={23} color="#fff" />
            </Pressable>
          ))}
        </View>

        {/* The chosen item, whole. */}
        <View onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={{ flex: 1, overflow: 'hidden' }}>
          {cur?.isFile ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl }}>
              <Icon name="file" size={72} color="#fff" strokeWidth={1.2} />
              <Text numberOfLines={3} style={{ ...font.medium, fontSize: 17, color: '#fff', textAlign: 'center' }}>{cur.name}</Text>
              {!!total && <Text style={{ ...font.regular, fontSize: 14, color: 'rgba(255,255,255,0.65)' }}>{fmtBytes(total)}</Text>}
            </View>
          ) : cur && (
            <Image source={{ uri: cur.isVideo ? frames[cur.uri] ?? cur.uri : cur.uri }} accessibilityLabel={cur.name} resizeMode="contain"
              style={turned && box.w
                ? { position: 'absolute', width: box.h, height: box.w, left: (box.w - box.h) / 2, top: (box.h - box.w) / 2, transform: [{ rotate: `${turn}deg` }] }
                : { width: '100%', height: '100%', transform: [{ rotate: `${turn}deg` }] }} />
          )}
          {cur?.isVideo && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
              <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={28} color="#fff" /></View>
            </View>
          )}
        </View>

        {/* Every item picked (tap to choose which one is shown). */}
        {shownItems.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 4, padding: space.sm }}>
            {shownItems.map((it, i) => (
              <Pressable key={`${it.uri}-${i}`} onPress={() => setSel(i)} accessibilityRole="button" accessibilityLabel={it.name} accessibilityState={{ selected: i === sel }}
                style={{ width: 52, height: 52, borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: i === sel ? '#21c063' : 'transparent' }}>
                {it.isFile ? <View style={{ flex: 1, backgroundColor: '#242626', alignItems: 'center', justifyContent: 'center' }}><Icon name="file" size={20} color="#fff" /></View>
                  : <Image source={{ uri: it.uri }} style={{ flex: 1, transform: [{ rotate: `${turns[i] ?? 0}deg` }] }} resizeMode="cover" />}
              </Pressable>
            ))}
          </ScrollView>
        )}

        {/* Add more · the words · view once; under it who it goes to, and send. */}
        <View style={{ paddingHorizontal: space.sm, paddingTop: space.sm, paddingBottom: Math.max(inset.bottom, space.md), gap: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', minHeight: 46, borderRadius: 23, backgroundColor: '#242626', paddingHorizontal: 3, paddingVertical: 3 }}>
            {canAdd && <Pressable onPress={() => { void addMore(); }} accessibilityRole="button" accessibilityLabel={t.addMore} style={roundTool}><Icon name="album" size={22} color="#fff" /></Pressable>}
            {once ? <Text style={{ flex: 1, alignSelf: 'center', paddingHorizontal: space.sm, fontSize: 16, ...font.regular, color: 'rgba(255,255,255,0.75)' }}>{t.priv.viewOnce}</Text> : (
              <TextInput value={caption} onChangeText={setCaption} placeholder={t.addCaption} placeholderTextColor="rgba(255,255,255,0.6)" selectionColor="#21c063"
                accessibilityLabel={t.addCaption} multiline maxLength={4000} autoComplete="off" textContentType="none" importantForAutofill="no"
                style={{ flex: 1, minHeight: 40, maxHeight: 110, paddingHorizontal: canAdd ? 4 : space.md, paddingTop: 9, paddingBottom: 9, fontSize: 16.5, lineHeight: 21, ...font.regular, color: '#fff', textAlignVertical: 'center' }} />
            )}
            {oneShot && <Pressable onPress={() => setOnce(v => !v)} accessibilityRole="switch" accessibilityLabel={t.priv.viewOnce} accessibilityState={{ checked: once }} style={[roundTool, once && { backgroundColor: '#21c063' }]}><Icon name="once" size={23} color={once ? '#0a0a0a' : '#fff'} /></Pressable>}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              {!!chatName && <View style={{ alignSelf: 'flex-start', maxWidth: '90%', height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center', backgroundColor: '#242626' }}><Text numberOfLines={1} style={{ fontSize: 14.5, ...font.medium, color: '#fff' }}>{chatName}</Text></View>}
            </View>
            <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t.send} style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: '#21c063', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
              <Icon name="send" size={22} color="#0a0a0a" />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
      {marking && (
        <MarkupEditor tool={marking.tool} photo={marking.photo} onCancel={() => setMarking(null)}
          onDone={ph => { const i = marking.i; setEdited(cur => { const n = [...cur]; n[i] = { ...shownItems[i], uri: ph.uri, w: ph.w, h: ph.h, type: 'image/jpeg', name: shownItems[i].name.replace(/\.[^.]+$/, '') + '.jpg' }; return n; }); setMarking(null); }} />
      )}
      {cropping !== null && shownItems[cropping] && (
        <CropEditor uri={shownItems[cropping].uri} imgW={shownItems[cropping].w ?? 1} imgH={shownItems[cropping].h ?? 1} rotate={turns[cropping] ?? 0} start={crops[cropping]}
          onCancel={() => setCropping(null)}
          onDone={c => { setCrops(cur => { const n = [...cur]; n[cropping] = c; return n; }); setCropping(null); }} />
      )}
    </Modal>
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
  /** Android: a rounded card floating over the chat, coloured round icons with white marks, three to a row. */ floating?: boolean;
  /** A group: a poll is offered too. */ onPoll?: () => void; onLocation?: () => void; onContact?: () => void }) {
  const p = usePalette();
  const ios = Platform.OS !== 'android';
  const tiles: Array<[string, IconName, string, string, () => void]> = [
    ['library', 'image-fill', t.attachPhoto, '#007bfc', () => onChoose('library')],
    ['camera', 'camera', t.attachCamera, ios ? p.ink : '#ff2e74', () => onChoose('camera')],
    ...(onLocation ? [['location', 'location', t.shareLocation, '#02a698', onLocation] as [string, IconName, string, string, () => void]] : []),
    ...(onContact ? [['contact', 'you', t.shareContact, ios ? p.muted : '#009de2', onContact] as [string, IconName, string, string, () => void]] : []),
    ['files', 'file-fill', t.attachFile, ios ? '#009de2' : '#7f66ff', () => onChoose('files')],
    ...(onPoll ? [['poll', 'chart', t.attachPoll, '#ffb938', onPoll] as [string, IconName, string, string, () => void]] : []),
  ];
  if (floating) {
    return (
      <View style={[{ position: 'absolute', start: 8, end: 8, bottom: 6, borderRadius: 24, backgroundColor: p.menu, flexDirection: 'row', flexWrap: 'wrap',
        paddingVertical: space.lg + 4, paddingHorizontal: space.sm, rowGap: space.lg + 4 }, elevation(p, 3)]}>
        {/* WhatsApp for Android's order: document, camera, gallery, then location, contact, poll. */}
        {['files', 'camera', 'library', 'location', 'contact', 'poll'].map(k => tiles.find(x => x[0] === k)).filter((x): x is typeof tiles[number] => !!x).map(([key, icon, label, tint, go]) => (
          <Pressable key={key} onPress={go} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ width: '33.33%', alignItems: 'center', gap: 8, opacity: pressed ? 0.7 : 1 })}>
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={icon} size={25} color="#ffffff" cut={tint} strokeWidth={2.1} />
            </View>
            <Text numberOfLines={1} style={{ fontSize: 13.5, ...font.regular, color: p.muted }}>{label}</Text>
          </Pressable>
        ))}
      </View>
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
