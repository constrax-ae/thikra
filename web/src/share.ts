// Sharing an invite. A phone opens its own share sheet; a desktop copies the link and says so (WhatsApp Web's "Copy link"):
// a desktop share sheet for plain text is easy to miss, and some desktop browsers refuse it outright. A share that fails for
// any reason other than the person closing the sheet falls back to copying, so the tap always does something visible.
export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

const touch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export async function shareOrCopy(text: string, opts: { share?: Navigator['share'] | null; copy?: (s: string) => Promise<void>; phone?: boolean } = {}): Promise<ShareResult> {
  const share = opts.share !== undefined ? opts.share : typeof navigator !== 'undefined' && navigator.share ? navigator.share.bind(navigator) : null;
  const copy = opts.copy ?? ((s: string) => navigator.clipboard.writeText(s));
  if (share && (opts.phone ?? touch())) {
    try { await share({ text }); return 'shared'; }
    catch (e) { if ((e as { name?: string })?.name === 'AbortError') return 'cancelled'; }
  }
  try { await copy(text); return 'copied'; } catch { return 'failed'; }
}
