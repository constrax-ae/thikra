import { useEffect, useState } from 'react';
import { askConfirm } from './confirm';
import { api, ApiError } from './api';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { sizeText } from './UploadUi';

/**
 * What each chat is using, and clearing out the big old files.
 *
 * Seeing the numbers is private and harmless. Clearing is not: media lives on the server and belongs to everyone in
 * the chat, so only a manager can do it, it always counts before it deletes, and the family's archive is never swept.
 */

interface ChatUse { id: number; name: string; kind: string; role: string; encrypted?: number; bytes: number; imageBytes: number; videoBytes: number; voiceBytes: number; fileBytes: number; archivedBytes: number; files: number }
const KINDS = ['image', 'video', 'audio', 'file'] as const;
const AGES = [0, 30, 90, 365];
const SIZES = [0, 5, 25];

export function StorageByChat() {
  const { t } = useI18n();
  const [rows, setRows] = useState<ChatUse[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const load = () => api<ChatUse[]>('/storage/chats').then(setRows).catch(e => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p role="alert" className="text-danger">{error}</p>;
  if (!rows) return <p className="text-muted">{t.store.loading}</p>;
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  if (!total) return <p className="text-muted">{t.store.none}</p>;

  return (
    <div className="space-y-2">
      {/* WhatsApp's Manage storage: the total first, then one plain row per chat, biggest first; tap a row to clear it. */}
      <div className="rounded-2xl bg-card border border-line px-4 py-3.5">
        <p className="text-preview text-muted">{t.store.total}</p>
        <b className="block text-panel font-semibold text-ink tabular-nums" dir="ltr">{sizeText(total)}</b>
      </div>
      <ul className="-mx-4">
        {rows.filter(r => r.bytes > 0).sort((x, y) => y.bytes - x.bytes).map(r => {
          const canSweep = r.role === 'owner' || r.role === 'admin';
          const parts = [[t.store.photos, r.imageBytes], [t.store.videos, r.videoBytes], [t.store.voice, r.voiceBytes], [t.store.files, r.fileBytes]]
            // Each size wrapped in Unicode isolates, so "5.7 MB" stays in that order inside an Arabic line.
            .filter(([, v]) => (v as number) > 0).map(([label, v]) => `${label} \u2066${sizeText(v as number)}\u2069`).join(' · ')
            + (r.archivedBytes > 0 ? ` · ${t.store.archived} \u2066${sizeText(r.archivedBytes)}\u2069` : '');
          return (
            <li key={r.id} className="border-b border-line last:border-b-0">
              <button type="button" disabled={!canSweep} aria-expanded={canSweep ? open === r.id : undefined}
                onClick={() => setOpen(open === r.id ? null : r.id)}
                className="w-full px-4 py-3 flex items-center gap-3.5 text-start enabled:hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)] disabled:cursor-default">
                <span className="w-11 h-11 shrink-0 rounded-full bg-green-soft text-green flex items-center justify-center font-semibold text-title">
                  {r.encrypted ? <Icon name="lock" className="w-5 h-5" /> : r.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <b className="min-w-0 flex-1 truncate font-medium text-ink"><bdi>{r.name}</bdi></b>
                    <span className="shrink-0 tabular-nums text-body text-ink" dir="ltr">{sizeText(r.bytes)}</span>
                  </span>
                  {/* one thin bar, in the order photos, videos, voice, files */}
                  <span className="mt-1.5 h-1 rounded-full bg-line overflow-hidden flex" dir="ltr" aria-hidden>
                    {([['imageBytes', 'bg-green'], ['videoBytes', 'bg-brand'], ['voiceBytes', 'bg-gold'], ['fileBytes', 'bg-muted']] as const).map(([k, cls]) =>
                      r[k] > 0 ? <span key={k} className={cls} style={{ width: `${(r[k] / r.bytes) * 100}%` }} /> : null)}
                  </span>
                  <span className="mt-1 block truncate text-preview text-muted">{canSweep ? parts : `${parts} · ${t.store.managersOnly}`}</span>
                </span>
                {canSweep && <Icon name="chevron" className={`w-4 h-4 text-muted shrink-0 transition-transform duration-[var(--dur-fast)] ${open === r.id ? 'rotate-180' : ''}`} />}
              </button>
              {open === r.id && <div className="px-4 pb-4"><Sweep circleId={r.id} has={r} onDone={() => { setOpen(null); load(); }} /></div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Choose what to clear, count it, then say it out loud before anything is deleted. */
function Sweep({ circleId, has, onDone }: { circleId: number; has: ChatUse; onDone: () => void }) {
  const { t } = useI18n();
  // Starts on what this chat actually holds (the biggest kind), not on videos a chat may not have.
  const [kinds, setKinds] = useState<string[]>(() => {
    const sizes: Array<[string, number]> = [['video', has.videoBytes], ['image', has.imageBytes], ['audio', has.voiceBytes], ['file', has.fileBytes]];
    const top = sizes.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
    return [top ? top[0] : 'video'];
  });
  const [days, setDays] = useState(90);
  const [mb, setMb] = useState(0);
  const [found, setFound] = useState<{ messages: number; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const body = () => ({ kinds, olderThanDays: days, minBytes: mb * 1024 * 1024 });
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic);

  const count = async () => {
    setBusy(true); setError('');
    try { setFound(await api(`/circles/${circleId}/media/cleanup`, { body: body() })); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const sweep = async () => {
    if (!found || !(await askConfirm(t.store.deleteConfirm.replace('{n}', String(found.messages)).replace('{size}', sizeText(found.bytes)), { danger: true }))) return;
    setBusy(true); setError('');
    try { await api(`/circles/${circleId}/media/cleanup`, { body: { ...body(), preview: false } }); onDone(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const chip = (on: boolean) => `h-8 px-3 rounded-xl text-body border transition-colors duration-[var(--dur-instant)] ${on ? 'border-green text-green font-bold bg-green-soft' : 'border-line text-muted'}`;

  return (
    <div className="mt-2 pt-2 border-t border-line space-y-2">
      <p className="text-preview text-muted">{t.store.freeNote}</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.store.what}>
        {KINDS.map(k => (
          <button key={k} type="button" aria-pressed={kinds.includes(k)} className={chip(kinds.includes(k))}
            onClick={() => { setFound(null); setKinds(list => list.includes(k) ? list.filter(x => x !== k) : [...list, k]); }}>{t.store.kindNames[k]}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.store.olderThan}>
        {AGES.map((d, i) => <button key={d} type="button" aria-pressed={days === d} className={chip(days === d)} onClick={() => { setFound(null); setDays(d); }}>{t.store.ages[i]}</button>)}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.store.biggerThan}>
        {SIZES.map((m, i) => <button key={m} type="button" aria-pressed={mb === m} className={chip(mb === m)} onClick={() => { setFound(null); setMb(m); }}>{t.store.sizes[i]}</button>)}
      </div>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <div className="flex gap-2 flex-wrap items-center">
        <button type="button" className="btn btn-ghost !py-1 text-body" disabled={busy || !kinds.length} onClick={count}><Icon name="search" className="w-4 h-4" />{t.store.count}</button>
        {found && (
          <>
            <span role="status" className="text-body">{(found.messages === 1 ? t.store.found1 : t.store.found).replace('{n}', String(found.messages)).replace('{size}', sizeText(found.bytes))}</span>
            {found.messages > 0 && <button type="button" className="btn !py-1 text-body !bg-danger !border-danger" disabled={busy} onClick={sweep}><Icon name="trash" className="w-4 h-4" />{t.store.deleteNow}</button>}
          </>
        )}
      </div>
    </div>
  );
}
