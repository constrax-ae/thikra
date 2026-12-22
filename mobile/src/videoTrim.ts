// Trimming a video before it is sent or posted (TAM-12), as WhatsApp's: the native trimmer screen (react-native-video-trim)
// with the thumbnail strip and the two handles, then the shorter copy goes instead of the whole video.
// Null in builds without the native module (older app builds): the trim button is simply not shown.
import { processColor } from 'react-native';
import { t } from './i18n';
import { toast } from './feedback';

type Sub = { remove(): void };
interface Trimmer {
  default: {
    onFinishTrimming(l: (e: { outputPath: string; duration: number }) => void): Sub;
    onCancel(l: () => void): Sub;
    onHide(l: () => void): Sub;
    onError(l: (e: { message: string; errorCode: string }) => void): Sub;
  };
  showEditor(path: string, opts: Record<string, unknown>): void;
}
let lib: Trimmer | null = null;
try { lib = require('react-native-video-trim') as Trimmer; } catch { lib = null; }

export const canTrim = () => !!lib;
let busy = false;

/** Open the trimmer on a picked video. Resolves with the trimmed copy, or null when the person cancels (or it fails). */
export function trimVideo(uri: string, opts: { maxMs?: number } = {}): Promise<{ uri: string; ms: number } | null> {
  const m = lib;
  if (!m || busy) return Promise.resolve(null);
  busy = true;
  return new Promise(resolve => {
    const subs: Sub[] = [];
    let done = false;
    const end = (r: { uri: string; ms: number } | null) => {
      if (done) return;
      done = true; busy = false;
      subs.forEach(s => s.remove());
      resolve(r);
    };
    subs.push(
      m.default.onFinishTrimming(e => end({ uri: e.outputPath.startsWith('file://') ? e.outputPath : `file://${e.outputPath}`, ms: e.duration })),
      m.default.onCancel(() => end(null)),
      // Closed without finishing (swiped down): nothing changes. After a finish this comes second and is ignored.
      m.default.onHide(() => setTimeout(() => end(null), 400)),
      m.default.onError(e => { console.warn('[trim]', e.errorCode, e.message); toast(t.trimFailed); end(null); }),
    );
    try {
      m.showEditor(uri, {
        ...(opts.maxMs ? { maxDuration: opts.maxMs } : {}),
        theme: 'dark', autoplay: true, fullScreenModalIOS: true, closeWhenFinish: true, jumpToPositionOnLoad: -1,
        headerText: '', cancelButtonText: t.trimCancel, saveButtonText: t.trimDone, trimmingText: t.trimming,
        enableCancelDialog: false, enableSaveDialog: false, enableCancelTrimming: false, alertOnFailToLoad: false,
        saveToPhoto: false, openDocumentsOnFinish: false, openShareSheetOnFinish: false,
        durationFormat: 'mm:ss', trimmerColor: processColor('#ffd60a'), handleIconColor: processColor('#000000'),
      });
    } catch (e) { console.warn('[trim] could not open', e); end(null); }
  });
}
