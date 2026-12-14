import { useEffect, useRef, useState } from 'react';
import { useI18n } from './i18n';
import { Icon, type IconName } from './icons';
import { prepare } from './media';
import { BlurFrame, CropFrame, MarkupPad, applyStrokes, blurBox, crop, rotate } from './ImageEdit';
import type { Stroke } from './edit';
import { VideoTrim, canEditVideo } from './VideoEdit';
import { readQuality, type Quality } from './quality';
import { MAX_FILES, tooLarge, type UploadFile, type UploadJob, type Uploader } from './uploads';
import { clock } from './VoiceUi';

export const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** A picture straight from a file on this device (its address is released when it leaves the screen). */
function BlobImg({ blob, className }: { blob: Blob; className?: string }) {
  // Made and released in the same effect: a memo kept the address while React's double-run of effects
  // (development) had already released it, and the picture showed broken.
  const [url, setUrl] = useState('');
  useEffect(() => { const u = URL.createObjectURL(blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [blob]);
  return url ? <img alt="" className={className} src={url} /> : <span className={className} />;
}
const compressible = (f: { type: string }) => f.type.startsWith('image/') && f.type !== 'image/gif';

/**
 * Before sending: what was picked, with a thumbnail each, a caption, Standard or HD for photos, and one remove button per file.
 * A file over the limit is shown with the reason and must be removed before anything is sent (a photo is judged after compression).
 */
export function SendSheet({ picked, caption0, onClose, onSend }: { picked: File[]; caption0: string; onClose: () => void; onSend: (files: UploadFile[], caption: string, viewOnce?: boolean) => void }) {
  const { t } = useI18n();
  const [files, setFiles] = useState(() => picked.slice(0, MAX_FILES));
  const [caption, setCaption] = useState(caption0);
  const [quality, setQuality] = useState<Quality>(readQuality);
  const [busy, setBusy] = useState(false);
  const [once, setOnce] = useState(false);   // view once: one photo or video, no caption
  const onceOk = files.length === 1 && (files[0].type.startsWith('image/') || files[0].type.startsWith('video/'));
  const [over, setOver] = useState<Map<File, number>>(new Map());   // files still too large after compression
  const limitOf = (f: File) => over.get(f) ?? (compressible(f) ? null : tooLarge(f));
  const blocked = files.some(f => limitOf(f) !== null);
  useEffect(() => { if (!files.length) onClose(); }, [files.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    if (busy || blocked || !files.length || tool !== 'none' || editing) return;
    setBusy(true);
    const ready = await Promise.all(files.map(f => prepare(f, quality)));
    const big = new Map<File, number>();
    ready.forEach((p, i) => { const max = tooLarge(p.file); if (max !== null) big.set(files[i], max); });
    if (big.size) { setOver(big); setBusy(false); return; }
    onSend(ready.map(p => ({ name: p.file.name, type: p.file.type, size: p.file.size, blob: p.file, thumb: once && onceOk ? null : p.thumb, w: p.w, h: p.h })), once && onceOk ? '' : caption.trim(), once && onceOk);
  }
  const [active, setActive] = useState(0);
  const cur = files[Math.min(active, files.length - 1)];
  const curMax = cur ? limitOf(cur) : null;
  // Editing the photo being looked at: turn it, crop it, hide part of it, draw on it. The edited picture takes its place in the list.
  const [tool, setTool] = useState<'none' | 'crop' | 'hide' | 'draw' | 'trim'>('none');
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState('');
  const editable = !!cur && cur.type.startsWith('image/') && cur.type !== 'image/gif' && !busy;
  // A video can be cut and silenced only where the browser can re-make it; elsewhere the button is simply not there.
  const trimmable = !!cur && cur.type.startsWith('video/') && !busy && canEditVideo();
  async function edit(make: () => Promise<File>) {
    if (!cur) return;
    const was = cur;
    setEditing(true); setEditError('');
    try { const next = await make(); setFiles(list => list.map(f => (f === was ? next : f))); setOver(new Map()); }
    catch { setEditError(t.photoEdit.failed); }
    finally { setEditing(false); setTool('none'); }
  }
  // The order they are sent in: drag a thumbnail onto another, or move the one being looked at.
  const [dragging, setDragging] = useState<number | null>(null);
  function moveTo(from: number, to: number) {
    if (from === to || to < 0 || to >= files.length) return;
    setFiles(list => { const next = [...list]; const [f] = next.splice(from, 1); next.splice(to, 0, f); return next; });
    setActive(to);
  }
  const at = cur ? files.indexOf(cur) : -1;
  const more = useRef<HTMLInputElement>(null);
  // Esc closes, as WhatsApp's editor does; while a tool is open, Esc leaves the tool first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      e.preventDefault();
      if (tool !== 'none') setTool('none'); else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, tool, onClose]);
  const toolBtn = (icon: IconName, label: string, go: () => void, on = false) => (
    <button type="button" disabled={editing} onClick={go} aria-label={label} title={label} aria-pressed={on || undefined}
      className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors duration-[var(--dur-instant)] disabled:opacity-50
        ${on ? 'bg-green-soft text-green' : 'text-ink hover:bg-[var(--color-selected)]'}`}>
      <Icon name={icon} className="w-[22px] h-[22px]" />
    </button>
  );
  const hd = quality === 'original';
  return (
    // WhatsApp's media editor: it takes the whole chat pane, not a box in the middle of the page.
    <div role="dialog" aria-modal="true" aria-label={t.photosAndFiles} className="media-editor absolute inset-0 z-40 flex flex-col bg-[var(--color-rail)] animate-fade-in" style={{ margin: 0, width: 'auto' }}>
      {/* Top: close at the start, the editing tools in the middle, HD at the end. */}
      <div className="h-[60px] shrink-0 px-3 flex items-center gap-1">
        <button type="button" disabled={busy} onClick={onClose} aria-label={t.cancel} title={t.cancel}
          className="w-10 h-10 rounded-full inline-flex items-center justify-center text-ink hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]"><Icon name="x" className="w-6 h-6" /></button>
        <div role="toolbar" aria-label={t.photosAndFiles} className="flex-1 flex items-center justify-center gap-1">
          {cur && editable && <>
            {toolBtn('rotate', t.photoEdit.rotate, () => edit(() => rotate(cur)))}
            {toolBtn('crop', t.photoEdit.crop, () => setTool(tool === 'crop' ? 'none' : 'crop'), tool === 'crop')}
            {toolBtn('mosaic', t.photoEdit.hide, () => setTool(tool === 'hide' ? 'none' : 'hide'), tool === 'hide')}
            {toolBtn('pen', t.photoEdit.draw, () => setTool(tool === 'draw' ? 'none' : 'draw'), tool === 'draw')}
          </>}
          {cur && trimmable && toolBtn('scissors', t.videoEdit.trim, () => setTool(tool === 'trim' ? 'none' : 'trim'), tool === 'trim')}
        </div>
        {files.some(compressible) ? (
          <button type="button" aria-pressed={hd} disabled={busy} title={t.uploadQuality} aria-label={`${t.uploadQuality}: ${t.qualityNames[quality]}`}
            onClick={() => { setQuality(hd ? 'standard' : 'original'); setOver(new Map()); }}
            className={`h-8 min-w-10 px-2 rounded-lg border-2 text-[13px] font-bold tracking-wide transition-colors duration-[var(--dur-instant)] ${hd ? 'border-green text-green bg-green-soft' : 'border-current text-muted hover:text-ink'}`}>HD</button>
        ) : <span className="w-10" />}
      </div>
      {picked.length > MAX_FILES && <p role="status" className="text-center text-preview text-muted">{t.tooManyFiles}</p>}

      {/* The one being looked at, as large as the pane allows. */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 py-4 overflow-auto">
        {cur && tool === 'crop' && <CropFrame src={cur} onCancel={() => setTool('none')} onDone={box => edit(() => crop(cur, box))} />}
        {cur && tool === 'hide' && <BlurFrame src={cur} onCancel={() => setTool('none')} onDone={box => edit(() => blurBox(cur, box))} />}
        {cur && tool === 'draw' && <MarkupPad src={cur} onCancel={() => setTool('none')} onDone={(strokes: Stroke[]) => edit(() => applyStrokes(cur, strokes))} />}
        {cur && tool === 'trim' && <VideoTrim src={cur} onCancel={() => setTool('none')} onDone={next => edit(async () => next)} />}
        {cur && tool === 'none' && (
          <div key={files.indexOf(cur)} className={`relative max-w-full max-h-full flex items-center justify-center animate-fade-in ${curMax !== null ? 'ring-2 ring-danger rounded-lg' : ''}`}>
            {cur.type.startsWith('image/') ? <BlobImg blob={cur} className="max-w-full max-h-[calc(100dvh-20rem)] object-contain rounded-sm shadow-[0_2px_12px_rgb(0_0_0/0.12)]" />
              : (
                <span className="flex flex-col items-center gap-4 p-10 text-center">
                  <span className="w-24 h-24 rounded-3xl bg-card elevated-1 text-green flex items-center justify-center"><Icon name={cur.type.startsWith('video/') ? 'video' : 'file'} className="w-11 h-11" /></span>
                  <span className="text-title font-medium break-all text-ink max-w-[28rem]">{cur.name}</span>
                  <span className="text-preview text-muted" dir="ltr">{sizeText(cur.size)}</span>
                </span>
              )}
            {cur.type.startsWith('image/') && <span className="absolute bottom-2 start-2 rounded-full bg-black/55 text-white text-caption px-2 py-0.5" dir="ltr">{sizeText(cur.size)}</span>}
            {editing && <span className="absolute inset-0 bg-card/60 flex items-center justify-center"><Icon name="refresh" className="w-6 h-6 text-green animate-spin" /></span>}
          </div>
        )}
        <div className="mt-2 space-y-1 text-center max-w-[40rem]">
          {editError && <p role="alert" className="text-body text-danger">{editError}</p>}
          {files.filter(f => limitOf(f) !== null).map(f => (
            <p key={f.name + f.size} role="alert" className="text-body text-danger">{fill(t.fileTooLarge, { name: f.name, size: sizeText(f.size), max: sizeText(limitOf(f)!) })}</p>
          ))}
          {files.some(f => f.type.startsWith('video/')) && <p className="text-preview text-muted">{t.videoNotCompressed}</p>}
        </div>
      </div>

      {/* The caption, in a pill like the message box; view once sits inside it at the end, as in WhatsApp. */}
      {tool === 'none' && (
        <div className="shrink-0 px-6 pb-3 flex justify-center">
          <div className="w-full max-w-[650px] min-h-[46px] rounded-[23px] bg-[var(--color-input)] flex items-center gap-1 ps-4 pe-1.5">
            {!once
              ? <input className="bare-input flex-1 min-w-0 h-[46px] bg-transparent text-body text-ink placeholder:text-muted" value={caption} maxLength={4000}
                  placeholder={t.captionHint} aria-label={t.captionHint} disabled={busy} onChange={e => setCaption(e.target.value)} autoFocus
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
              : <p className="flex-1 min-w-0 py-2.5 text-preview text-muted">{t.priv.viewOnceNote}</p>}
            {onceOk && (
              <button type="button" aria-pressed={once} disabled={busy} onClick={() => setOnce(v => !v)} aria-label={t.priv.viewOnce} title={t.priv.viewOnce}
                className={`w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center transition-colors duration-[var(--dur-instant)] ${once ? 'bg-green text-white' : 'text-muted hover:text-ink'}`}>
                <Icon name="once" className="w-[22px] h-[22px]" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Thumbnails along the bottom with "+" to add more, and the green send circle at the end. */}
      <div className="shrink-0 h-[96px] border-t border-line px-6 flex items-center gap-4">
        <ul className="flex-1 min-w-0 flex items-center justify-center gap-2.5 overflow-x-auto py-2">
          {files.map((f, i) => {
            const max = limitOf(f);
            const on = f === cur;
            return (
              <li key={`${f.name}-${f.size}-${i}`} className={`group/thumb relative shrink-0 transition-opacity ${dragging === i ? 'opacity-40' : ''}`}
                draggable={!busy && files.length > 1} onDragStart={e => { setDragging(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDragging(null)}
                onDragOver={e => { if (dragging !== null) e.preventDefault(); }} onDrop={e => { e.preventDefault(); if (dragging !== null) moveTo(dragging, i); setDragging(null); }}>
                <button type="button" onClick={() => setActive(i)} aria-label={f.name} aria-pressed={on}
                  className={`block w-[52px] h-[52px] rounded-md overflow-hidden bg-card border-[3px] transition-colors duration-[var(--dur-instant)] ${max !== null ? 'border-danger' : on ? 'border-green' : 'border-transparent'}`}>
                  {f.type.startsWith('image/') ? <BlobImg blob={f} className="w-full h-full object-cover" />
                    : <span className="w-full h-full flex items-center justify-center text-green"><Icon name={f.type.startsWith('video/') ? 'video' : 'file'} className="w-5 h-5" /></span>}
                </button>
                <button type="button" disabled={busy} aria-label={`${t.removeFile} ${f.name}`} title={t.removeFile}
                  onClick={() => { setFiles(list => list.filter(x => x !== f)); setActive(0); }}
                  className="absolute -top-2 -end-2 w-5 h-5 rounded-full bg-ink text-paper flex items-center justify-center border-2 border-[var(--color-rail)]
                    opacity-0 group-hover/thumb:opacity-100 group-focus-within/thumb:opacity-100 focus-visible:opacity-100 transition-opacity"><Icon name="x" className="w-3 h-3" /></button>
              </li>
            );
          })}
          {files.length < MAX_FILES && (
            <li className="shrink-0">
              <button type="button" disabled={busy} onClick={() => more.current?.click()} aria-label={t.addMoreFiles} title={t.addMoreFiles}
                className="w-[52px] h-[52px] rounded-md border border-line text-muted hover:text-ink hover:border-[var(--color-muted)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
                <Icon name="plus" className="w-6 h-6" />
              </button>
              <input ref={more} type="file" multiple hidden onChange={e => {
                const add = [...(e.target.files ?? [])]; e.target.value = '';
                if (add.length) { setFiles(list => [...list, ...add].slice(0, MAX_FILES)); setActive(files.length); setOver(new Map()); }
              }} />
            </li>
          )}
        </ul>
        <button type="button" onClick={send} disabled={busy || blocked || tool !== 'none' || editing}
          aria-label={busy ? t.preparing : fill(t.sendCount, { n: files.length })} title={fill(t.sendCount, { n: files.length })}
          className="wa-send relative w-[60px] h-[60px] shrink-0 rounded-full bg-[var(--color-brand)] text-white flex items-center justify-center shadow-[0_2px_6px_rgb(0_0_0/0.2)] disabled:opacity-50 transition-[transform,opacity] active:scale-95">
          {busy ? <Icon name="refresh" className="w-6 h-6 animate-spin" /> : <Icon name="send" className="w-6 h-6 rtl:-scale-x-100" />}
          {files.length > 1 && !busy && <span className="absolute -top-0.5 -end-0.5 min-w-[22px] h-[22px] px-1 rounded-full bg-white text-[var(--color-brand)] text-caption font-bold flex items-center justify-center shadow">{files.length}</span>}
        </button>
      </div>
    </div>
  );
}

/** Something on its way to the server: what it is, how far it has got, and a way to stop it (or to try again after a refusal). */
export function PendingUpload({ job, uploader, error }: { job: UploadJob; uploader: Uploader; error: (code: string) => string }) {
  const { t } = useI18n();
  const pct = Math.round(uploader.progress(job.cid) * 100);
  const waiting = uploader.isWaiting(job.cid);
  const pics = job.files.filter(f => f.type.startsWith('image/'));
  const rest = job.files.filter(f => !f.type.startsWith('image/'));
  return (
    <div className="flex justify-start" data-upload={job.cid}>
      <div className="max-w-[85%] rounded-2xl px-3 py-2 bubble-mine animate-fade-in">
        {job.kind === 'voice' ? <p className="text-body flex items-center gap-1.5"><Icon name="mic" className="w-4 h-4" />{t.voiceWord} <span dir="ltr" className="tabular-nums opacity-80">{clock(job.voice?.durationMs ?? 0)}</span></p> : (
          <>
            {pics.length > 0 && (
              <div className={`mb-1 grid gap-1 ${pics.length > 1 ? 'grid-cols-2' : ''}`}>
                {pics.map((f, i) => <BlobImg key={i} blob={f.thumb ?? f.blob} className="w-full max-h-48 object-cover rounded-lg opacity-70" />)}
              </div>
            )}
            {rest.map((f, i) => <p key={i} className="text-body flex items-center gap-2"><span aria-hidden className="shrink-0"><Icon name={f.type.startsWith('video/') ? 'video' : 'file'} className="w-4 h-4" /></span><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-preview opacity-80" dir="ltr">{sizeText(f.size)}</span></p>)}
            {job.caption && <p className="whitespace-pre-wrap break-words mt-1">{job.caption}</p>}
          </>
        )}
        {!job.failed && job.kind === 'files' && (
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t.uploading} className="mt-2 h-1.5 rounded-full bg-black/15 overflow-hidden" dir="ltr">
            <div className="h-full bg-brand transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-caption">
          {job.failed ? (
            <>
              <span role="status" className="text-danger font-bold">{t.uploadFailed}: {error(job.failed)}{job.max ? ` (${fill(t.uploadLimitReason, { max: sizeText(job.max) })})` : ''}</span>
              <button type="button" className="text-danger underline" onClick={() => uploader.retry(job.cid)}>{t.retrySend}</button>
              <button type="button" className="underline opacity-80" onClick={() => uploader.cancel(job.cid)}>{t.discardUnsent}</button>
            </>
          ) : (
            <>
              <span role="status" className="opacity-80">{waiting ? t.waitingNetwork : job.kind === 'voice' ? t.sendingVoice : fill(t.uploadingPct, { pct })}</span>
              <button type="button" className="ms-auto underline" aria-label={t.cancelUpload} onClick={() => uploader.cancel(job.cid)}><span className="inline-flex items-center gap-1"><Icon name="x" className="w-3 h-3" />{t.cancel}</span></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
