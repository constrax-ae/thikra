import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
import { iso, ltr, t } from './i18n';
import { Sheet, SheetRow } from './ui';
import { Icon, type IconName } from './icons';
import { elevation, font, radius, space, text as type, usePalette } from './theme';

// Isolated left-to-right: in Arabic "126 KB" otherwise came out as "KB 126".
const fmtBytes = (n: number) => ltr(n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// Arabic counts: two items take the dual, eleven and more the singular accusative ("2 عناصر" read wrong). English has one form.
const itemsTitle = (n: number) => {
  const forms = t as unknown as { sendItems: string; sendItemsTwo?: string; sendItemsMany?: string };
  const tpl = (n === 2 && forms.sendItemsTwo) || (n >= 11 && forms.sendItemsMany) || forms.sendItems;
  return tpl.replace('{n}', String(n));
};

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

export type Source = 'camera' | 'images' | 'videos' | 'files';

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
    mediaTypes: [kind], quality: 0.8,
    // iPhones keep photos as HEIC, which no browser shows and the server files as a document:
    // "compatible" makes iOS hand back a JPEG (and an H.264 video), smaller as well.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    // A family sends the four photos from the wedding, not one at a time.
    allowsMultipleSelection: kind === 'images', selectionLimit: 10,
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
  const p = usePalette();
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
      const report = (f: number) => { const n = Math.floor(f * 100); if (n - shown >= 2 || n === 100) { shown = n; onUploading?.({ ...base, progress: f }); } };
      report(0);
      try {
        const batch = await prepare();
        if (stop.signal.aborted) throw new ApiError('cancelled', 0);
        if (enc) {
          // An encrypted chat: each file is read and encrypted on this phone (with a preview made here), then uploaded in pieces.
          const e2ee = getE2ee();
          if (!e2ee) throw new Error('not_ready');
          const files = await Promise.all(batch.map(toPlainFile));
          await e2ee.sendMedia(circleId, files, text, { replyTo: replyTo ?? null, viewOnce, progress: report, signal: stop.signal });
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
  const title = shownItems.length > 1 ? itemsTitle(shownItems.length)
    : cur?.isFile ? t.sendFile : cur?.isVideo ? t.sendVideo : t.sendPhoto;
  const sub = [chatName ? t.sendTo.replace('{name}', iso(chatName)) : '', total ? fmtBytes(total) : ''].filter(Boolean).join(' · ');
  const turn = turns[sel] ?? 0, turned = turn % 180 !== 0;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const canAdd = !!onAdd && shownItems.length < 10 && !shownItems.some(x => x.isFile);
  async function addMore() {
    try { const more = await pickMedia('images'); if (more.length) onAdd?.(more); }
    catch (e) { console.warn('[attach] add failed', (e as Error)?.message); }
  }
  const tools: Array<{ icon: IconName; label: string; on?: boolean; run: () => void }> = [
    { icon: 'crop', label: t.crop, on: !!crops[sel], run: () => setCropping(sel) },
    { icon: 'refresh', label: t.rotate, on: !!turn, run: () => { setTurns(c => { const n = [...c]; n[sel] = ((n[sel] ?? 0) + 90) % 360; return n; }); setCrops(c => { const n = [...c]; n[sel] = undefined; return n; }); } },
    { icon: 'pen', label: t.draw, run: () => { void startMarkup(sel, 'draw'); } },
    { icon: 'mosaic', label: t.hide, run: () => { void startMarkup(sel, 'hide'); } },
  ];

  return (
    <Sheet open={items.length > 0} onClose={onClose}>
      {/* Header: what is being sent, to whom and how big; close on the right. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.md }}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontFamily: font.heavy, fontSize: 24, color: p.ink }}>{title}</Text>
          {!!sub && <Text numberOfLines={1} style={{ fontFamily: font.regular, fontSize: 15, color: p.muted, marginTop: 2 }}>{sub}</Text>}
        </View>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? p.line : p.paper, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={20} color={p.ink} />
        </Pressable>
      </View>

      {/* The chosen item, large, with the editing tools floating over its foot. */}
      {cur && (
        <View onLayout={e => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
          style={{ width: '100%', aspectRatio: 1.25, borderRadius: 28, overflow: 'hidden', backgroundColor: p.line }}>
          {cur.isFile ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, backgroundColor: p.greenSoft, padding: space.lg }}>
              <Icon name="file" size={48} color={p.green} />
              <Text numberOfLines={2} style={{ fontFamily: font.medium, fontSize: 15, color: p.ink, textAlign: 'center' }}>{cur.name}</Text>
            </View>
          ) : (
            <Image source={{ uri: cur.isVideo ? frames[cur.uri] ?? cur.uri : cur.uri }} accessibilityLabel={cur.name} resizeMode="cover"
              style={turned && box.w
                ? { position: 'absolute', width: box.h, height: box.w, left: (box.w - box.h) / 2, top: (box.h - box.w) / 2, transform: [{ rotate: `${turn}deg` }] }
                : { width: '100%', height: '100%', transform: [{ rotate: `${turn}deg` }] }} />
          )}
          {cur.isVideo && (
            <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={26} color="#fff" /></View>
            </View>
          )}
          {isPhoto(cur) && (
            <View style={{ position: 'absolute', top: 14, right: 14, paddingHorizontal: 12, height: 30, borderRadius: 15, backgroundColor: 'rgba(31,77,63,0.92)', justifyContent: 'center' }}>
              <Text style={{ fontFamily: font.heavy, fontSize: 14, color: '#fff' }}>{quality === 'original' ? 'HD' : 'SD'}</Text>
            </View>
          )}
          {isPhoto(cur) && !!cur.w && !!cur.h && (
            <View accessibilityRole="toolbar" style={{ position: 'absolute', left: 12, right: 12, bottom: 12, height: 56, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', backgroundColor: 'rgba(38,48,42,0.78)' }}>
              {tools.map(x => (
                <Pressable key={x.icon} onPress={x.run} accessibilityRole="button" accessibilityLabel={x.label} accessibilityState={{ selected: !!x.on }} hitSlop={4}
                  style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? 'rgba(255,255,255,0.16)' : 'transparent' })}>
                  <Icon name={x.icon} size={24} color={x.on ? '#f0b957' : '#fff'} />
                </Pressable>
              ))}
            </View>
          )}
        </View>
      )}

      {/* Every item picked (tap to choose which one is shown), and add more. */}
      {(shownItems.length > 1 || canAdd) && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm, paddingVertical: space.md, paddingHorizontal: 2 }}>
          {shownItems.map((it, i) => (
            <Pressable key={`${it.uri}-${i}`} onPress={() => setSel(i)} accessibilityRole="button" accessibilityLabel={it.name} accessibilityState={{ selected: i === sel }}
              style={{ width: 64, height: 64, borderRadius: 32, padding: 3, borderWidth: 2.5, borderColor: i === sel ? p.green : 'transparent' }}>
              {it.isFile
                ? <View style={{ flex: 1, borderRadius: 29, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="file" size={22} color={p.green} /></View>
                : <Image source={{ uri: it.uri }} style={{ flex: 1, borderRadius: 29, transform: [{ rotate: `${turns[i] ?? 0}deg` }] }} resizeMode="cover" />}
            </Pressable>
          ))}
          {canAdd && (
            <Pressable onPress={() => { void addMore(); }} accessibilityRole="button" accessibilityLabel={t.addMore}
              style={({ pressed }) => ({ width: 64, height: 64, borderRadius: 32, borderWidth: 1.5, borderStyle: 'dashed', borderColor: p.gold, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.paper : 'transparent' })}>
              <Icon name="plus" size={24} color={p.muted} />
            </Pressable>
          )}
        </ScrollView>
      )}
      {!(shownItems.length > 1 || canAdd) && <View style={{ height: space.md }} />}

      {/* Standard / HD (remembered) and View once, side by side. */}
      {(shownItems.some(isPhoto) || (shownItems.length === 1 && !shownItems[0].isFile)) && (
        <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.md }}>
          {shownItems.some(isPhoto) && (
            <View accessibilityRole="radiogroup" accessibilityLabel={t.uploadQuality} style={{ flex: 1, flexDirection: 'row', height: 52, padding: 4, borderRadius: 26, backgroundColor: p.paper, borderWidth: 1, borderColor: p.line }}>
              {(['standard', 'original'] as Quality[]).map(q => (
                <Pressable key={q} onPress={() => { setQuality(q); saveQuality(q); }} accessibilityRole="radio" accessibilityState={{ checked: quality === q }}
                  style={[{ flex: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }, quality === q && { backgroundColor: p.card, ...elevation(p, 1) }]}>
                  <Text style={{ fontFamily: quality === q ? font.heavy : font.medium, fontSize: 15, color: quality === q ? p.ink : p.muted }}>{q === 'standard' ? t.qualityStandard : t.qualityHd}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {shownItems.length === 1 && !shownItems[0].isFile && (
            <Pressable onPress={() => setOnce(v => !v)} accessibilityRole="switch" accessibilityState={{ checked: once }}
              style={{ flex: 1, height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, borderRadius: 26, borderWidth: 1.5,
                borderColor: once ? p.green : p.line, backgroundColor: once ? p.greenSoft : p.paper }}>
              <Icon name="once" size={20} color={once ? p.green : p.ink} />
              <Text style={{ fontFamily: once ? font.heavy : font.medium, fontSize: 15, color: once ? p.green : p.ink }}>{t.priv.viewOnce}</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Caption and the round send button. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingBottom: space.sm }}>
        {once
          ? <View style={{ flex: 1 }} />
          : <TextInput
              value={caption} onChangeText={setCaption} placeholder={t.addCaption} placeholderTextColor={p.muted}
              accessibilityLabel={t.addCaption} multiline maxLength={4000} autoComplete="off" textContentType="none" importantForAutofill="no"
              style={{ flex: 1, minHeight: 56, maxHeight: 120, borderWidth: 1, borderColor: p.line, borderRadius: 28,
                paddingHorizontal: space.lg, paddingTop: 17, paddingBottom: 17, fontSize: 16, fontFamily: font.regular, color: p.ink, backgroundColor: p.paper, textAlignVertical: 'center' }} />}
        <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t.send}
          style={({ pressed }) => [{ width: 56, height: 56, borderRadius: 28, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.94 : 1 }] }, elevation(p, 2)]}>
          <Icon name="send" size={24} color="#fff" />
        </Pressable>
      </View>
      {marking && (
        <MarkupEditor tool={marking.tool} photo={marking.photo} onCancel={() => setMarking(null)}
          onDone={ph => { const i = marking.i; setEdited(cur => { const n = [...cur]; n[i] = { ...shownItems[i], uri: ph.uri, w: ph.w, h: ph.h, type: 'image/jpeg', name: shownItems[i].name.replace(/\.[^.]+$/, '') + '.jpg' }; return n; }); setMarking(null); }} />
      )}
      {cropping !== null && shownItems[cropping] && (
        <CropEditor uri={shownItems[cropping].uri} imgW={shownItems[cropping].w ?? 1} imgH={shownItems[cropping].h ?? 1} rotate={turns[cropping] ?? 0} start={crops[cropping]}
          onCancel={() => setCropping(null)}
          onDone={c => { setCrops(cur => { const n = [...cur]; n[cropping] = c; return n; }); setCropping(null); }} />
      )}
    </Sheet>
  );
}

/**
 * The choice of what to attach, from the bottom where a thumb is.
 *
 * iOS will not present a screen while another is closing, so the picker opens over this sheet,
 * and the preview tray opens only once the sheet has fully gone (Sheet's onClosed).
 */
export function AttachMenu({ open, onClose, onPick, chatName, onPoll, onLocation, onContact }: { open: boolean; onClose: () => void; onPick: (items: Picked[]) => void; chatName?: string;
  /** A group: the menu also offers a poll (opened once this sheet has gone). */ onPoll?: () => void;
  /** Location and contact cards (each opened once this sheet has gone). */ onLocation?: () => void; onContact?: () => void }) {
  const wantPoll = useRef(false);
  const want = useRef<null | 'location' | 'contact'>(null);
  const p = usePalette();
  const busy = useRef(false);
  // What was picked waits here until this sheet has fully gone; then the preview tray may open.
  const pending = useRef<Picked[] | null>(null);
  const choose = async (kind: Source) => {
    if (busy.current) return;
    busy.current = true;
    try {
      // The picker opens ON TOP of this sheet, which stays up: iOS refuses to present anything
      // while a screen is closing, which is why closing first made the rows do nothing.
      const got = await pickMedia(kind);
      console.log('[attach]', kind, got.length ? `${got.length} picked` : 'cancelled');
      if (got.length) pending.current = got;
      onClose();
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
  const closed = () => {
    const got = pending.current; pending.current = null; if (got) onPick(got);
    if (wantPoll.current) { wantPoll.current = false; onPoll?.(); }
    const w = want.current; want.current = null;
    if (w === 'location') onLocation?.(); else if (w === 'contact') onContact?.();
  };
  // Each source in its own colour, so the four read apart at a glance (fixed hues that hold in light and dark).
  type Tile = [Source | 'poll' | 'location' | 'contact', IconName, string, string];
  const tiles: Tile[] = [
    ['camera', 'camera', t.attachCamera, '#1f4d3f'],
    ['images', 'image', t.attachPhoto, '#b7832a'],
    ['videos', 'video', t.attachVideo, '#b5523b'],
    ['files', 'file', t.attachFile, '#3d6680'],
    ...(onLocation ? [['location', 'location', t.shareLocation, '#2f7d6d'] as Tile] : []),
    ...(onContact ? [['contact', 'you', t.shareContact, '#4d5f8a'] as Tile] : []),
    ...(onPoll ? [['poll', 'chart', t.attachPoll, '#6b5aa6'] as Tile] : []),
  ];
  return (
    <Sheet open={open} onClose={onClose} onClosed={closed}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.lg }}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontFamily: font.heavy, fontSize: 24, color: p.ink }}>{t.attachTitle}</Text>
          {!!chatName && <Text numberOfLines={1} style={{ fontFamily: font.regular, fontSize: 15, color: p.muted, marginTop: 2 }}>{t.sendTo.replace('{name}', iso(chatName))}</Text>}
        </View>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? p.line : p.paper, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={20} color={p.ink} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg, paddingBottom: space.lg }}>
        {tiles.map(([kind, icon, label, tint]) => (
          <Pressable key={kind} onPress={() => { if (kind === 'poll') { wantPoll.current = true; onClose(); } else if (kind === 'location' || kind === 'contact') { want.current = kind; onClose(); } else void choose(kind); }} accessibilityRole="button" accessibilityLabel={label}
            style={({ pressed }) => ({ width: '25%', alignItems: 'center', gap: space.sm, paddingVertical: space.xs, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
            <View style={[{ width: 64, height: 64, borderRadius: 32, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }, elevation(p, 1)]}>
              <Icon name={icon} size={28} color="#fff" />
            </View>
            <Text numberOfLines={1} style={{ fontSize: 14, fontFamily: font.medium, color: p.ink }}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
