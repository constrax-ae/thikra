// Event memories in the archive (Nabeel's "Temtem – Intelligent Event Memory & Family Tree", phases 1–4): the people from
// the family tree a memory belongs to, the photos and videos shared with it, its place, the filters for one person's own
// timeline, a year, a kind of event and photos only, the plans and questions waiting for the family, the sheet where a
// family member corrects a memory (its photos, merging, who may see it) and sees every change ever made to it, the
// parent and spouse links of the family tree, and each person's choice to keep their photos in memories.

import { useEffect, useState } from 'react';
import { api, ApiError, type ArchiveEntry, type ArchiveWaiting, type CircleDetail, type GalleryItem, type MemoryChange } from './api';
import { LANG_INFO, countText, fill, intlLocale, useI18n } from './i18n';
import { Dialog } from './Dialog';
import { Icon } from './icons';
import { Picker } from './Picker';
import { Spinner } from './States';

export interface TreePerson { id: number; name: string; userId?: number | null; parents?: number[]; spouses?: number[]; memories?: number }

const CATEGORIES = ['birthday', 'birth', 'marriage', 'engagement', 'pregnancy', 'graduation', 'career', 'retirement', 'achievement', 'quran', 'travel', 'relocation', 'gathering', 'health', 'passing', 'family_news'] as const;
/** A memory's day (YYYY-MM-DD) in the page's language: "26 Dec 2026", "٢٦ ديسمبر ٢٠٢٦". */
export const dayText = (day: string, lang: string) => { const d = new Date(`${day}T00:00:00Z`); return isNaN(+d) ? day : d.toLocaleDateString(intlLocale(lang), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
/** A memory's day as precisely as it is known: "26 Dec 2026", "March 2026", "2026", the words it was told in, or "Date unknown". */
export const memoryDay = (e: Pick<ArchiveEntry, 'eventDate' | 'datePrecision' | 'eventDateText'>, lang: string, unknown: string) => {
  const p = e.datePrecision ?? 'day';
  if (p === 'none' || !e.eventDate) return e.eventDateText || unknown;
  if (p === 'year') return new Date(`${e.eventDate.slice(0, 4)}-01-01T00:00:00Z`).toLocaleDateString(intlLocale(lang), { year: 'numeric', timeZone: 'UTC' });
  if (p === 'month') return new Date(`${e.eventDate.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(intlLocale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return dayText(e.eventDate, lang);
};
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** A memory documented on request from a photo, a video or a voice note with no words has a marker for a title ("media:image"); the reader's own language says what it is. */
export const shownTitle = (title: string, words: { image: string; video: string; voice: string; mixed: string }) =>
  title.startsWith('media:') ? (words[title.slice(6) as keyof typeof words] ?? words.mixed) : title;

/** The title, place, people and photos of one memory, under its chips line. */
export function MemoryFacts({ e }: { e: ArchiveEntry }) {
  const { t } = useI18n();
  const people = e.people ?? [], photos = e.photos ?? [];
  const chip = 'inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-caption';
  return (
    <>
      {/* A memory with no person to name keeps the message's own words as its title: then the description already says it. */}
      {e.kind === 'event' && e.title && !e.summary.includes(e.title.replace(/…$/, '')) && <h5 className="mt-2 font-bold text-ink break-words"><bdi>{shownTitle(e.title, t.archMediaTitle)}</bdi></h5>}
      {(e.location || people.length > 0 || e.restricted) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {e.restricted && <span className={`${chip} bg-gold/20 text-gold-dark font-bold`} title={t.mem.restrictedNote}><Icon name="lock" className="w-3.5 h-3.5" />{t.mem.restricted}</span>}
          {e.location && <span className={`${chip} bg-paper border border-line text-muted`}><Icon name="location" className="w-3.5 h-3.5" /><bdi>{e.location}</bdi></span>}
          {people.map(p => (
            <span key={p.id} title={p.role === 'primary' ? t.mem.main : p.role === 'relative' ? t.mem.relative : t.mem.others}
              className={`${chip} ${p.role === 'primary' ? 'bg-green-soft text-green font-bold' : p.role === 'relative' ? 'text-muted border border-dashed border-line' : 'bg-paper border border-line text-ink'}`}>
              <Icon name={p.role === 'primary' ? 'star-fill' : p.role === 'relative' ? 'group' : 'you'} className="w-3.5 h-3.5" /><bdi>{p.name}</bdi>
            </span>
          ))}
        </div>
      )}
      {photos.length > 0 && (
        <div className="mt-3">
          <div className="flex gap-2 overflow-x-auto pb-1" aria-label={t.mem.photosNote}>
            {photos.map(p => (
              <a key={p.id} href={`/api/media/${p.id}`} target="_blank" rel="noopener" className="relative shrink-0 w-20 h-20 rounded-xl overflow-hidden bg-line">
                {p.kind === 'image' || p.thumb
                  ? <img alt="" loading="lazy" className="w-full h-full object-cover" src={`/api/media/${p.thumb ?? p.id}`} />
                  : <span className="w-full h-full flex items-center justify-center text-muted"><Icon name="video" className="w-6 h-6" /></span>}
                {p.kind === 'video' && <span aria-hidden className="absolute inset-0 flex items-center justify-center"><span className="w-7 h-7 rounded-full bg-black/50 text-white flex items-center justify-center"><Icon name="play" className="w-3.5 h-3.5" /></span></span>}
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** "Memories of: Whole family / Ahmed / Sara …": one person's own timeline. */
export function PersonFilter({ people, value, onChange }: { people: TreePerson[]; value: number; onChange: (id: number) => void }) {
  const { t } = useI18n();
  if (!people.length) return null;
  return <Picker label={t.mem.whose} icon="group" value={value} onChange={onChange} className="w-full sm:w-56"
    options={[{ value: 0, label: t.mem.everyone }, ...people.map(p => ({ value: p.id, label: p.name }))]} />;
}

/** The small line under a memory: how many messages told of it, and whether its day is only the day it was sent. */
export function MemoryNotes({ e }: { e: ArchiveEntry }) {
  const { t } = useI18n();
  const bits = [
    (e.sources ?? 0) > 1 ? countText(e.sources!, t.mem.told) : '',
    e.dateSource === 'message' ? t.mem.dayFromMessage : '',
    e.edited ? t.mem.edited : '',
  ].filter(Boolean);
  return bits.length ? <p className="mt-2 text-caption text-muted">{bits.join(' · ')}</p> : null;
}

/** Correct a memory: its words, day, place, kind and people. Below the form, every change ever made to it. */
export function MemoryEditor({ entry, people, circle, onClose, onSaved }: { entry: ArchiveEntry; people: TreePerson[]; circle: CircleDetail; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const primary0 = entry.people?.find(p => p.role === 'primary')?.id ?? 0;
  const [f, setF] = useState({
    title: shownTitle(entry.title, t.archMediaTitle), summary: entry.summary, eventDate: entry.eventDate, location: entry.location ?? '',
    category: entry.category ?? 'family_news', primary: primary0,
    participants: (entry.people ?? []).filter(p => p.role === 'participant').map(p => p.id),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<MemoryChange[] | null>(null);
  useEffect(() => { api<MemoryChange[]>(`/archive/${entry.id}/history`).then(setHistory).catch(() => setHistory([])); }, [entry.id]);

  const toggle = (id: number) => setF(v => ({ ...v, participants: v.participants.includes(id) ? v.participants.filter(x => x !== id) : [...v.participants, id] }));
  async function save(ev: React.FormEvent) {
    ev.preventDefault(); setBusy(true); setError('');
    try {
      await api(`/archive/${entry.id}`, { method: 'PATCH', body: {
        title: f.title === shownTitle(entry.title, t.archMediaTitle) ? entry.title : f.title /* the words shown for a photo's marker, left as they were, keep the marker */, summary: f.summary, eventDate: f.eventDate, location: f.location.trim() || null, category: f.category,
        primary: f.primary || null, participants: f.participants.filter(id => id !== f.primary),
      } });
      onSaved(); onClose();
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); setBusy(false); }
  }
  const name = (id: string | null) => people.find(p => String(p.id) === id)?.name ?? id ?? '';
  const describe = (h: MemoryChange) => {
    const field = t.mem.field[h.field] ?? h.field;
    if (['merged', 'media', 'withdrawn', 'people', 'mediaAdded', 'mediaRemoved', 'mergedInto', 'access', 'expired', 'pending', 'notHappened', 'questionSkipped', 'keptPhotos'].includes(h.field)) return field;
    if (h.field === 'mergedFrom') return `${field}: ${h.before ?? ''}`;
    if (h.field === 'confirmed') return h.after && h.actor === 'person' ? `${field}: ${h.after}` : field;
    if (h.field === 'primary' || h.field === 'participant') return `${field}: ${name(h.after)}`;
    const show = (v: string | null) => h.field === 'category' && v ? (t.cat[v] ?? v) : (v ?? '—');
    return `${field}: ${show(h.before)} ${LANG_INFO[lang].rtl ? '←' : '→'} ${show(h.after)}`;
  };
  const when = (at: string) => new Date(at.replace(' ', 'T') + 'Z').toLocaleString(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Dialog onClose={onClose} label={t.mem.edit}>
      <form onSubmit={save} className="space-y-3">
        <h2 className="text-title font-bold">{t.mem.edit}</h2>
        <label className="block text-preview text-muted">{t.mem.title}
          <input className="field mt-1" dir="auto" required maxLength={80} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
        <label className="block text-preview text-muted">{t.mem.description}
          <textarea className="field mt-1 min-h-24" dir="auto" required maxLength={500} value={f.summary} onChange={e => setF({ ...f, summary: e.target.value })} /></label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-preview text-muted">{t.mem.date}
            <input className="field mt-1" type="date" dir="ltr" required max={localToday()} value={f.eventDate} onChange={e => setF({ ...f, eventDate: e.target.value })} /></label>
          <label className="block text-preview text-muted">{t.mem.place}
            <input className="field mt-1" maxLength={80} placeholder={t.mem.placePh} value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></label>
        </div>
        <div className="block text-preview text-muted">{t.mem.kind}
          <Picker label={t.mem.kind} value={f.category} onChange={v => setF({ ...f, category: v })} columns={2} className="mt-1 w-full"
            options={CATEGORIES.map(c => ({ value: c, label: t.cat[c] ?? c }))} /></div>
        {people.length === 0 ? <p className="text-preview text-muted">{t.mem.noPeople}</p> : (
          <>
            <div className="block text-preview text-muted">{t.mem.main}
              <Picker label={t.mem.main} icon="star" value={f.primary} onChange={v => setF({ ...f, primary: v, participants: f.participants.filter(x => x !== v) })} className="mt-1 w-full" fit
                options={[{ value: 0, label: t.mem.noOne }, ...people.map(p => ({ value: p.id, label: p.name }))]} /></div>
            <fieldset>
              <legend className="text-preview text-muted">{t.mem.others}</legend>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {people.filter(p => p.id !== f.primary).map(p => {
                  const on = f.participants.includes(p.id);
                  return (
                    <button type="button" key={p.id} aria-pressed={on} onClick={() => toggle(p.id)}
                      className={`h-8 px-3 rounded-full border text-preview inline-flex items-center gap-1 transition-colors duration-[var(--dur-instant)] ${on ? 'bg-green-soft border-green text-green font-bold' : 'bg-card border-line text-ink hover:border-green/40'}`}>
                      {on && <Icon name="check" className="w-3.5 h-3.5" />}<bdi>{p.name}</bdi>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </>
        )}
        {error && <p role="alert" className="text-body text-danger">{error}</p>}
        <div className="flex gap-2">
          <button className="btn flex-1 inline-flex items-center justify-center gap-2" disabled={busy}>{busy && <Spinner />}{t.mem.save}</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.cancel}</button>
        </div>
      </form>
      <MemoryPhotos entry={entry} circleId={circle.id} onChanged={onSaved} />
      <MemoryAccess entry={entry} circle={circle} onChanged={onSaved} />
      <MemoryMerge entry={entry} circleId={circle.id} onMerged={() => { onSaved(); onClose(); }} />
      <section className="mt-5 pt-4 border-t border-line">
        <h3 className="font-bold text-ink">{t.mem.history}</h3>
        {history === null ? <div className="py-3 flex justify-center"><Spinner /></div>
          : history.length === 0 ? <p className="mt-1 text-preview text-muted">{t.mem.historyEmpty}</p>
          : (
            <ol className="mt-2 space-y-2 max-h-56 overflow-y-auto">
              {history.map(h => (
                <li key={h.id} className="text-preview">
                  <span className="text-ink break-words"><bdi>{describe(h)}</bdi></span>
                  <span className="block text-caption text-muted">{h.actor === 'person' ? (h.byName ?? '') : t.mem.actor[h.actor]} · <bdi>{when(h.at)}</bdi></span>
                </li>
              ))}
            </ol>
          )}
      </section>
    </Dialog>
  );
}

// ---- phase 2: filters, photos and merging by hand, the family tree --------------------------------------------------------

export interface ArchiveFilter { year: number; category: string; photos: boolean }
/** Year, kind of event and "with photos" beside the person filter (spec §8). */
export function MemoryFilters({ value, onChange }: { value: ArchiveFilter; onChange: (f: ArchiveFilter) => void }) {
  const { t } = useI18n();
  const now = new Date().getFullYear();
  const years = Array.from({ length: 30 }, (_, i) => now - i);
  return (
    <div className="flex flex-wrap gap-2">
      <Picker label={t.mem.year} icon="calendar" value={value.year} onChange={year => onChange({ ...value, year })} columns={3} className="flex-1 sm:flex-none sm:w-auto sm:min-w-36"
        options={[{ value: 0, label: t.mem.anyYear }, ...years.map(y => ({ value: y, label: String(y) }))]} />
      <Picker label={t.mem.kind} icon="sparkle" value={value.category} onChange={category => onChange({ ...value, category })} columns={2} className="flex-1 sm:flex-none sm:w-auto sm:min-w-44"
        options={[{ value: '', label: t.mem.anyKind }, ...CATEGORIES.map(c => ({ value: c, label: t.cat[c] ?? c }))]} />
      <button type="button" aria-pressed={value.photos} onClick={() => onChange({ ...value, photos: !value.photos })}
        className={`h-11 px-4 rounded-xl border inline-flex items-center gap-2 text-preview font-bold transition-colors duration-[var(--dur-instant)] ${value.photos ? 'bg-green-soft border-green text-green' : 'bg-card border-line text-ink hover:border-green/40'}`}>
        <Icon name="image" className="w-4 h-4" />{t.mem.withPhotos}
      </button>
    </div>
  );
}
export const filterQuery = (f: ArchiveFilter) => `${f.year ? `&year=${f.year}` : ''}${f.category ? `&category=${f.category}` : ''}${f.photos ? '&photos=1' : ''}`;

/** The photos of a memory, each with a way to take it out, and the chat's photos to add more (by hand, spec §4). */
function MemoryPhotos({ entry, circleId, onChanged }: { entry: ArchiveEntry; circleId: number; onChanged: () => void }) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState(entry.photos ?? []);
  const [gallery, setGallery] = useState<GalleryItem[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState('');
  const fail = (err: unknown) => setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic);
  async function openGallery() {
    setError('');
    try {
      const [img, vid] = await Promise.all([api<GalleryItem[]>(`/circles/${circleId}/media?kind=image`), api<GalleryItem[]>(`/circles/${circleId}/media?kind=video`)]);
      const have = new Set(photos.map(p => p.id));
      setGallery([...img, ...vid].filter(g => !have.has(g.id)).sort((a, b) => b.messageId - a.messageId));
    } catch (err) { fail(err); }
  }
  async function add() {
    try {
      await api(`/archive/${entry.id}/media`, { body: { mediaIds: picked } });
      const chosen = (gallery ?? []).filter(g => picked.includes(g.id)).map(g => ({ id: g.id, kind: g.kind as 'image' | 'video', thumb: g.thumb ?? null }));
      setPhotos(p => [...p, ...chosen]); setGallery(null); setPicked([]); onChanged();
    } catch (err) { fail(err); }
  }
  async function remove(id: number) {
    try { await api(`/archive/${entry.id}/media/${id}`, { method: 'DELETE' }); setPhotos(p => p.filter(x => x.id !== id)); onChanged(); } catch (err) { fail(err); }
  }
  return (
    <section className="mt-5 pt-4 border-t border-line">
      <h3 className="font-bold text-ink">{t.mem.photos}</h3>
      {photos.length === 0 ? <p className="mt-1 text-preview text-muted">{t.mem.noPhotos}</p> : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {photos.map(p => (
            <li key={p.id} className="relative w-16 h-16 rounded-xl overflow-hidden bg-line">
              {p.kind === 'image' || p.thumb ? <img alt="" loading="lazy" className="w-full h-full object-cover" src={`/api/media/${p.thumb ?? p.id}`} />
                : <span className="w-full h-full flex items-center justify-center text-muted"><Icon name="video" className="w-5 h-5" /></span>}
              <button type="button" onClick={() => remove(p.id)} aria-label={t.mem.removePhoto} title={t.mem.removePhoto}
                className="absolute top-0.5 end-0.5 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center"><Icon name="x" className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {gallery === null
        ? <button type="button" className="btn btn-ghost mt-2" onClick={openGallery}><Icon name="plus" className="w-4 h-4" />{t.mem.addPhotos}</button>
        : (
          // Its own framed box: the chat's pictures to pick from must not read as more pictures of the memory.
          <div className="mt-3 space-y-2 rounded-xl border border-line bg-paper p-2">
            {gallery.length === 0 ? <p className="text-preview text-muted">{t.mem.galleryEmpty}</p> : (
              <ul className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 max-h-56 overflow-y-auto">
                {gallery.map(g => {
                  const on = picked.includes(g.id);
                  return (
                    <li key={g.id}><button type="button" aria-pressed={on} onClick={() => setPicked(v => on ? v.filter(x => x !== g.id) : [...v, g.id])}
                      className={`relative block w-full aspect-square rounded-lg overflow-hidden bg-line ${on ? 'ring-2 ring-green' : ''}`}>
                      {g.kind === 'image' || g.thumb ? <img alt="" loading="lazy" className="w-full h-full object-cover" src={`/api/media/${g.thumb ?? g.id}`} />
                        : <span className="w-full h-full flex items-center justify-center text-muted"><Icon name="video" className="w-5 h-5" /></span>}
                      {on && <span className="absolute top-1 end-1 w-5 h-5 rounded-full bg-green text-white flex items-center justify-center"><Icon name="check" className="w-3 h-3" /></span>}
                    </button></li>
                  );
                })}
              </ul>
            )}
            <div className="flex gap-2">
              <button type="button" className="btn flex-1" disabled={!picked.length} onClick={add}>{picked.length ? countText(picked.length, t.mem.addN) : t.mem.addPhotos}</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setGallery(null); setPicked([]); }}>{t.cancel}</button>
            </div>
          </div>
        )}
      {error && <p role="alert" className="mt-1 text-body text-danger">{error}</p>}
    </section>
  );
}

/** Two memories of one event made one by hand: this one goes into the one picked. */
function MemoryMerge({ entry, circleId, onMerged }: { entry: ArchiveEntry; circleId: number; onMerged: () => void }) {
  const { t, lang } = useI18n();
  // Every memory of the family this person may correct, not only those the archive's filters show now.
  const [choices, setChoices] = useState<ArchiveEntry[]>([]);
  useEffect(() => {
    api<ArchiveEntry[]>(`/circles/${circleId}/archive`).then(l => setChoices(l.filter(o => o.id !== entry.id && o.kind === 'event' && o.canEdit))).catch(() => setChoices([]));
  }, [circleId, entry.id]);
  const [into, setInto] = useState(0);
  const [error, setError] = useState('');
  if (!choices.length) return null;
  async function merge() {
    try { await api(`/archive/${entry.id}/merge`, { body: { into } }); onMerged(); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  return (
    <section className="mt-5 pt-4 border-t border-line space-y-2">
      <h3 className="font-bold text-ink">{t.mem.merge}</h3>
      <p className="text-preview text-muted">{t.mem.mergeNote}</p>
      <Picker label={t.mem.merge} icon="link" value={into} onChange={setInto} className="w-full" fit
        options={[{ value: 0, label: t.mem.mergePick }, ...choices.map(o => ({ value: o.id, label: `${dayText(o.eventDate, lang)} · ${shownTitle(o.title, t.archMediaTitle)}` }))]} />
      <button type="button" className="btn btn-ghost w-full" disabled={!into} onClick={merge}>{t.mem.mergeDo}</button>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
    </section>
  );
}

// ---- phase 4: who may see a memory ------------------------------------------------------------------------------------------

/** The whole family, or only some members (managers and the people who told it always can, spec §9). */
function MemoryAccess({ entry, circle, onChanged }: { entry: ArchiveEntry; circle: CircleDetail; onChanged: () => void }) {
  const { t } = useI18n();
  const [ids, setIds] = useState<number[]>(entry.access ?? []);
  const [some, setSome] = useState(!!entry.restricted);
  const [error, setError] = useState('');
  async function save(next: number[]) {
    setError('');
    try { await api(`/archive/${entry.id}/access`, { method: 'PUT', body: { userIds: next } }); setIds(next); onChanged(); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  const managers = new Set(circle.members.filter(m => m.role === 'owner' || m.role === 'admin').map(m => m.id));
  return (
    <section className="mt-5 pt-4 border-t border-line space-y-2">
      <h3 className="font-bold text-ink">{t.mem.access}</h3>
      <div className="flex gap-2" role="radiogroup" aria-label={t.mem.access}>
        {[false, true].map(v => (
          <button key={String(v)} type="button" role="radio" aria-checked={some === v}
            onClick={() => { setSome(v); if (!v && ids.length) void save([]); }}
            className={`flex-1 h-10 rounded-xl border text-preview font-bold inline-flex items-center justify-center gap-1.5 ${some === v ? 'bg-green-soft border-green text-green' : 'bg-card border-line text-ink'}`}>
            <Icon name={v ? 'lock' : 'group'} className="w-4 h-4" />{v ? t.mem.accessSome : t.mem.accessAll}
          </button>
        ))}
      </div>
      {some && (
        <>
          <p className="text-preview text-muted">{t.mem.accessNote}</p>
          <div className="flex flex-wrap gap-1.5">
            {circle.members.filter(m => !managers.has(m.id)).map(m => {
              const on = ids.includes(m.id);
              return (
                <button type="button" key={m.id} aria-pressed={on} onClick={() => save(on ? ids.filter(x => x !== m.id) : [...ids, m.id])}
                  className={`h-8 px-3 rounded-full border text-preview inline-flex items-center gap-1 ${on ? 'bg-green-soft border-green text-green font-bold' : 'bg-card border-line text-ink hover:border-green/40'}`}>
                  {on && <Icon name="check" className="w-3.5 h-3.5" />}<bdi>{m.name}</bdi>
                </button>
              );
            })}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
    </section>
  );
}

// ---- phase 3: plans waiting to be confirmed, and the agent's questions -----------------------------------------------------------

/** "Waiting for the family": plans to confirm and the agent's questions, at the top of the archive. Nothing when nothing waits. */
export function MemoryWaiting({ circleId, people, onChanged, lit = 0 }: { circleId: number; people: TreePerson[]; onChanged: () => void; /** A memory opened from a gallery photo, outlined for a moment. */ lit?: number }) {
  const { t, lang } = useI18n();
  const [w, setW] = useState<ArchiveWaiting | null>(null);
  const [error, setError] = useState('');
  const load = () => api<ArchiveWaiting>(`/circles/${circleId}/archive/waiting`).then(setW).catch(() => setW(null));
  useEffect(() => { void load(); }, [circleId]);
  if (!w || (!w.pending.length && !w.questions.length)) return null;
  async function act(path: string, body: unknown = {}) {
    setError('');
    try { await api(path, { body }); await load(); onChanged(); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  const small = 'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-preview font-bold transition-colors duration-[var(--dur-instant)]';
  return (
    <section className="relative z-[5] rounded-2xl bg-card border border-gold/50 elevated-1 p-4 space-y-3 animate-slide-up" aria-label={t.mem.waiting}>
      <h3 className="font-bold text-ink inline-flex items-center gap-2"><Icon name="help" className="w-5 h-5 text-gold-dark" />{t.mem.waiting}</h3>
      <ul className="divide-y divide-line">
        {w.pending.map(e => (
          <li key={`p${e.id}`} id={`mem-${e.id}`} className={`py-3 space-y-2 rounded-lg transition-shadow duration-[var(--dur-base)] ${lit === e.id ? 'ring-2 ring-green px-2' : ''}`}>
            <p className="text-ink"><bdi className="font-bold">{shownTitle(e.title, t.archMediaTitle)}</bdi></p>
            <p className="text-preview text-muted">{t.mem.planFor.replace('{day}', '\u2068' + memoryDay(e, lang, t.mem.dateUnknown) + '\u2069')}</p>
            <div className="flex flex-wrap gap-2">
              <button className={`${small} bg-green-soft text-green hover:bg-green-soft/70`} onClick={() => act(`/archive/${e.id}/confirm`)}><Icon name="check" className="w-3.5 h-3.5" />{t.mem.happened}</button>
              {e.canEdit && <button className={`${small} text-danger hover:bg-danger-soft`} onClick={() => act(`/archive/${e.id}/not-happened`)}><Icon name="x" className="w-3.5 h-3.5" />{t.mem.notHappened}</button>}
            </div>
          </li>
        ))}
        {w.questions.map(e => <Question key={`q${e.id}`} e={e} people={people} lit={lit === e.id} onAnswer={(b) => act(`/archive/${e.id}/answer`, b)} />)}
      </ul>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
    </section>
  );
}
function Question({ e, people, onAnswer, lit = false }: { e: ArchiveEntry; people: TreePerson[]; onAnswer: (b: unknown) => void; lit?: boolean }) {
  const { t } = useI18n();
  const [who, setWho] = useState(0);
  const [when, setWhen] = useState('');
  const small = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-preview font-bold';
  return (
    <li id={`mem-${e.id}`} className={`py-3 space-y-2 rounded-lg transition-shadow duration-[var(--dur-base)] ${lit ? 'ring-2 ring-green px-2' : ''}`}>
      {/* The title is isolated, so an English title inside an Arabic sentence keeps its own order. */}
      <p className="text-ink">{fill(e.question === 'who' ? t.mem.askWho : t.mem.askWhen, { title: `\u2068${shownTitle(e.title, t.archMediaTitle)}\u2069` })}</p>
      <div className="flex flex-wrap items-center gap-2">
        {e.question === 'who'
          ? <Picker label={t.mem.main} icon="star" value={who} onChange={setWho} className="flex-1 min-w-40"
              options={[{ value: 0, label: t.mem.pickPerson }, ...people.map(p => ({ value: p.id, label: p.name }))]} />
          : <input className="field flex-1 min-w-40" type="date" dir="ltr" max={localToday()} value={when} aria-label={t.mem.date} onChange={ev => setWhen(ev.target.value)} />}
        <button className={`${small} bg-green-soft text-green`} disabled={e.question === 'who' ? !who : !when}
          onClick={() => onAnswer(e.question === 'who' ? { primary: who } : { eventDate: when })}><Icon name="check" className="w-3.5 h-3.5" />{t.mem.answer}</button>
        <button className={`${small} text-muted hover:bg-[var(--color-selected)]`} onClick={() => onAnswer({ skip: true })}>{t.mem.dontKnow}</button>
      </div>
    </li>
  );
}

// ---- the family tree's links (phase 2) and the person's own photo choice (phase 4) -----------------------------------------------

/** A person's parents (up to two) and spouses, chosen by a manager from the tree. Never guessed. */
export function FamilyLinksFields({ self, people, parents, spouses, onChange }: {
  self: number | null; people: TreePerson[]; parents: number[]; spouses: number[]; onChange: (v: { parents: number[]; spouses: number[] }) => void;
}) {
  const { t } = useI18n();
  const others = people.filter(p => p.id !== self);
  if (!others.length) return null;
  const pill = (on: boolean) => `h-8 px-3 rounded-full border text-preview inline-flex items-center gap-1 ${on ? 'bg-green-soft border-green text-green font-bold' : 'bg-card border-line text-ink hover:border-green/40'}`;
  return (
    <div className="space-y-2">
      <fieldset>
        <legend className="text-preview text-muted">{t.mem.parents}</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {others.map(p => { const on = parents.includes(p.id); return (
            <button type="button" key={p.id} aria-pressed={on} disabled={!on && parents.length >= 2} className={pill(on)}
              onClick={() => onChange({ parents: on ? parents.filter(x => x !== p.id) : [...parents, p.id], spouses })}>{on && <Icon name="check" className="w-3.5 h-3.5" />}<bdi>{p.name}</bdi></button>
          ); })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-preview text-muted">{t.mem.spouse}</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {others.map(p => { const on = spouses.includes(p.id); return (
            <button type="button" key={p.id} aria-pressed={on} className={pill(on)}
              onClick={() => onChange({ parents, spouses: on ? spouses.filter(x => x !== p.id) : [...spouses, p.id] })}>{on && <Icon name="check" className="w-3.5 h-3.5" />}<bdi>{p.name}</bdi></button>
          ); })}
        </div>
      </fieldset>
    </div>
  );
}

/** After a person is added or renamed: the memories whose messages name them, offered to link (spec §7). */
export function MemorySuggestions({ personId, onDone }: { personId: number; onDone: () => void }) {
  const { t, lang } = useI18n();
  const [list, setList] = useState<Array<{ id: number; title: string; eventDate: string }> | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  useEffect(() => { api<Array<{ id: number; title: string; eventDate: string }>>(`/persons/${personId}/memory-suggestions`).then(l => { setList(l); setPicked(l.map(x => x.id)); }).catch(() => setList([])); }, [personId]);
  if (!list?.length) return null;
  async function link() { await api(`/persons/${personId}/link-memories`, { body: { entryIds: picked } }).catch(() => {}); onDone(); }
  return (
    <div className="rounded-xl border border-green/40 bg-green-soft/40 p-3 space-y-2 animate-slide-up">
      <p className="text-preview text-ink font-bold">{countText(list.length, t.mem.suggest)}</p>
      <ul className="space-y-1">
        {list.map(e => { const on = picked.includes(e.id); return (
          <li key={e.id}><label className="flex items-center gap-2 text-preview cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-[var(--color-brand)]" checked={on} onChange={() => setPicked(v => on ? v.filter(x => x !== e.id) : [...v, e.id])} />
            <bdi className="text-muted whitespace-nowrap shrink-0">{dayText(e.eventDate, lang)}</bdi><bdi className="text-ink min-w-0">{shownTitle(e.title, t.archMediaTitle)}</bdi>
          </label></li>
        ); })}
      </ul>
      <div className="flex gap-2">
        <button type="button" className="btn flex-1" disabled={!picked.length} onClick={link}>{t.mem.link}</button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>{t.mem.notNow}</button>
      </div>
    </div>
  );
}

/** "Keep my photos in memories after I delete the message": each person's own choice, off unless they turn it on. */
export function KeepPhotosSwitch() {
  const { t } = useI18n();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ keepPhotos: boolean }>('/me/memory-prefs').then(p => setOn(p.keepPhotos)).catch(() => setOn(null)); }, []);
  if (on === null) return null;
  const flip = () => { const next = !on; setOn(next); api('/me/memory-prefs', { method: 'PUT', body: { keepPhotos: next } }).catch(() => setOn(!next)); };
  return (
    <label className="rounded-2xl bg-card border border-line px-4 py-3 flex items-center gap-4 cursor-pointer hover:bg-[var(--color-selected)]">
      <Icon name="image" className="w-5 h-5 text-muted shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="block text-body text-ink">{t.mem.keepPhotos}</span>
        <span className="block text-caption text-muted">{t.mem.keepPhotosHint}</span>
      </span>
      <input type="checkbox" role="switch" className="w-4 h-4 accent-[var(--color-brand)]" checked={on} onChange={flip} />
    </label>
  );
}
