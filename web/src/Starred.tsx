import { useEffect, useMemo, useState } from 'react';
import { api, toDate, type Across, type MessageHit } from './api';
import { useI18n, intlLocale } from './i18n';
import { Icon } from './icons';
import { PersonAvatar } from './Groups';
import { JUMP_KEY } from './reminders';
import { plainText } from '../../core/format';

/**
 * Everything you have starred, from every chat, newest first — until now a star could only be found again inside the
 * chat it was made in, which is no use for "where was that address?". Choosing one opens its chat on the message.
 * Encrypted chats are not here: the server holds only ciphertext, so their stars stay on their own screen.
 */
export function StarredAll() {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<MessageHit[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<Across>('/starred').then(r => { setRows(r.results); setSkipped(r.skipped); }).catch(() => setFailed(true));
  }, []);
  const open = (m: MessageHit) => {
    try { sessionStorage.setItem(JUMP_KEY, String(m.id)); } catch { /* the chat still opens, without the jump */ }
    location.hash = `#/circle/${m.circleId}`;
  };
  if (failed) return <p className="text-muted">{t.errors.generic}</p>;
  if (rows === null) return <p className="text-muted">{t.loading}</p>;
  // Stars in an encrypted chat are on the list too, but the server cannot read those messages to show them here: say so,
  // rather than "nothing starred", and point to where they are (the star filter inside that chat).
  const encNote = skipped > 0 && <p className="text-caption text-muted mt-1">{t.starredSkipped.replace('{n}', String(skipped))}</p>;
  if (!rows.length) return <div><p className="text-muted">{skipped > 0 ? t.starredNoneHere : t.starredNone}</p>{encNote}</div>;
  return (
    <ul className="divide-y divide-line -mx-1">
      {rows.map(m => (
        <li key={m.id}>
          <button className="row-interactive w-full px-2 py-2.5 rounded-xl text-start" onClick={() => open(m)}>
            <span className="flex items-baseline gap-2">
              <Icon name="star-fill" className="w-3.5 h-3.5 text-gold-dark shrink-0" />
              <b className="min-w-0 flex-1 truncate"><bdi>{m.circleName}</bdi></b>
              <span className="text-caption text-muted shrink-0">{toDate(m.createdAt).toLocaleDateString(intlLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' })}</span>
            </span>
            <span dir="auto" className="block text-muted truncate ps-5">
              {m.author ? <span className="text-ink"><bdi>{m.author}</bdi>: </span> : null}
              {m.kind === 'voice' ? (m.transcript || t.voiceWord)
                : m.body ? plainText(m.body)
                : m.attachment === 'image' ? t.photoWord : m.attachment === 'video' ? t.videoWord : t.fileWord}
            </span>
          </button>
        </li>
      ))}
      {skipped > 0 && <li className="px-2 py-2">{encNote}</li>}
    </ul>
  );
}

/** What a starred message says, in one line of plain text. */
function gist(m: MessageHit, t: ReturnType<typeof useI18n>['t']) {
  return m.kind === 'voice' ? (m.transcript || t.voiceWord)
    : m.body ? plainText(m.body)
    : m.attachment === 'image' ? t.photoWord : m.attachment === 'video' ? t.videoWord : t.fileWord;
}

/**
 * WhatsApp Web's Starred messages: it takes the chat list's place in the left pane, with a back arrow, a search box,
 * and each message as its bubble under "who ▸ which chat" and the date. Choosing one opens its chat on the message.
 */
export function StarredPane({ meId, onBack }: { meId: number; onBack: () => void }) {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<MessageHit[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    api<Across>('/starred').then(r => { setRows(r.results); setSkipped(r.skipped); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); onBack(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!rows || !needle) return rows;
    return rows.filter(m => gist(m, t).toLowerCase().includes(needle) || m.circleName.toLowerCase().includes(needle) || (m.author ?? '').toLowerCase().includes(needle));
  }, [rows, q, t]);
  const open = (m: MessageHit) => {
    try { sessionStorage.setItem(JUMP_KEY, String(m.id)); } catch { /* the chat still opens, without the jump */ }
    location.hash = `#/circle/${m.circleId}`;
  };
  const loc = intlLocale(lang);
  const day = (d: Date) => {
    const n = new Date(); const y = new Date(n); y.setDate(n.getDate() - 1);
    if (d.toDateString() === n.toDateString()) return t.today;
    if (d.toDateString() === y.toDateString()) return t.yesterday;
    return d.toLocaleDateString(loc, { day: 'numeric', month: 'numeric', year: 'numeric' });
  };
  const encNote = skipped > 0 && <p className="px-6 py-4 text-preview text-muted text-center">{t.starredSkipped.replace('{n}', String(skipped))}</p>;
  return (
    <div className="flex flex-col min-h-0 flex-1 animate-slide-in [--slide-from:-0.75rem]">
      <div className="px-4 h-[60px] shrink-0 flex items-center gap-5">
        <button type="button" aria-label={t.back} title={t.back} onClick={onBack}
          className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
          <Icon name="arrow-start" className="w-5 h-5" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-title font-medium text-ink">{t.rowStarred}</h1>
      </div>
      <label className="mx-4 shrink-0 flex items-center gap-2.5 h-10 px-4 rounded-full bg-[var(--color-input)] border border-transparent focus-within:border-green">
        <Icon name="search" className="w-[18px] h-[18px] text-muted shrink-0" />
        <input className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" type="search" value={q}
          placeholder={t.search} aria-label={t.search} onChange={e => setQ(e.target.value)} />
      </label>

      <div className="flex-1 min-h-0 overflow-y-auto mt-2 pb-4">
        {failed ? <p className="px-6 py-10 text-center text-muted">{t.errors.generic}</p>
          : shown === null ? (
            <ul aria-hidden className="px-4 space-y-5 pt-3">{[0, 1, 2].map(i => (
              <li key={i} className="space-y-2"><span className="block h-3 w-1/2 rounded shimmer" /><span className="block h-12 w-3/4 rounded-lg shimmer" /></li>
            ))}</ul>
          ) : !shown.length ? (
            <div className="px-8 pt-24 flex flex-col items-center text-center">
              <span className="w-[72px] h-[72px] rounded-full bg-[var(--color-brand)] text-white flex items-center justify-center ring-[6px] ring-[color-mix(in_srgb,var(--color-brand)_25%,transparent)]">
                <Icon name="star" className="w-8 h-8" />
              </span>
              <p className="mt-6 text-title text-ink">{q.trim() ? t.noResults : t.starredAll}</p>
              {!q.trim() && <p className="mt-2 text-preview text-muted max-w-[22rem]">{skipped > 0 ? t.starredNoneHere : t.starredNone}</p>}
              {!q.trim() && encNote}
            </div>
          ) : (
            <ul>
              {shown.map(m => {
                const mine = m.userId === meId;
                const at = toDate(m.createdAt);
                return (
                  <li key={m.id} className="border-b border-line last:border-b-0">
                    <button type="button" onClick={() => open(m)} className="group/star w-full text-start px-4 pt-3 pb-3.5 hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
                      <span className="flex items-center gap-2.5">
                        {m.userId
                          ? <PersonAvatar id={m.userId} name={m.author ?? '?'} className="w-7 h-7 text-caption" />
                          : <span className="w-7 h-7 rounded-full bg-[var(--color-muted-fill)]" />}
                        <span className="min-w-0 flex-1 truncate text-body text-ink">
                          <bdi>{mine ? t.youLabel : m.author ?? ''}</bdi>
                          <Icon name="chevron" className="inline w-3 h-3 mx-1 -rotate-90 rtl:rotate-90 text-muted align-[-1px]" />
                          <bdi>{m.circleName}</bdi>
                        </span>
                        <span className="text-caption text-muted shrink-0">{day(at)}</span>
                      </span>
                      <span className="mt-2 ps-[38px] flex items-center gap-2">
                        <span className={`${mine ? 'bubble-mine' : 'bubble-other !border-line'} shadow-[0_1px_0.5px_rgb(11_20_26/0.13)] inline-flex items-end gap-2 max-w-[85%] px-2.5 py-1.5 text-body`}>
                          <span dir="auto" className="min-w-0 line-clamp-3 break-words">{gist(m, t)}</span>
                          <span className="shrink-0 flex items-center gap-1 text-[11px] text-muted leading-none translate-y-0.5">
                            <Icon name="star-fill" className="w-3 h-3" />
                            {at.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })}
                          </span>
                        </span>
                        <Icon name="chevron" className="w-4 h-4 -rotate-90 rtl:rotate-90 text-muted opacity-0 group-hover/star:opacity-100 transition-opacity shrink-0" />
                      </span>
                    </button>
                  </li>
                );
              })}
              {skipped > 0 && <li>{encNote}</li>}
            </ul>
          )}
      </div>
    </div>
  );
}
