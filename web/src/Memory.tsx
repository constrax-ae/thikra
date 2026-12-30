import { useCallback, useEffect, useState } from 'react';
import { api, type CircleSummary } from './api';
import { useI18n, intlLocale } from './i18n';
import { TimelineSkeleton, ErrorState, useReveal } from './States';
import { Icon } from './icons';
import { KeepPhotosSwitch, memoryDay, shownTitle } from './MemoryUi';

interface Entry { id: number; title: string; summary: string; category: string | null; eventDate: string; kind: string; circleId: number; circleName: string; people?: Array<{ id: number; name: string; role: string }>; photos?: Array<{ id: number; kind: string; thumb: number | null }>; location?: string | null;
  memoryStatus?: 'upcoming' | 'completed' | 'postponed' | 'cancelled'; datePrecision?: 'day' | 'month' | 'year' | 'none'; eventDateText?: string | null }

/** The "Memory" tab: Tamtim's own addition. One timeline of everything the agent documented across all your family circles. */
export function Memory({ onOpenArchive, docked }: { onOpenArchive: (id: number) => void; /** Desktop: its own header bar and a centred column, as the other full pages. */ docked?: boolean }) {
  const { t, lang } = useI18n();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [circles, setCircles] = useState<CircleSummary[]>([]);
  // A failed load used to be turned into an empty timeline, which told the person
  // their family had no history rather than that the request failed.
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(() => {
    api<Entry[]>('/me/memory').then(e => { setEntries(e); setLoadFailed(false); }).catch(() => setLoadFailed(true));
    api<CircleSummary[]>('/circles').then(l => setCircles(l.filter(c => c.kind === 'circle'))).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  // Headed as exactly as each memory is known: its month, its year alone, or "date unknown" (kept last), never the day it is only sorted on.
  const month = (d: string) => new Date(`${d.slice(0, 7)}-01T00:00:00`).toLocaleDateString(intlLocale(lang), { month: 'long', year: 'numeric' });
  const heading = (e: Entry) => e.datePrecision === 'none' ? t.mem.dateUnknown : e.datePrecision === 'year' ? memoryDay(e, lang, t.mem.dateUnknown) : month(e.eventDate);
  const groups: Array<[string, Entry[]]> = [];
  for (const e of entries ?? []) { const k = heading(e); const g = groups.find(x => x[0] === k); if (g) g[1].push(e); else groups.push([k, [e]]); }
  groups.sort((a, b) => (a[0] === t.mem.dateUnknown ? 1 : 0) - (b[0] === t.mem.dateUnknown ? 1 : 0));

  const hasEntries = groups.length > 0;
  const inner = (
    <div className="space-y-7">
      {!docked && <div>
        <h1 className="text-panel font-semibold text-ink">{t.memoryTitle}</h1>
        <p className="text-body text-muted mt-1.5">{t.memoryIntro}</p>
      </div>}
      {docked && <p className="text-body text-muted">{t.memoryIntro}</p>}
      {/* Each person's own choice (event-memory phase 4): their photos stay with a memory after they delete the message. */}
      <KeepPhotosSwitch />
      {circles.length > 0 && (
        // The family circles first, as a row of small cards: each opens that circle's archive.
        <section>
          <h3 className="text-preview font-medium text-muted mb-3">{t.memoryCircles}</h3>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {circles.map((c, i) => (
              <li key={c.id} className="animate-slide-up" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                <button className="group/arch w-full px-4 py-3 rounded-2xl bg-card border border-line text-start flex items-center gap-3
                  transition-[background-color,border-color] duration-[var(--dur-fast)] hover:bg-[var(--color-selected)] hover:border-green/40" onClick={() => onOpenArchive(c.id)}>
                  <span className="w-11 h-11 rounded-full bg-green-soft text-green flex items-center justify-center font-semibold text-title shrink-0">{c.name.slice(0, 1).toUpperCase()}</span>
                  <span className="flex-1 min-w-0">
                    <b className="block truncate font-medium text-ink"><bdi>{c.name}</bdi></b>
                    <span className="mt-0.5 flex items-center gap-1.5 text-preview text-muted">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${c.agentActive ? 'bg-brand animate-pulse-soft' : 'bg-line'}`} />
                      <span className="truncate">{c.agentActive ? t.memAgentOnShort : t.memoryAgentOff}</span>
                    </span>
                  </span>
                  <Icon name="chevron" className="w-4 h-4 text-muted -rotate-90 rtl:rotate-90 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {entries === null ? (loadFailed ? <ErrorState onRetry={load} /> : <TimelineSkeleton />) : !hasEntries ? (
        <MemoryEmpty noCircles={circles.length === 0} />
      ) : groups.map(([label, list]) => (
        <section key={label} className="space-y-2">
          <h3><span className="timeline-month">{label}</span></h3>
          <ul className="timeline space-y-3">
            {list.map(e => <Event key={`${e.circleId}-${e.id}`} e={e} onOpen={() => onOpenArchive(e.circleId)} />)}
          </ul>
        </section>
      ))}

    </div>
  );
  if (!docked) return <div className="pt-2">{inner}</div>;
  return (
    <div className="min-h-full">
      {/* WhatsApp's page head: a 60px bar on the panel colour with the page's name. */}
      <div className="sticky top-0 z-10 h-[60px] px-6 flex items-center gap-3 bg-[var(--color-rail)] border-b border-line">
        <Icon name="memory" className="w-5 h-5 text-green" />
        <h1 className="text-title font-medium text-ink">{t.memoryTitle}</h1>
      </div>
      <div className="mx-auto w-full max-w-[1440px] px-5 pt-4 pb-8">{inner}</div>
    </div>
  );
}

/** Nothing documented yet: say what this page will hold and the three steps that fill it,
 *  instead of a single sentence in an otherwise empty card. */
function MemoryEmpty({ noCircles }: { noCircles: boolean }) {
  const { t } = useI18n();
  const steps = [t.memStep1, t.memStep2, t.memStep3];
  return (
    <div className="rounded-3xl bg-card border border-line elevated-1 p-6 sm:p-8 animate-fade-in">
      <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 text-center sm:text-start">
        <div aria-hidden className="relative w-28 h-28 shrink-0 animate-scale-in">
          <span className="absolute inset-0 rounded-[2rem] rotate-6 bg-line/70 border border-line" />
          <span className="absolute inset-2 rounded-[1.6rem] bg-brand text-white flex items-center justify-center elevated-3">
            <Icon name="memory" className="w-11 h-11" />
          </span>
          <span className="absolute -top-2 -start-2 text-gold-dark animate-pulse-soft"><Icon name="sparkle" className="w-5 h-5" /></span>
        </div>
        <div className="min-w-0 space-y-2">
          <h2 className="text-title font-bold !text-ink tracking-tight">{t.memEmptyTitle}</h2>
          <p className="text-body text-muted leading-relaxed">{noCircles ? t.memoryEmpty : t.memoryNoEntries}</p>
        </div>
      </div>
      <div className="mt-6 pt-6 border-t border-line">
        <p className="text-preview font-medium text-muted mb-3">{t.memHowTitle}</p>
        <ol className="grid gap-3 sm:grid-cols-3">
          {steps.map((s, i) => (
            <li key={i} className="flex sm:flex-col gap-3 p-3.5 rounded-2xl bg-paper/60 border border-line animate-slide-up" style={{ animationDelay: `${120 + i * 70}ms` }}>
              <span className="w-8 h-8 rounded-full bg-green-soft text-green font-bold flex items-center justify-center shrink-0 tabular-nums">{i + 1}</span>
              <span className="text-body text-ink leading-snug">{s}</span>
            </li>
          ))}
        </ol>
        {/* On desktop the chat list is already beside this page, so the shortcut is phone-only. */}
        <div className="mt-5 lg:hidden"><button className="btn h-11 !rounded-xl" onClick={() => { location.hash = '/'; }}>
          <Icon name="chats" className="w-5 h-5" />{t.memStartCircle}
        </button></div>
      </div>
    </div>
  );
}

/** One documented life event. A memory object rather than a list row: the day is set
 *  in its own column like a diary entry, the category is a quiet chip, and the whole
 *  card reveals as the thread scrolls past it. */
function Event({ e, onOpen }: { e: Entry; onOpen: () => void }) {
  const { t, lang } = useI18n();
  const ref = useReveal<HTMLLIElement>();
  const d = new Date(e.eventDate);
  const exact = e.datePrecision ?? 'day';
  const cover = e.photos?.find(p => p.kind === 'image' || p.thumb);   // a video without a poster frame has no picture to show
  const more = (e.photos?.length ?? 0) - 1;   // the others, beside the cover
  return (
    <li ref={ref} className="timeline-item reveal">
      <button
        className="card card-interactive w-full px-4 py-3.5 text-start flex gap-4"
        onClick={onOpen}>
        {/* The day column says only what is known: a day and month, a month, a year, or a calendar mark for no date. */}
        <span className="shrink-0 w-11 text-center leading-tight">
          {exact === 'day' ? <>
            <span className="block text-title font-bold text-green">{d.toLocaleDateString(intlLocale(lang), { day: 'numeric' })}</span>
            <span className="block text-caption text-muted uppercase">{d.toLocaleDateString(intlLocale(lang), { month: 'short' })}</span>
          </> : exact === 'month' ? <>
            <span className="block text-preview font-bold text-green uppercase">{d.toLocaleDateString(intlLocale(lang), { month: 'short', timeZone: 'UTC' })}</span>
            <span className="block text-caption text-muted">{d.toLocaleDateString(intlLocale(lang), { year: 'numeric', timeZone: 'UTC' })}</span>
          </> : exact === 'year' ? <span className="block text-preview font-bold text-green">{d.toLocaleDateString(intlLocale(lang), { year: 'numeric', timeZone: 'UTC' })}</span>
            : <Icon name="calendar" className="w-5 h-5 mx-auto text-muted" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-caption text-muted">
            <span className="truncate"><bdi>{e.circleName}</bdi></span>
            {e.category && <span className="px-1.5 rounded-full bg-green-soft text-green shrink-0">{t.cat[e.category] ?? e.category}</span>}
            {e.memoryStatus && e.memoryStatus !== 'completed' && <span className={`px-1.5 rounded-full font-bold shrink-0 ${e.memoryStatus === 'cancelled' ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'}`}>{t.mem.status[e.memoryStatus]}</span>}
            {exact === 'none' && <span className="truncate"><bdi>{memoryDay(e, lang, t.mem.dateUnknown)}</bdi></span>}
          </span>
          <b className="block mt-0.5 font-medium text-ink"><bdi>{shownTitle(e.title, t.archMediaTitle)}</bdi></b>
          <span className="block text-body text-muted line-clamp-2"><bdi>{e.summary}</bdi></span>
          {/* Event memories: who it belongs to and where, from the family tree. */}
          {(!!e.people?.some(p => p.role !== 'relative') || e.location) && (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted">
              {e.location && <span className="inline-flex items-center gap-1"><Icon name="location" className="w-3 h-3" /><bdi>{e.location}</bdi></span>}
              {e.people?.filter(p => p.role !== 'relative').map(p => <span key={p.id} className={p.role === 'primary' ? 'text-green font-bold' : ''}><bdi>{p.name}</bdi></span>)}
            </span>
          )}
        </span>
        {cover && (
          <span className="relative shrink-0 self-center">
            <img alt="" loading="lazy" className="w-14 h-14 rounded-xl object-cover bg-line" src={`/api/media/${cover.thumb ?? cover.id}`} />
            {/* The card shows the first picture only: say how many more the memory holds. */}
            {more > 0 && <span dir="ltr" title={t.mem.photosNote} className="absolute bottom-0.5 end-0.5 min-w-5 h-5 px-1 rounded-full bg-black/60 text-white text-caption font-bold tabular-nums flex items-center justify-center">+{more}</span>}
          </span>
        )}
      </button>
    </li>
  );
}
